# KiranaAssist — Phase 4.4.1.3 Test Execution Report

**Date of Execution:** 2026-11-25  
**Branch:** `phase-4.4.1.3-security-fixes` (branched from `165d5b9`)  
**Runtime Environment:** Windows (`win32`), Node.js `v26.13.0`, TypeScript `5`, Next.js `14.2.35`, `@electric-sql/pglite` `0.5.16` (`PostgreSQL 18.6 on wasm32-unknown-emscripten`)  
**External Database / Container Runtime Availability:** No running PostgreSQL TCP server, no `psql`, no `supabase` CLI, no `DATABASE_URL` / `TEST_DATABASE_URL`, and Docker Desktop Linux engine pipe unavailable.

---

## 1. Executed Commands & Observed Results

| Check / Command | Scope & Environment | Exit Code | Passed | Failed | Skipped / Blocked | Duration |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `npx tsc --noEmit` | Full TypeScript strict typecheck | `0` | Clean (0 errors) | `0` | `0` | — |
| `npm run test:voice` | `tests/voice/spoken-quantity.test.mjs` (Node.js) | `0` | `13` | `0` | `0` | `366.8 ms` |
| `npm test` | `tests/android/*.test.mjs` (Node.js + PGlite PG 18.6 WASM) | `0` | `131` | `0` | `0` | `58,348.6 ms` |
| `npm run test:inventory` | `tests/inventory/*.test.mjs` (Node.js + PGlite PG 18.6 WASM) | `0` | `245` | `0` | `0` | `265,673.3 ms` |
| `npm run build` | Next.js `14.2.35` static production build | `0` | `20` routes (`19 ○`, `1 ƒ`) | `0` | `0` | — |
| `node --check tests/staging/postgres-concurrency-integration.test.mjs` | Syntax verification of multi-session PG suite | `0` | Valid JS syntax | `0` | `0` | — |
| `npm run test:pg:concurrency` | `tests/staging/postgres-concurrency-integration.test.mjs` (Genuine multi-session PostgreSQL TCP) | `2` | `0` | `0` | **BLOCKED (10 scenarios)** | — |
| `npm run test:rls:staging` | `tests/staging/rls-staging.mjs` (Live Supabase staging) | Not run | `0` | `0` | **BLOCKED (No staging env)** | — |

**Total Automated Local Tests Passed (Observed):** `13 + 131 + 245 = 389` (`0` failed, `0` cancelled, `0` skipped, `0` todo).  
**Blocked External Database Suites:** Genuine multi-session PostgreSQL concurrency (`npm run test:pg:concurrency`, exit code `2`) and live Supabase staging catalog/RLS checks (`npm run test:rls:staging`).

---

## 2. Phase 4.4.1.3 Focused Security & Financial Regression Suites

### 2.1 `tests/inventory/inr-arithmetic-regression.test.mjs`
- **Observed Result:** `1` top-level suite / `12` subtests (`13` test items in `node:test`), `13` passed, `0` failed.
- **Verified Coverage:**
  - Midpoint parity directly compared against PGlite `ROUND(val::numeric, 2)`: `1.005 -> 101`, `-1.005 -> -101`, `0.005 -> 1`, `-0.005 -> -1`, `2.675 -> 268`, `-2.675 -> -268`, `1.015 -> 102`, `1.025 -> 103`, `1.035 -> 104`.
  - Zero and negative-zero normalization (`Object.is(roundHalfAwayFromZero(-0.1), 0)`).
  - Overflow enforcement: `toPaise(1e308)`, `toPaise('1e308')`, `toPaise('90071992547409.92')`, `toPaise(Number.MAX_SAFE_INTEGER)` all throw `RangeError`.
  - Non-finite (`NaN`, `Infinity`, `-Infinity`) and malformed numeric strings (`''`, `'abc'`, `'₹100'`, `'1,000'`, `'0x10'`) throw `TypeError`.
  - `multiplyMoney`, `calculateLineTotalPaise`, `PricingEngine.evaluateLinePrice`, and `SalesService.recordSale` integration.

### 2.2 `tests/inventory/phase4.4.1.3-security-remediation.test.mjs`
- **Observed Result:** `1` top-level suite / `9` subtests (`10` test items in `node:test`), `10` passed, `0` failed (`9,253.2 ms`), running against `supabase/schema.sql` + all `18` migrations (`20261109`–`20261128`).
- **Verified Coverage:**
  - **B1–B4:** Same-store cancellation; cross-store `inventory_item_id` rejected (`42501`) before Store B row locking/mutation even when `stock_movements` triggers are disabled; cross-store `sale_items.store_id` rejected (`42501`) before any mutation; missing inventory item rolls back cleanly (`02000`) leaving other valid items and `private.cancellation_idempotency` unchanged.
  - **C1:** `SERIALIZABLE` and `REPEATABLE READ` cancellation and retry behavior; visible `'pending'` idempotency row rejected with `40001`.
  - **D1:** Real `SET LOCAL ROLE` execution matrix across `authenticated` (owner, manager, cashier, outsider, impersonation), `anon`, `service_role` (no UID, valid actor, unauthorized actor), and unset/unknown roles; `has_function_privilege` assertions confirming `service_role` revoked from `cancel_sale_atomic` and `issue_offline_authorization_ticket`.
  - **E1–E3:** `private` schema `USAGE` revoked from `PUBLIC`/`anon`/`authenticated`; direct SQL `private.is_store_owner()` and `private.member_current_email()` fail (`42501 permission denied for schema private`) while authenticated RLS table queries succeed; `private.store_security_settings` RLS enabled & forced; `post_grn_receipt_atomic` & `post_purchase_return_atomic` `PUBLIC`/`anon` revoked; `product_price_tiers` & `store_pricing_policies` `PUBLIC`/`anon` revoked; `supabase/audit_rls_and_grants.sql` executed cleanly with all 7 Part C assertions passing.

### 2.3 `tests/inventory/service-role-identity-verification.test.mjs`
- **Observed Result:** `1` top-level suite / `12` subtests (`13` test items in `node:test`), `13` passed, `0` failed (`6,840.1 ms`).
- **Updated Coverage:** Added unset-JWT (`role=null, uid=null`) fail-closed test in `4.1` and `6.1` real `SET LOCAL ROLE` execution tests across `anon`, `service_role`, and `authenticated`.

### 2.4 `tests/inventory/cancellation-concurrency.test.mjs`
- **Observed Result:** `1` top-level suite / `7` subtests (`8` test items in `node:test`), `8` passed, `0` failed (`13,574.1 ms`).
- **Scope Limitation:** Executes sequentially on single-threaded PGlite WASM (`PostgreSQL 18.6`). Explicitly declares multi-session concurrency `NOT VERIFIED` when `TEST_DATABASE_URL` / `DATABASE_URL` is absent.

---

## 3. Blocked / Unexecuted External Database Tests

1. **`tests/staging/postgres-concurrency-integration.test.mjs` (`npm run test:pg:concurrency`):**
   - **Exit Code:** `2`
   - **Verbatim Output:**
     ```text
     BLOCKED / NOT VERIFIED: No PostgreSQL connection string configured (TEST_DATABASE_URL / DATABASE_URL unset).
     Multi-session PostgreSQL concurrency verification was NOT executed.
     ```
   - **Status:** **`BLOCKED`** — Must be executed against a dedicated non-production PostgreSQL server with `TEST_DATABASE_URL` set.
2. **Live Supabase Catalog & PostgREST Verification (`supabase/audit_rls_and_grants.sql`, `tests/staging/rls-staging.mjs`):**
   - **Status:** **`BLOCKED`** — No live Supabase staging credentials or `supabase` CLI in environment; `pg_default_acl` and PostgREST `exposed_schemas` on live Supabase remain uninspected.
