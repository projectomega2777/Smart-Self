# KiranaAssist — Phase 4.4 Security Test Report

**Date:** 2026-11-24  
**Author:** Principal Backend Engineer, PostgreSQL/Supabase Security Specialist, and Adversarial Test Engineer  
**Status:** All Executable Tests PASSED (24/24 Sub-tests) | Concurrency: Explicitly Documented as NOT VERIFIED  
**Test Suite File:** `tests/inventory/phase4.4-security-remediation.test.mjs`  
**Test Harness Engine:** Node.js v20+ Test Runner (`node:test`) + `@electric-sql/pglite` (PostgreSQL 16 WASM)  
**Schema Migrations Executed:**
1. `20261120_pos_smart_billing_unit_aware.sql`
2. `20261121_phase4_tiered_pricing_remediation.sql`
3. `20261122_phase_4_2_security_hardening.sql`
4. `20261123_phase_4_3_security_hardening.sql`
5. `20261124_phase_4_4_security_hardening.sql`

---

## Adversarial Test Results Matrix

### Finding A — Cryptographic Ticket Issuance, HMAC-SHA256 & Replay Rejection

| Test ID | Test Description | Adversarial Input / Attack Vector | Expected Outcome | Actual Outcome | Status | Duration |
|---|---|---|---|---|---|---|
| **A1** | RFC 2104 HMAC-SHA256 Parity | Compare PostgreSQL PL/pgSQL HMAC-SHA256 output with Node.js native `crypto.createHmac('sha256', secret)` on claim `kirana_offline_auth_v2:...` | Signatures match bit-for-bit (64 hex characters) | `ticketJson.signature === expectedHmac` | **PASS** | 43.9ms |
| **A2** | Single-Use Atomic Consumption & Replay Rejection | Submit identical valid signed offline ticket to two consecutive sales (`saleId1`, `saleId2`) | First sale succeeds and consumes ticket; second sale rejected with SQL code `23514` (ticket already consumed) | Second sale rejected: `Ticket ... has already been consumed by sale ...` | **PASS** | 59.5ms |
| **A3** | Ticket Issuance Role Enforcement | Cashier (`role: cashier`) and anonymous (`anon`) callers attempt to call `issue_offline_authorization_ticket` | Rejected with SQL code `42501` (Only store owners and managers can issue offline authorization tickets) | Rejected with code `42501` for both cashier and anonymous callers | **PASS** | 8.8ms |
| **A4** | Tampered Claims & Signature Forgery Defense | Client tampers with ticket payload (alters device ID from `POS-REG-03` to `HACKED-REG` or appends forged signature) | Rejected with SQL code `23514` (Invalid or forged offline authorization ticket signature) | Signature mismatch detected via `constant_time_equals`; transaction rolled back | **PASS** | 13.0ms |

---

### Finding B — Manager Override Audit Integrity & Realized Price Verification

| Test ID | Test Description | Adversarial Input / Attack Vector | Expected Outcome | Actual Outcome | Status | Duration |
|---|---|---|---|---|---|---|
| **B1** | Cashier Override Bypass Defense | Cashier submits discount exceeding store policy (50% vs 20% limit) while setting `applied_price_type = 'base'` to evade detection | Automatically caught by realized price check; rejected with code `23514` (Manager override authorization required) | Rejected: `Pricing Violation: Manager override authorization required for item ...` | **PASS** | 35.8ms |
| **B2** | Override Reason Length Enforcement | Manager submits manual override with short reason (`'abc' < 5` characters) | Rejected with SQL code `23514` (Manager override requires a valid reason min 5 chars) | Rejected with code `23514` | **PASS** | 10.3ms |
| **B3** | Automatic Reclassification & Caller UID Binding | Manager submits valid override (`discount = 30`, reason `'Valid discount clearance'`); checks audit columns | `applied_price_type` set to `'manual_override'`; `override_by` bound to caller `auth.uid()` | Reclassified to `'manual_override'`; `override_by === MANAGER_USER_ID` | **PASS** | 14.9ms |
| **B4** | Forged `override_by` Rejection | Client sends `override_by = FORGED_USER_ID` trying to blame another manager for discount | Rejected with SQL code `42501` (Forged override_by does not match caller) | Rejected: `Security Violation: Forged override_by ... does not match caller ...` | **PASS** | 4.2ms |
| **B5** | Stray Override Metadata Sanitization | Client sends clean regular line (`discount = 0`) but includes fake `override_reason` and `override_by` | Server wipes stray metadata; stores `override_reason = NULL` and `override_by = NULL` | `override_reason === null`, `override_by === null`, `applied_price_type === 'base'` | **PASS** | 6.8ms |

---

### Finding C — Real Offline Mutation Queue Resilience & `isDuplicate` Fix

| Test ID | Test Description | Adversarial Input / Attack Vector | Expected Outcome | Actual Outcome | Status | Duration |
|---|---|---|---|---|---|---|
| **C1** | `isDuplicate` Undefined `itemId` Fix | Enqueue two distinct RPC mutations without `itemId` within 2 seconds | Both mutations enqueued; second mutation NOT falsely dropped | `status.pendingCount === 2`; mutations have unique IDs | **PASS** | 3.0ms |
| **C2** | Durable Restart Persistence | Simulate full application restart by clearing in-memory instances and re-reading `localStorage` | All enqueued mutations reloaded intact from `kirana_assist_mutation_queue` | 2 mutations reloaded with identical sale IDs and payloads | **PASS** | 0.4ms |
| **C3** | Zero Raw-Table Direct Writes | Execute `SalesService.recordSale` in offline mode | Enqueues ONLY `RPC:post_sale_atomic`; zero mutations to raw `sales`, `sale_items`, or `stock_movements` | `storedQueue.length === 1`, `type === 'RPC'`, `table === 'post_sale_atomic'` | **PASS** | 2.6ms |
| **C4** | Optimistic Stock Rollback on Permanent Failure | Call `SalesService.reconcileFailedOfflineSale` after server permanently rejects sale | Optimistically decremented stock is restored in local cache; sale marked `'failed'` | Stock restored to initial 50,000 base units; sale status updated to `'failed'` | **PASS** | 2.7ms |

---

### Finding D — Genuine Concurrency Assessment

| Test ID | Verification Goal | Test Environment Analysis | Assessment Status | Requirements for Genuine Concurrency Testing |
|---|---|---|---|---|
| **D** | Genuine multi-connection concurrency and locking verification | In-process WebAssembly PostgreSQL (`@electric-sql/pglite`) running on single Node.js thread. PGlite does not support multi-process concurrent socket listeners or connection poolers (pgBouncer). | **NOT VERIFIED** (Explicitly documented per instructions) | Requires containerized Supabase PostgreSQL instance with pgBouncer connection pool, running concurrent Node child processes with interleaved transactions and lock timeouts. |

---

### Finding E — Direct Table RLS vs SECURITY DEFINER RPC Privilege Separation

| Test ID | Test Description | Adversarial Input / Attack Vector | Expected Outcome | Actual Outcome | Status | Duration |
|---|---|---|---|---|---|---|
| **E1** | Direct Table Mutation Block | Cashier and anonymous callers attempt direct `INSERT` into `public.sales`, `public.sale_items`, and `public.offline_authorization_tickets` | All direct table writes blocked with SQL code `42501` (permission denied / RLS violation) | Rejected with `42501` / permission denied | **PASS** | 7.9ms |
| **E2** | Independent RPC Privilege Execution | Cashier executes `post_sale_atomic` RPC | RPC executes successfully under `SECURITY DEFINER` privileges while direct table writes remain blocked | Sale posted with `status: 'success'`; cashier still denied `cancel_sale_atomic` | **PASS** | 29.9ms |

---

### Finding F — Audited Atomic Sale Cancellation & Immutability

| Test ID | Test Description | Adversarial Input / Attack Vector | Expected Outcome | Actual Outcome | Status | Duration |
|---|---|---|---|---|---|---|
| **F1** | Cashier Cancellation Rejection | Cashier attempts to call `public.cancel_sale_atomic` | Rejected with SQL code `42501` (Only store owners and managers can cancel sales) | Rejected with `42501` | **PASS** | 3.4ms |
| **F2** | Cancellation Reason Length Enforcement | Manager attempts cancellation with reason `'none'` (< 5 characters) | Rejected with SQL code `23514` (Cancellation requires a valid reason min 5 chars) | Rejected with `23514` | **PASS** | 4.0ms |
| **F3** | Atomic Cancellation & Stock Restitution | Manager cancels completed sale (`saleId = SALE-F1`, reason `'Customer returned unopened bag'`) | Sale status set to `'cancelled'`; `cancelled_by` bound to manager; base stock restored from 45,000 back to 50,000; compensating stock movement created | Stock restored to 50,000; compensating movement (`cancellation`) created; audit fields populated | **PASS** | 9.0ms |
| **F4** | Idempotent Re-Cancellation | Manager attempts to re-cancel an already cancelled sale | Returns status `'already_cancelled'` without duplicate stock movements | `cancelRes.status === 'already_cancelled'`; stock remains 50,000 | **PASS** | 2.3ms |
| **F5** | Direct Header Tampering & Un-cancelling Prevention | Direct `UPDATE public.sales SET total_amount = 0` or `status = 'completed'` | Blocked by `prevent_sale_header_modification` trigger with SQL code `23514` | Trigger raised: `Historical sales headers are immutable and cannot be modified directly` | **PASS** | 3.6ms |

---

### Finding G — Authoritative Custom Unit Conversion & Dimension Enforcement

| Test ID | Test Description | Adversarial Input / Attack Vector | Expected Outcome | Actual Outcome | Status | Duration |
|---|---|---|---|---|---|---|
| **G1** | Authoritative Standard Unit Conversion | Custom unlinked item sold with `unit = 'kg'`, `unit_factor = 1000`, `base_unit = 'g'` | Server verifies factor matches authoritative derivation ($1000.0$); sale succeeds | Sale posted successfully; `quantity_base = 2500` | **PASS** | 16.0ms |
| **G2** | Forged Conversion Factor Rejection | Client submits custom item claiming $1\text{ kg} = 1.0\text{ g}$ (`unit_factor = 1.0`, expected $1000.0$) to forge pricing/quantity | Rejected with SQL code `23514` (Conversion Violation: Forged or invalid unit factor) | Rejected with code `23514` | **PASS** | 4.4ms |
| **G3** | Incompatible Dimension Rejection | Client submits custom item with volume unit `L` but mass base unit `g` | Rejected with SQL code `23514` (Dimension Violation: Incompatible unit "L" for base unit "g") | Rejected with code `23514` | **PASS** | 4.0ms |
| **G4** | Volume Unit Forgery Rejection | Client claims $1\text{ L} = 500\text{ ml}$ (`unit_factor = 500`, expected $1000.0$) | Rejected with SQL code `23514` (Conversion Violation: Forged or invalid unit factor) | Rejected with code `23514` | **PASS** | 3.4ms |

---

## Complete Verification Protocol Confirmation

| Protocol Step | Command Executed | Exit Code | Outcome |
|---|---|---|---|
| **1. TypeScript Compilation** | `npx tsc --noEmit` | **0** | Clean, zero errors |
| **2. Android & System Tests** | `npm test` | **0** | 131 tests passed |
| **3. Inventory & Security Tests** | `node --experimental-strip-types --test tests/inventory/phase4.4-security-remediation.test.mjs` | **0** | 24 sub-tests passed |
| **4. Voice & Spoken Parsing Tests** | `npm run test:voice` | **0** | 13 tests passed |
| **5. Production Static Build** | `npm run build` | **0** | All 20 static pages compiled successfully |
