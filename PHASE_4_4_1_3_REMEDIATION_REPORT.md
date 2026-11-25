# KiranaAssist — Phase 4.4.1.3 Complete Security Remediation Report

**Date:** 2026-11-25  
**Branch:** `phase-4.4.1.3-security-fixes` (branched from `165d5b9`, `checkpoint-post-phase-4.4.1.2`)  
**Baseline Checkpoint:** `checkpoint-post-phase-4.4.1.2` (`165d5b9`) / Phase 4.4.1.1 Baseline (`44c80a3`)  
**Phase 4.5 Gate:** **`PHASE 4.5: ON HOLD`**  

---

## 1. Executive Summary

This report documents the controlled security remediation executed in Phase 4.4.1.3 to resolve the verified defects and documentation gaps identified in `PHASE_4_4_1_2_INDEPENDENT_SECURITY_VERIFICATION.md`:

- **Git & Baseline Integrity:** All changes are isolated on branch `phase-4.4.1.3-security-fixes` created from `165d5b9`. Zero historical commits or historical migration files (`20261109`–`20261127`) were rewritten, amended, or modified. No migrations were applied to production or any live Supabase database.
- **Remediation A (INR Financial Arithmetic):** Replaced binary64 `* 100` rounding in `src/lib/currency.ts` with deterministic `BigInt` decimal parsing and commercial half-away-from-zero rounding matching PostgreSQL `ROUND(numeric, 2)`. Eliminated `Math.round(v * 100) / 100` bypasses in `src/lib/pricing-engine.ts`, `src/lib/sales-service.ts`, `src/lib/purchase-order-service.ts`, `src/lib/purchase-return-service.ts`, and `src/components/dashboard/BillingModal.tsx`.
- **Remediation B, C, D, E (Additive Migration `20261128_phase_4_4_1_3_security_remediation.sql`):**
  - Enforced explicit pre-lock tenant isolation and missing-item checks inside `public.cancel_sale_atomic()` plus `check_sale_item_store_consistency()` inventory store validation.
  - Hardened `cancel_sale_atomic()` and `post_sale_atomic()` `unique_violation` handling for `REPEATABLE READ` / `SERIALIZABLE` isolation (`40001`) and rejected visible `'pending'` rows (`40001`).
  - Reconciled `service_role` `EXECUTE` grants with actual identity logic: revoked `service_role` `EXECUTE` from `cancel_sale_atomic()` and `issue_offline_authorization_ticket()`, and removed the unauthenticated `postgres`/`supabase_admin` NULL-JWT fallback from `post_sale_atomic()`.
  - Revoked `USAGE ON SCHEMA private` from `authenticated`, enabled and forced RLS on `private.store_security_settings`, revoked `PUBLIC`/`anon` `EXECUTE` on `post_grn_receipt_atomic` and `post_purchase_return_atomic`, and revoked `PUBLIC`/`anon` privileges on `product_price_tiers`, `store_pricing_policies`, and all public/private tables.
- **Remediation F (Genuine Multi-Session PostgreSQL Concurrency Suite):** Created `tests/staging/postgres-concurrency-integration.test.mjs` (`npm run test:pg:concurrency`) using independent TCP connections, `pg_backend_pid()` verification, `pg_stat_activity` lock-wait observation, deadlock testing, and `REPEATABLE READ` concurrency checks. Execution against a live multi-session PostgreSQL daemon remains **`BLOCKED`** in this local environment because neither PostgreSQL nor Docker Engine is running.
- **Remediation G (Audit SQL & Report Reconciliation):** Corrected `supabase/audit_rls_and_grants.sql` (including fixing `defaclnsp` -> `defaclnamespace` and adding Part C fail-closed assertions) and reconciled `DATABASE_SECURITY_AUDIT_REPORT.md`, `PHASE_4_4_1_2_IMPLEMENTATION_REPORT.md`, `PHASE_4_4_1_2_TEST_REPORT.md`, and `PHASE_4_4_1_FINDINGS_REGISTER.md`.

---

## 2. Remediation Summary Matrix

| Remediation | Finding(s) Addressed | Primary Artifacts Modified / Created | Status |
| :--- | :--- | :--- | :--- |
| **A — INR Financial Arithmetic** | `AUD-A-01`, `AUD-A-02`, `SEC-4.4.1.2-03` | `src/lib/currency.ts`, `src/lib/pricing-engine.ts`, `src/lib/sales-service.ts`, `src/lib/purchase-order-service.ts`, `src/lib/purchase-return-service.ts`, `src/components/dashboard/BillingModal.tsx`, `tests/inventory/inr-arithmetic-regression.test.mjs` | **FIXED AND VERIFIED** |
| **B — Cancellation Tenant Isolation** | `AUD-B-01`, `SEC-4.4.1.2-04` | `supabase/migrations/20261128_phase_4_4_1_3_security_remediation.sql`, `tests/inventory/phase4.4.1.3-security-remediation.test.mjs` | **FIXED AND VERIFIED** (PGlite PG 18.6) |
| **C — Idempotency & Transaction Isolation** | `AUD-B-02`, `SEC-4.4.1.2-01` | `supabase/migrations/20261128_phase_4_4_1_3_security_remediation.sql`, `tests/inventory/phase4.4.1.3-security-remediation.test.mjs`, `tests/staging/postgres-concurrency-integration.test.mjs` | **PARTIALLY FIXED** (SQL & PGlite `REPEATABLE READ`/`SERIALIZABLE` verified; multi-session concurrent TCP test `BLOCKED`) |
| **D — Service-Role Identity & Grants** | `AUD-D-01`, `AUD-D-02`, `SEC-4.4.1.2-02` | `supabase/migrations/20261128_phase_4_4_1_3_security_remediation.sql`, `tests/inventory/service-role-identity-verification.test.mjs`, `tests/inventory/phase4.4.1.3-security-remediation.test.mjs` | **FIXED AND VERIFIED** (PGlite `SET LOCAL ROLE`; live PostgREST `authenticator` `NOT VERIFIED`) |
| **E — RLS, Private Schema & Grants** | `AUD-E-01`, `AUD-E-02` | `supabase/migrations/20261128_phase_4_4_1_3_security_remediation.sql`, `supabase/audit_rls_and_grants.sql`, `tests/inventory/phase4.4.1.3-security-remediation.test.mjs` | **FIXED AND VERIFIED** in PGlite (`AUD-E-02` live Supabase catalog **BLOCKED**) |
| **F — Genuine PostgreSQL Concurrency** | `AUD-C-01`, `SEC-4.4.1-12` | `tests/staging/postgres-concurrency-integration.test.mjs`, `package.json` | **BLOCKED** (Suite created & syntax-checked; no local PostgreSQL server available to execute) |
| **G — Audit SQL & Security Reports** | `AUD-F-01` | `supabase/audit_rls_and_grants.sql`, `DATABASE_SECURITY_AUDIT_REPORT.md`, `PHASE_4_4_1_2_IMPLEMENTATION_REPORT.md`, `PHASE_4_4_1_2_TEST_REPORT.md`, `PHASE_4_4_1_FINDINGS_REGISTER.md`, Phase 4.4.1.3 reports | **FIXED AND VERIFIED** |

---

## 3. Technical Details by Remediation Area

### 3.1 Remediation A — Deterministic INR Decimal-to-Paise Engine
- `src/lib/currency.ts` parses finite `number` inputs (via `Number.prototype.toString()`) and strict decimal/scientific `string` inputs into signed `BigInt` mantissas (`coeff * 10^(-scale)`), performing half-away-from-zero integer rounding (`remainder * 2 >= denominator`) without multiplying binary64 floats by `100`.
- Verified midpoint parity with PostgreSQL `ROUND(numeric, 2)`:
  - `1.005 -> 101` (`₹1.01`), `-1.005 -> -101` (`-₹1.01`), `0.005 -> 1`, `-0.005 -> -1`, `2.675 -> 268`, `-2.675 -> -268`, `1.015 -> 102`, `1.025 -> 103`, `1.035 -> 104`.
- Boundary and fail-closed guarantees:
  - `roundHalfAwayFromZero(-0.1)` and `toPaise(-0)` normalize to positive `0` (never `-0`).
  - Values exceeding `Number.MAX_SAFE_INTEGER` paise (₹90,071,992,547,409.91), including `1e308` and `'1e308'`, throw `RangeError` prior to large `BigInt` allocation.
  - Non-finite values (`NaN`, `Infinity`, `-Infinity`), `null`, `undefined`, and malformed strings (`''`, `'abc'`, `'₹100'`, `'1,000'`, `'0x10'`) throw `TypeError`.
- Added canonical helpers `multiplyPaiseByDecimal`, `scalePaiseByRatio`, `sumPaise`, and `sumMoney`, and replaced all `Math.round(... * 100) / 100` and raw float summation paths in `src/lib/pricing-engine.ts`, `src/lib/sales-service.ts`, `src/lib/purchase-order-service.ts`, `src/lib/purchase-return-service.ts`, and `src/components/dashboard/BillingModal.tsx`.

### 3.2 Remediation B & C — Cancellation Tenant Isolation & Isolation-Safe Idempotency
In `supabase/migrations/20261128_phase_4_4_1_3_security_remediation.sql`:
- `cancel_sale_atomic()` validates in sequence:
  1. Strict `authenticated` role & non-null `auth.uid()` (`42501`), plus DB membership (`owner`/`manager`).
  2. Reason length >= 5 (`23514`).
  3. Atomic pre-reservation in `private.cancellation_idempotency` (`status = 'pending'`). On `unique_violation`:
     - If `NOT FOUND` (concurrently committed row invisible to a `REPEATABLE READ` / `SERIALIZABLE` snapshot), raises SQLSTATE `40001` (`serialization_failure`) instead of evaluating `NULL IS DISTINCT FROM p_store_id` as `42501`.
     - If `store_id IS DISTINCT FROM p_store_id`, raises `42501`.
     - If `sale_id IS DISTINCT FROM p_sale_id`, raises `23505`.
     - If `status IS DISTINCT FROM 'completed'`, raises `40001` (never returns `'pending'` as success).
  4. `SELECT ... FROM public.sales WHERE id = p_sale_id FOR UPDATE` (`02000` if missing, `42501` if wrong store, `already_cancelled` if already cancelled).
  5. **Pre-mutation tenant & existence checks** BEFORE any `inventory_items` `FOR UPDATE` locks or mutations:
     - Rejects any `sale_items` row with `store_id IS DISTINCT FROM p_store_id` (`42501`).
     - Rejects any referenced `inventory_items` row with `store_id IS DISTINCT FROM p_store_id` (`42501`) via read-only join (no cross-tenant row lock acquired).
     - Rejects any missing referenced `inventory_items` upfront (`02000`).
  6. Locks `public.inventory_items` in deterministic `ORDER BY si.inventory_item_id ASC FOR UPDATE`, re-verifies `store_id = p_store_id`, restores stock, records `stock_movements`, updates `sales`, and marks `cancellation_idempotency` `'completed'`.
- `public.check_sale_item_store_consistency()` now also validates `inventory_items.store_id = NEW.store_id` on insert/update.

### 3.3 Remediation D & E — Identity Contracts, Private Schema & Privilege Hardening
- **Identity Contracts:**
  - `cancel_sale_atomic` & `issue_offline_authorization_ticket`: `authenticated` users only (`service_role`, `anon`, and `PUBLIC` revoked).
  - `post_sale_atomic`: `authenticated` users (`p_created_by` must be `NULL` or `auth.uid()`) AND verified `service_role` (`auth.uid() IS NULL`, JWT role `'service_role'` with trusted `SESSION_USER`, or direct `SESSION_USER = 'service_role'`, requiring valid store-member `p_created_by`). Unauthenticated `postgres`/`supabase_admin` calls with NULL JWT claims now fail closed (`42501`).
- **Schema & Catalog Hardening:**
  - `REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated; GRANT USAGE ON SCHEMA private TO service_role;`
  - RLS enabled and forced on `private.store_security_settings` with `REVOKE ALL` from `PUBLIC, anon, authenticated`.
  - `REVOKE ALL FROM PUBLIC, anon` on `post_grn_receipt_atomic` and `post_purchase_return_atomic` (retaining `authenticated, service_role`).
  - `REVOKE ALL FROM PUBLIC, anon` and explicit `authenticated` CRUD + `WITH CHECK` policy enforcement on `product_price_tiers` and `store_pricing_policies`.
  - Defensive `REVOKE ALL FROM PUBLIC, anon` across all 17 `public` tables.

---

## 4. Production & Phase 4.5 Gate

- **Phase 4.5 Status:** **`PHASE 4.5: ON HOLD`**
- **Production Approval:** **`NOT APPROVED`** — Genuine multi-session PostgreSQL concurrency (`tests/staging/postgres-concurrency-integration.test.mjs`) and live staging Supabase catalog verification (`supabase/audit_rls_and_grants.sql`, `tests/staging/rls-staging.mjs`) remain **BLOCKED** pending access to a dedicated non-production PostgreSQL/Supabase instance.
