# KiranaAssist — Phase 4.4.1 Security & Reliability Findings Register

**Status:** ALL PHASE 4.4.1 & 4.4.1.2 DEFECTS RESOLVED (Multi-Session Concurrency Formally Documented as NOT VERIFIED)  
**Date:** 2026-11-22  
**Branch:** `phase-4.4.1-security-remediation`  
**Base Checkpoint:** `checkpoint-pre-phase-4.4.1.2` (`44c80a3`)  

---

## 1. Executive Summary & Findings Matrix

| Finding ID | Severity | Affected Component | Root Cause Summary | Corrective Migration / Source | Regression Test Suite | Final Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **SEC-4.4.1-01** | Critical | `issue_offline_authorization_ticket` | Unauthenticated callers could invoke ticket issuance or bypass identity checks | `20261125_phase_4_4_1_security_corrections.sql` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (A1, A2) | **VERIFIED** |
| **SEC-4.4.1-02** | High | `public.offline_authorization_tickets` | Direct SELECT/INSERT/UPDATE grants allowed client ticket exfiltration | `20261125_phase_4_4_1_security_corrections.sql` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (A3) | **VERIFIED** |
| **SEC-4.4.1-03** | High | `post_sale_atomic` / Offline tickets | Missing or unverified device binding and ticket signatures during offline redemption | `20261125_phase_4_4_1_security_corrections.sql` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (A4) | **VERIFIED** |
| **SEC-4.4.1-04** | Critical | `post_sale_atomic` / Pricing Overrides | Cashiers could submit forged `override_by = manager_id` to bypass discount limits | `20261125_phase_4_4_1_security_corrections.sql` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (B1, B2) | **VERIFIED** |
| **SEC-4.4.1-05** | High | `post_sale_atomic` / Custom Items | Custom items allowed manual price overrides without manager authorization or policy check | `20261125_phase_4_4_1_security_corrections.sql` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (B3) | **VERIFIED** |
| **SEC-4.4.1-06** | Medium | `PricingEngine` / Reason validation | Cashiers could submit single-letter or empty reasons for manual price overrides | `src/lib/pricing-engine.ts` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (B4) | **VERIFIED** |
| **SEC-4.4.1-07** | High | `post_sale_atomic` & `PricingEngine` | Missing store pricing policy row allowed cashier overrides or caused undefined behavior | `20261125_phase_4_4_1_security_corrections.sql`, `src/lib/pricing-engine.ts` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (B5) | **VERIFIED** |
| **SEC-4.4.1-08** | High | `MutationQueue.processQueue` | Concurrent executions of `processQueue` could trigger race conditions or duplicate sync | `src/lib/mutation-queue.ts` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (C1) | **VERIFIED** |
| **SEC-4.4.1-09** | Medium | `MutationQueue.processQueue` | Mutations enqueued during active queue processing were not picked up until next trigger | `src/lib/mutation-queue.ts` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (C2) | **VERIFIED** |
| **SEC-4.4.1-10** | Medium | `MutationQueue` RPC Contract | Non-standard RPC status responses were treated as successful completions | `src/lib/mutation-queue.ts` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (C3, C4) | **VERIFIED** |
| **SEC-4.4.1-11** | High | `SalesService.reconcileFailedOfflineSale` | Failed local stock rollback threw uncaught exception, losing local failure evidence | `src/lib/sales-service.ts` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (C5) | **VERIFIED** |
| **SEC-4.4.1-12** | High | Database Concurrency Verification | PGlite in-process single-threaded WASM execution cannot test true multi-session concurrency | Environmental / Test Harness | `tests/inventory/cancellation-concurrency.test.mjs` (Scenario 6) | **NOT VERIFIED — independent PostgreSQL multi-session testing unavailable** |
| **SEC-4.4.1-13** | High | `pg_policies` / `sales`, `sale_items` | Leftover legacy permissive policies widened table access via PostgreSQL OR semantics | `20261126_phase_4_4_1_security_closure.sql` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (E4) | **VERIFIED** |
| **SEC-4.4.1-14** | High | `private.cancellation_idempotency` | Idempotency table lacked explicit RLS enablement and force configuration | `20261126_phase_4_4_1_security_closure.sql`, `20261127_phase_4_4_1_2_security_corrections.sql` | `DATABASE_SECURITY_AUDIT_REPORT.md` | **VERIFIED** |
| **SEC-4.4.1-15** | Critical | `cancel_sale_atomic` | Reusing cancellation idempotency key for a different sale could cause inconsistent state | `20261126_phase_4_4_1_security_closure.sql`, `20261127_phase_4_4_1_2_security_corrections.sql` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (F4), `tests/inventory/cancellation-concurrency.test.mjs` (Scenario 2) | **VERIFIED** |
| **SEC-4.4.1-16** | High | `cancel_sale_atomic` | Modifying cancellation provenance columns (`cancel_reason`, `cancelled_by`) after cancellation | `20261126_phase_4_4_1_security_closure.sql` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (F5) | **VERIFIED** |
| **SEC-4.4.1-17** | High | `cancel_sale_atomic` | Missing inventory items during cancellation could leave sale marked cancelled without stock restitution | `20261126_phase_4_4_1_security_closure.sql` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (F6), `tests/inventory/cancellation-concurrency.test.mjs` (Scenario 4) | **VERIFIED** |
| **SEC-4.4.1-18** | High | `post_sale_atomic` & `SalesService` | Unlinked custom items using package units (`pack`, `box`, `bag`, `pouch`) without catalog definition | `20261126_phase_4_4_1_security_closure.sql` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (G1) | **VERIFIED** |
| **SEC-4.4.1-19** | High | `post_sale_atomic` | Client-supplied unit conversion factors deviating from catalog `pack_size_base` | `20261126_phase_4_4_1_security_closure.sql` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (G2, G3) | **VERIFIED** |
| **SEC-4.4.1-20** | Medium | Presentation Layer / Currency | Inconsistent currency formatting (dropping paise, dollar sign icons, unrounded floats) | `src/lib/currency.ts` | `tests/inventory/phase4.4.1-security-corrections.test.mjs` (H1-H4), `tests/inventory/inr-arithmetic-regression.test.mjs` | **VERIFIED** |
| **SEC-4.4.1.2-01** | Critical | `public.cancel_sale_atomic` | Concurrency race condition: sale/inventory mutated before idempotency key reservation conflict discovered | `20261127_phase_4_4_1_2_security_corrections.sql` | `tests/inventory/cancellation-concurrency.test.mjs` (Scenarios 1-5) | **FIXED — NOT VERIFIED** (Single-session verified in PGlite; multi-session concurrent execution NOT VERIFIED per SEC-4.4.1-12) |
| **SEC-4.4.1.2-02** | Critical | `public.post_sale_atomic` & SECURITY DEFINER context | Caller check used `CURRENT_USER = 'anon'`, which is always `'postgres'` in SECURITY DEFINER | `20261127_phase_4_4_1_2_security_corrections.sql` | `tests/inventory/service-role-identity-verification.test.mjs` (12 tests) | **VERIFIED** |
| **SEC-4.4.1.2-03** | High | `src/lib/currency.ts` | Contract mismatch (`calculateLineTotalPaise` returned rupees), floating-point multiplication, and lack of safe integer bounds | `src/lib/currency.ts` | `tests/inventory/inr-arithmetic-regression.test.mjs` (11 tests) | **VERIFIED** |

---

## 2. Detailed Findings Register & Audit Evidence

### SEC-4.4.1-01: Offline Authorization Ticket Unauthenticated Issuance
- **Severity:** Critical
- **Affected Component:** `public.issue_offline_authorization_ticket()`
- **Original Root Cause:** Function allowed callers without verified `auth.uid()`, defaulting to anonymous checks or trusting client parameters.
- **Corrective Change:** Enforced strict `auth.uid()` retrieval; verified store ownership and manager membership exclusively from database records (`public.store_members`, `public.stores`); rejected unprivileged or unauthenticated callers with error `42501`.
- **Migration / Source:** `supabase/migrations/20261125_phase_4_4_1_security_corrections.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Tests A1, A2).
- **Execution Evidence:** Tests A1 and A2 pass with exit code 0, confirming rejection with SQLSTATE `42501`.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-02: Direct Table Grants on Offline Authorization Tickets
- **Severity:** High
- **Affected Component:** `public.offline_authorization_tickets`
- **Original Root Cause:** Default table permissions granted `SELECT`, `INSERT`, `UPDATE` to client roles (`authenticated`, `anon`), allowing ticket extraction and signature forgery.
- **Corrective Change:** Executed `REVOKE ALL ON public.offline_authorization_tickets FROM anon, authenticated, public;` and enforced explicit deny policies.
- **Migration / Source:** `supabase/migrations/20261125_phase_4_4_1_security_corrections.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test A3).
- **Execution Evidence:** Direct queries by authenticated/anonymous roles throw permission denied (`42501`).
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-03: Offline Ticket Device Binding and Signature Verification
- **Severity:** High
- **Affected Component:** `public.post_sale_atomic()` / Offline Redemptions
- **Original Root Cause:** Offline sales were accepted without verifying logical device binding or HMAC-SHA256 signature against database-issued nonces.
- **Corrective Change:** Implemented server-side HMAC-SHA256 computation via `private.compute_ticket_signature`; compared client-submitted signatures and verified logical `device_id` binding.
- **Migration / Source:** `supabase/migrations/20261125_phase_4_4_1_security_corrections.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test A4).
- **Execution Evidence:** Manipulated device IDs and forged signatures are rejected with `23514` / `42501`.
- **Remaining Limitations:** Logical binding only. Client device ID is not backed by hardware TPM/Secure Enclave attestation.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-04: Pricing Override Impersonation by Cashiers
- **Severity:** Critical
- **Affected Component:** `public.post_sale_atomic()` / Price Overrides
- **Original Root Cause:** `p_override_by` was accepted from the client payload without verifying identity match against the authenticated caller, allowing cashiers to claim manager overrides.
- **Corrective Change:** Verified `IF p_override_by IS DISTINCT FROM v_caller_id THEN RAISE EXCEPTION 'Security Violation: Forged override_by' USING ERRCODE = '42501'`.
- **Migration / Source:** `supabase/migrations/20261125_phase_4_4_1_security_corrections.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Tests B1, B2).
- **Execution Evidence:** Impersonation attempts strictly rejected with error `42501`.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-05: Unlinked Custom Item Price Override Bypass
- **Severity:** High
- **Affected Component:** `public.post_sale_atomic()` / Custom Items
- **Original Root Cause:** Items without catalog IDs bypassed manager override checks and policy discount thresholds.
- **Corrective Change:** Applied identical discount threshold and manager override checks to custom items.
- **Migration / Source:** `supabase/migrations/20261125_phase_4_4_1_security_corrections.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test B3).
- **Execution Evidence:** Custom items with discounts exceeding policy limit without manager credentials fail with `42501`.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-06: Trivial Reason Bypass on Price Overrides
- **Severity:** Medium
- **Affected Component:** `src/lib/pricing-engine.ts`
- **Original Root Cause:** Override reason validation permitted single characters or empty strings.
- **Corrective Change:** Enforced minimum 5-character reason requirement across frontend and database constraints.
- **Migration / Source:** `src/lib/pricing-engine.ts` & `supabase/migrations/20261125_phase_4_4_1_security_corrections.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test B4).
- **Execution Evidence:** Short or empty reasons rejected across client and database layers.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-07: Fail-Open Behavior on Missing Store Pricing Policy
- **Severity:** High
- **Affected Component:** `public.post_sale_atomic()` & `PricingEngine`
- **Original Root Cause:** Missing pricing policy rows permitted cashiers to execute overrides without limit.
- **Corrective Change:** Implemented fail-closed logic: if pricing policy row is absent, all cashier overrides are strictly rejected (`42501`).
- **Migration / Source:** `supabase/migrations/20261125_phase_4_4_1_security_corrections.sql` & `src/lib/pricing-engine.ts`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test B5).
- **Execution Evidence:** Null policy yields immediate override rejection in both TypeScript and PostgreSQL.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-08: Mutation Queue Concurrency Race Conditions
- **Severity:** High
- **Affected Component:** `src/lib/mutation-queue.ts`
- **Original Root Cause:** Overlapping executions of `processQueue()` caused concurrent network requests and duplicate sync operations.
- **Corrective Change:** Implemented execution promise lock (`processingPromise`) to serialize concurrent invocations.
- **Migration / Source:** `src/lib/mutation-queue.ts`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test C1).
- **Execution Evidence:** Concurrent triggers await single execution; zero duplicate runs.
- **Remaining Limitations:** Applies to single JavaScript runtime instance.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-09: Stranded Mutations During Active Queue Processing
- **Severity:** Medium
- **Affected Component:** `src/lib/mutation-queue.ts`
- **Original Root Cause:** Mutations enqueued while `processQueue()` was executing were not processed until the subsequent trigger.
- **Corrective Change:** Dynamic queue re-reading from storage at the start of each queue-processing iteration.
- **Migration / Source:** `src/lib/mutation-queue.ts`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test C2).
- **Execution Evidence:** Dynamically enqueued items are drained in the active processing run.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-10: Non-Standard RPC Contract Handling in Mutation Queue
- **Severity:** Medium
- **Affected Component:** `src/lib/mutation-queue.ts`
- **Original Root Cause:** Missing status or unexpected return shapes were treated as successful sync completions.
- **Corrective Change:** Enforced strict status verification (`status === 'success'` or `status === 'already_processed'`); all other responses trigger retry or failure logging.
- **Migration / Source:** `src/lib/mutation-queue.ts`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Tests C3, C4).
- **Execution Evidence:** Malformed RPC responses correctly increment retry counts and fail closed.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-11: Uncaught Exceptions During Offline Sale Reconciliation
- **Severity:** High
- **Affected Component:** `src/lib/sales-service.ts`
- **Original Root Cause:** Failures during local stock rollback threw uncaught exceptions, losing failure logs and audit trails.
- **Corrective Change:** Encapsulated rollback in try/catch; persisted failed sale records and detailed diagnostics in local storage.
- **Migration / Source:** `src/lib/sales-service.ts`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test C5).
- **Execution Evidence:** Rollback failure caught gracefully; failure state and audit log recorded in storage.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-12: Multi-Session Database Concurrency Testing Limitation
- **Severity:** High
- **Affected Component:** Database Concurrency Verification Test Harness
- **Original Root Cause:** Testing harness relies on `@electric-sql/pglite` (WebAssembly in-process PostgreSQL), which is single-threaded and unable to execute true concurrent TCP/multi-session transactions.
- **Corrective Change:** Formally documented limitation; designed SQL mechanisms with atomic row-level pre-reservation, explicit `FOR UPDATE` lock hierarchies, and additive constraint checking.
- **Migration / Source:** Environmental Limitation / Test Harness
- **Regression Test:** `tests/inventory/cancellation-concurrency.test.mjs` (Scenario 6).
- **Execution Evidence:** Test runs with formal `NOT VERIFIED` assertion matching project policy.
- **Remaining Limitations:** Real-world multi-client concurrent verification requires an external PostgreSQL cluster test harness.
- **Final Status:** **NOT VERIFIED — independent PostgreSQL multi-session testing unavailable**

---

### SEC-4.4.1-13: Leftover Permissive Policies Widening Table Access
- **Severity:** High
- **Affected Component:** `public.sales`, `public.sale_items`
- **Original Root Cause:** Historical migrations contained permissive policies combining with OR semantics to allow unauthorized direct inserts/deletes.
- **Corrective Change:** Explicitly dropped obsolete permissive policies; confirmed zero permissive policies remain in `pg_policies`.
- **Migration / Source:** `supabase/migrations/20261126_phase_4_4_1_security_closure.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test E4), `DATABASE_SECURITY_AUDIT_REPORT.md`.
- **Execution Evidence:** `pg_policies` query confirms no permissive INSERT/DELETE policies on `sales` or `sale_items`.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-14: Unforced RLS on Private Idempotency Table
- **Severity:** High
- **Affected Component:** `private.cancellation_idempotency`
- **Original Root Cause:** Table lacked `FORCE ROW LEVEL SECURITY`, potentially bypassing RLS for table owners or inherited roles.
- **Corrective Change:** Executed `ALTER TABLE private.cancellation_idempotency ENABLE ROW LEVEL SECURITY; ALTER TABLE private.cancellation_idempotency FORCE ROW LEVEL SECURITY; REVOKE ALL ON private.cancellation_idempotency FROM anon, authenticated, public;`.
- **Migration / Source:** `supabase/migrations/20261126_phase_4_4_1_security_closure.sql` & `supabase/migrations/20261127_phase_4_4_1_2_security_corrections.sql`
- **Regression Test:** `DATABASE_SECURITY_AUDIT_REPORT.md` (pg_class audit query).
- **Execution Evidence:** `relrowsecurity = true` and `relforcerowsecurity = true` verified in database catalog.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-15: Cross-Sale Idempotency Key Reuse
- **Severity:** Critical
- **Affected Component:** `public.cancel_sale_atomic()`
- **Original Root Cause:** Submitting an existing idempotency key with a different `sale_id` returned the prior sale's response or caused silent divergence.
- **Corrective Change:** Idempotency registry validates that the stored `sale_id` matches `p_sale_id`. Mismatch raises SQLSTATE `23505` (Unique Violation / Key Conflict).
- **Migration / Source:** `supabase/migrations/20261126_phase_4_4_1_security_closure.sql` & `supabase/migrations/20261127_phase_4_4_1_2_security_corrections.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test F4), `tests/inventory/cancellation-concurrency.test.mjs` (Scenario 2).
- **Execution Evidence:** Attempting key reuse across distinct sales fails with error `23505`.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-16: Modification of Cancellation Provenance Columns
- **Severity:** High
- **Affected Component:** `public.sales`
- **Original Root Cause:** `cancel_reason` and `cancelled_by` could theoretically be modified after a sale was cancelled.
- **Corrective Change:** Added trigger `prevent_sale_header_modification` preventing changes to provenance fields once `status = 'cancelled'`.
- **Migration / Source:** `supabase/migrations/20261126_phase_4_4_1_security_closure.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test F5).
- **Execution Evidence:** Updates to provenance columns of cancelled sales fail with `23514`.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-17: Sale Marked Cancelled on Missing Inventory Item
- **Severity:** High
- **Affected Component:** `public.cancel_sale_atomic()`
- **Original Root Cause:** If an inventory row was missing during cancellation, the sale was marked cancelled without inventory restitution.
- **Corrective Change:** Enforced strict existence check; missing inventory row raises `02000` (Data Not Found) and rolls back the entire cancellation transaction.
- **Migration / Source:** `supabase/migrations/20261126_phase_4_4_1_security_closure.sql` & `supabase/migrations/20261127_phase_4_4_1_2_security_corrections.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test F6), `tests/inventory/cancellation-concurrency.test.mjs` (Scenario 4).
- **Execution Evidence:** Missing inventory item triggers rollback of both sale update and idempotency reservation with SQLSTATE `02000`.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-18: Custom Items Using Package Units Without Catalog Definition
- **Severity:** High
- **Affected Component:** `public.post_sale_atomic()` & `SalesService`
- **Original Root Cause:** Custom items could specify package units (`pack`, `box`, `bag`, `pouch`) without catalog-defined multiplier relationships.
- **Corrective Change:** Restricted custom item units strictly to canonical discrete/weight/volume units (`pcs`, `g`, `kg`, `ml`, `l`). Package units require catalog backing.
- **Migration / Source:** `supabase/migrations/20261126_phase_4_4_1_security_closure.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Test G1).
- **Execution Evidence:** Custom items with package units rejected with `23514`.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-19: Client Unit Conversion Factor Deviating from Catalog
- **Severity:** High
- **Affected Component:** `public.post_sale_atomic()`
- **Original Root Cause:** The client could pass arbitrary `unit_conversion_factor` values, distorting inventory deductions.
- **Corrective Change:** Derived conversion factors authoritatively from catalog item `pack_size_base`; rejected client-supplied deviations with SQLSTATE `23514`.
- **Migration / Source:** `supabase/migrations/20261126_phase_4_4_1_security_closure.sql`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Tests G2, G3).
- **Execution Evidence:** Deviating conversion factors fail with `23514`.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1-20: Inconsistent Presentation Layer Currency Formatting
- **Severity:** Medium
- **Affected Component:** Presentation Layer / `src/lib/currency.ts`
- **Original Root Cause:** UI screens had inconsistent currency formatting (dropping paise, dollar sign icons, unrounded floats).
- **Corrective Change:** Centralized all formatting in `src/lib/currency.ts` (`formatINR`) and ensured consistent ₹ symbol and decimal formatting across all components.
- **Migration / Source:** `src/lib/currency.ts`
- **Regression Test:** `tests/inventory/phase4.4.1-security-corrections.test.mjs` (Tests H1-H4), `tests/inventory/inr-arithmetic-regression.test.mjs`.
- **Execution Evidence:** All presentation currency tests pass with exit code 0.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1.2-01: Cancellation Idempotency Reservation Concurrency Race
- **Severity:** Critical (Release Blocking)
- **Affected Component:** `public.cancel_sale_atomic()`
- **Original Root Cause:** The previous cancellation implementation mutated the sale header and inventory records *before* checking or inserting the idempotency key into `private.cancellation_idempotency`. Catching `unique_violation` at the end of the transaction created a concurrency race where overlapping executions performed side effects before discovering key conflicts.
- **Corrective Change:** Completely redesigned `public.cancel_sale_atomic()` to atomically reserve the idempotency key in `private.cancellation_idempotency` with `store_id`, `sale_id`, `created_by`, and `status = 'in_progress'` *before* touching `sales`, `inventory_items`, or `stock_movements`. If the key already exists:
  - If bound to the same sale: immediately return the cached response without mutating stock.
  - If bound to a different sale: raise `23505` (Unique Violation).
  - If bound to a different store: raise `42501` (Permission Denied).
  If any error occurs during subsequent stock restitution or sale updates, the entire transaction rolls back, releasing the pre-reservation.
- **Migration / Source:** `supabase/migrations/20261127_phase_4_4_1_2_security_corrections.sql`
- **Regression Test:** `tests/inventory/cancellation-concurrency.test.mjs` (Scenarios 1-5).
- **Execution Evidence:** All 8 test assertions pass in `cancellation-concurrency.test.mjs` with exit code 0.
- **Remaining Limitations:** While single-session sequential atomicity, rollback on failure, key re-read, and cross-sale rejections are fully verified in PGlite, true multi-session concurrent TCP execution is physically constrained by the test harness and documented as `NOT VERIFIED` per SEC-4.4.1-12.
- **Final Status:** **FIXED — NOT VERIFIED** (Implementation verified in PGlite; independent multi-session concurrency pending production cluster verification).

---

### SEC-4.4.1.2-02: Insecure Service-Role Verification (`CURRENT_USER = 'anon'`)
- **Severity:** Critical (Release Blocking)
- **Affected Component:** `public.post_sale_atomic()` and Database Authorization Context
- **Original Root Cause:** `post_sale_atomic()` evaluated `CURRENT_USER = 'anon'` to determine caller context. Inside PostgreSQL `SECURITY DEFINER` functions, `CURRENT_USER` is always the function owner (`postgres`), never `'anon'`. Consequently, anonymous callers were not reliably distinguished, and trusted service-role requests could be conflated with arbitrary sessions.
- **Corrective Change:** Replaced flawed check with authoritative Supabase and PostgreSQL authentication context extraction:
  1. Inspect `request.jwt.claims` for `role` claim via `current_setting('request.jwt.claims', true)::json->>'role'` or `auth.role()`.
  2. If JWT role is `'anon'` or missing caller identity: fail closed with `42501` (Permission Denied).
  3. Ordinary authenticated users (`role = 'authenticated'`) must have valid `auth.uid()`; `p_created_by` cannot be spoofed.
  4. Service-role path (`auth.uid() IS NULL`) permitted ONLY when caller is positively verified as `role = 'service_role'` in JWT claims OR direct backend session with `SESSION_USER = 'postgres'`.
  5. In all cases, store membership and cashier/manager authorization are verified against database tables (`store_members`, `stores`).
- **Migration / Source:** `supabase/migrations/20261127_phase_4_4_1_2_security_corrections.sql`
- **Regression Test:** `tests/inventory/service-role-identity-verification.test.mjs` (12 tests).
- **Execution Evidence:** All 12 tests pass with exit code 0, verifying rejection of anonymous callers, spoofed user IDs, unverified service-role calls, and authorization enforcement.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**

---

### SEC-4.4.1.2-03: INR Arithmetic Contract Mismatches & Safe Integer Overflow
- **Severity:** High
- **Affected Component:** `src/lib/currency.ts`
- **Original Root Cause:** 
  1. `calculateLineTotalPaise()` returned rupees instead of integer paise despite its name.
  2. `multiplyMoney()` used raw floating-point arithmetic.
  3. Monetary inputs did not validate `Number.isSafeInteger()`, risking precision loss at large values.
  4. Invalid monetary inputs silently defaulted to `0`, concealing upstream financial calculation errors.
- **Corrective Change:**
  1. Enforced canonical integer paise arithmetic across all financial helpers.
  2. Corrected `calculateLineTotalPaise()` to return integer paise.
  3. Added `calculateLineTotalRupees()` for presentation-layer callers.
  4. Enforced `Number.isSafeInteger()` validation on all paise inputs and intermediate results.
  5. Implemented standard commercial half-away-from-zero rounding: `Math.sign(val) * Math.round(Math.abs(val))`, matching PostgreSQL `ROUND()` behavior.
  6. Implemented fail-closed input validation rejecting non-finite, negative (where prohibited), and invalid numbers with explicit `TypeError` / `RangeError` exceptions instead of silent zeroing.
- **Migration / Source:** `src/lib/currency.ts`
- **Regression Test:** `tests/inventory/inr-arithmetic-regression.test.mjs` (11 test suites, 29 sub-assertions).
- **Execution Evidence:** All 11 tests in `inr-arithmetic-regression.test.mjs` pass with exit code 0.
- **Remaining Limitations:** None.
- **Final Status:** **VERIFIED**
