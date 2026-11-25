# KiranaAssist — Phase 4.4.1.2 Independent Security Verification

**Audit Date:** 2026-11-25  
**Role:** Principal Software Security Engineer, PostgreSQL/Supabase Security Auditor, Senior QA Engineer  
**Target Branch:** `phase-4.4.1-security-remediation`  
**Verified Checkpoint:** `165d5b9` (`checkpoint-post-phase-4.4.1.2`)  
**Baseline Checkpoint:** `44c80a3` (`checkpoint-pre-phase-4.4.1.2`)  
**Audit Scope:** Independent read-only code, SQL, test, and environment verification of Phase 4.4.1.2 remediation (zero code/migration/database modifications).

---

## 1. Executive Summary

- **Overall Verification Status:** **FAILED / INCOMPLETE VERIFICATION**
  - While local static compilation (`npx tsc --noEmit`, `npm run build`) and existing automated suites (`npm test`, `npm run test:inventory`, `npm run test:voice`) exit `0` under Node.js and single-threaded `@electric-sql/pglite` WASM, independent verification identified **reproducible defects** in INR midpoint rounding, defensive tenant checks inside `cancel_sale_atomic()`, SQL privilege/identity alignment, and **material inaccuracies** in the existing Phase 4.4.1.2 audit/test reports.
  - Furthermore, **genuine multi-session PostgreSQL concurrency** and **live Supabase catalog/runtime verification** were **NOT VERIFIED** because no external PostgreSQL server, Supabase CLI, or database credentials exist in the audit environment.
- **Production Security Closure Recommendation:** **`NOT APPROVED`**
- **Phase 4.5 Status:** **`PHASE 4.5: ON HOLD`**

### Evidence Categorization Summary

| Verification Category | Executed? | Scope & Findings Summary |
| :--- | :---: | :--- |
| 1. Source-code inspection | **Yes** | Inspected `src/lib/currency.ts`, `src/lib/pricing-engine.ts`, `src/lib/sales-service.ts`, `supabase/migrations/20261127_phase_4_4_1_2_security_corrections.sql`, historical migrations, `supabase/audit_rls_and_grants.sql`, test suites, and Phase 4.4.1.2 reports. |
| 2. Unit-test verification | **Yes** | Executed `inr-arithmetic-regression.test.mjs`, `npm run test:voice`, and pure JS unit tests; reproduced undocumented rounding failures (`1.005`, `-1.005`, `1.015`, `1.025`, `1.035`) directly via `node`. |
| 3. Single-session database testing | **Yes (PGlite WASM)** | Executed `npm test` (131 tests), `npm run test:inventory` (232 tests), plus read-only ephemeral PGlite (`PostgreSQL 18.6` WASM) checks for catalog state, `ROUND()` parity, `SET LOCAL ROLE`, and cross-store cancellation behavior. |
| 4. Genuine multi-session PostgreSQL testing | **No (`NOT VERIFIED`)** | No PostgreSQL daemon, `psql`, `pg` driver, `DATABASE_URL`, or `TEST_DATABASE_URL` available. PGlite is single-threaded in-process WASM and cannot test multi-connection lock contention. |
| 5. Live Supabase catalog verification | **No (`NOT VERIFIED`)** | No `supabase` CLI, `DATABASE_URL`, or Supabase project credentials available. `DATABASE_SECURITY_AUDIT_REPORT.md` contains no captured query output or environment/version proof. |
| 6. Production security conclusions | **Yes** | Production closure is **`NOT APPROVED`** due to reproducible defects and missing multi-session/live-catalog evidence. |

---

## 2. Repository Integrity

- **Active Branch:** `phase-4.4.1-security-remediation`
- **HEAD Commit:** `165d5b9` (`165d5b9fb77f9f0886e0ff004374dd1360e0a1f9`, tag `checkpoint-post-phase-4.4.1.2`)
- **Baseline Commit:** `44c80a3` (tag `checkpoint-pre-phase-4.4.1.2`)
- **Working-Tree Status Before Verification:**
  ```text
  On branch phase-4.4.1-security-remediation
  nothing to commit, working tree clean
  ```
- **Working-Tree Status After Verification (prior to creating this report):**
  ```text
  On branch phase-4.4.1-security-remediation
  nothing to commit, working tree clean
  ```
- **Confirmation:** Zero existing application, migration, test, configuration, or report files were modified. No commits, merges, rebases, resets, or Supabase mutations were executed. `PHASE_4_4_1_2_INDEPENDENT_SECURITY_VERIFICATION.md` is the only new repository file.

---

## 3. Verification Matrix

| Finding ID | Security Area | Evidence Examined | Actual Result | Expected Result | Reproduction Steps / Command | Risk | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **AUD-A-01** | A. INR Currency Arithmetic | `src/lib/currency.ts`, `tests/inventory/inr-arithmetic-regression.test.mjs`, PGlite `ROUND()` | `toPaise(1.005)` returns `100` (`₹1.00`) and `toPaise(-1.005)` returns `-100` (`-₹1.00`) because `1.005 * 100 === 100.49999999999999` in IEEE 754 binary64. `1.015`, `1.025`, `1.035` also round toward zero instead of away from zero. PostgreSQL `ROUND(1.005::numeric, 2)` returns `1.01` (`101` paise). | Exact commercial half-away-from-zero rounding matching PostgreSQL `ROUND()` for all decimal midpoints (`1.005 -> 101`, `-1.005 -> -101`). | `node --experimental-strip-types -e "import('./src/lib/currency.ts').then(c => console.log(c.toPaise(1.005), c.toPaise(-1.005)))"` | Client TypeScript totals diverge by 1 paise from PostgreSQL `ROUND()` on midpoint inputs; `post_sale_atomic` allows `0.01` tolerance rather than exact parity. | **FAILED** |
| **AUD-A-02** | A. INR Currency Arithmetic | `src/lib/currency.ts`, `src/lib/pricing-engine.ts`, `src/lib/sales-service.ts` | `calculateLineTotalPaise(1, 1.005, 0)` returns `100`; `toPaise(1e308)` throws `TypeError` instead of `RangeError`; `roundHalfAwayFromZero(-0.1)` returns `-0`. Furthermore, `pricing-engine.ts` and `sales-service.ts` do not call `currency.ts` arithmetic helpers and still use `Math.round(... * 100) / 100`. | All financial calculations use integer paise helpers with consistent error contracts (`RangeError` on overflow) and no `-0`. | Inspect `src/lib/pricing-engine.ts` lines 128–260 and `src/lib/sales-service.ts` lines 398–407; run `node` snippet for `toPaise(1e308)` and `calculateLineTotalPaise(1, 1.005, 0)`. | Centralized paise arithmetic in `currency.ts` is largely unused by core POS pricing/sales orchestration; `Math.round` is asymmetric on negative values and vulnerable to float drift. | **FAILED** |
| **AUD-B-01** | B. Cancellation & Idempotency | `20261127_phase_4_4_1_2_security_corrections.sql` (`cancel_sale_atomic`), `20261119_unit_aware_foundation.sql` (`enforce_child_store_matches_parent`) | `cancel_sale_atomic` does NOT check `v_inv_row.store_id IS DISTINCT FROM p_store_id` or `v_item.store_id IS DISTINCT FROM p_store_id` before `SELECT ... FOR UPDATE` and `UPDATE public.inventory_items`. In PGlite testing with a cross-store `sale_items.inventory_item_id`, `cancel_sale_atomic` locked and updated Store B's item, then aborted only when `INSERT INTO public.stock_movements` fired trigger `enforce_child_store_matches_parent()` (`42501`). | `cancel_sale_atomic` must explicitly validate `v_item.store_id = p_store_id` and `v_inv_row.store_id = p_store_id` BEFORE acquiring `FOR UPDATE` or executing `UPDATE public.inventory_items`. | Inspect `cancel_sale_atomic` lines 199–224; run ephemeral PGlite test inserting a cross-store `inventory_item_id` in `sale_items` and calling `cancel_sale_atomic`. | Relies entirely on a secondary trigger on `stock_movements` for tenant isolation; acquires cross-tenant row locks (`FOR UPDATE`) and attempts cross-tenant stock mutation before aborting; fails open if trigger is absent/disabled. | **PARTIALLY VERIFIED** (Blocked at commit by downstream trigger, but function-level check is missing) |
| **AUD-B-02** | B. Cancellation & Idempotency | `20261127_phase_4_4_1_2_security_corrections.sql` lines 113–193, 291–296 | Key pre-reservation in `private.cancellation_idempotency` executes before `sales` and `inventory_items` mutations; failure rolls back reservation (`02000`). However, under `REPEATABLE READ` / `SERIALIZABLE` isolation, a concurrent `unique_violation` handler running `SELECT * INTO v_existing_idem` will see 0 rows if the winner committed after the loser's snapshot began, falsely triggering `42501` (`NULL IS DISTINCT FROM p_store_id`). Also `result` is `'{"status":"pending"}'` until Step 11. | Safe concurrency across isolation levels and explicit handling when `v_existing_idem` is not visible or still `pending`. | Inspect `cancel_sale_atomic` lines 114–156; `cancellation-concurrency.test.mjs` Scenarios 1–6 (single-session PGlite). | Under non-default transaction isolation (`REPEATABLE READ`), concurrent duplicate key calls could raise false `42501` cross-store errors. | **PARTIALLY VERIFIED** |
| **AUD-C-01** | C. Genuine PostgreSQL Concurrency | `tests/inventory/cancellation-concurrency.test.mjs`, `package.json`, local environment | Test suite runs exclusively on `@electric-sql/pglite` (single-threaded WASM). No `pg` client, no `psql`, no `postgres` server, no `DATABASE_URL`/`TEST_DATABASE_URL`, and no multi-connection lock contention test exists or ran. | Independent multi-session PostgreSQL TCP concurrency tests with >=2 connections, overlapping transactions, same-key/different-key lock waits, and deadlock verification. | Run `npm run test:inventory`; inspect `cancellation-concurrency.test.mjs` lines 333–358; check local tools (`psql`, `postgres`, `DATABASE_URL`). | Real row-lock queuing (`INSERT` PK blocking, `FOR UPDATE` blocking, `READ COMMITTED` re-read visibility, deadlock behavior) under concurrent sessions is unverified. | **NOT VERIFIED** |
| **AUD-D-01** | D. Service-Role Identity Verification | `20261127_phase_4_4_1_2_security_corrections.sql`, `20261126_phase_4_4_1_security_closure.sql`, `service-role-identity-verification.test.mjs` | `cancel_sale_atomic` and `issue_offline_authorization_ticket` both have `GRANT EXECUTE ... TO authenticated, service_role`, yet both unconditionally require non-null `auth.uid()` (and ticket issuance requires `auth.role() = 'authenticated'`). Real `SET LOCAL ROLE service_role` calls with empty `sub` fail with `42501`. | Function execution `GRANT`s match implemented authorization paths (either revoke `service_role` execute or support verified `service_role` + actor validation). | Execute `SET LOCAL ROLE service_role; SET LOCAL request.jwt.claim.role = 'service_role'; SET LOCAL request.jwt.claim.sub = ''; SELECT public.cancel_sale_atomic(...)` in PGlite. | Grant/implementation mismatch causes `service_role` calls to fail unexpectedly; indicates lack of end-to-end testing under real PostgreSQL roles. | **FAILED** |
| **AUD-D-02** | D. Service-Role Identity Verification | `post_sale_atomic` lines 397–490, `service-role-identity-verification.test.mjs` | `post_sale_atomic` eliminates `CURRENT_USER = 'anon'` and verifies `auth.role()` and `SESSION_USER`. However, `service-role-identity-verification.test.mjs` executes exclusively as PGlite `postgres` superuser using simulated `SET request.jwt.claim.*` GUCs, never testing `SET ROLE`, PostgREST `authenticator`, or `EXECUTE` grants. Also, if `SESSION_USER IN ('service_role','postgres','supabase_admin')` and no JWT role is set, `v_is_service_role` becomes `TRUE` even if `auth.uid()` is null. | Verification under actual PostgreSQL role transitions (`authenticator`, `anon`, `authenticated`, `service_role`) and real PostgREST/Supabase JWT claim injection. | Inspect `service-role-identity-verification.test.mjs` lines 308–330; run PGlite `SET LOCAL ROLE` tests. | Simulated GUC tests in superuser context cannot detect missing `GRANT`/`REVOKE` errors or PostgREST role behavior. | **PARTIALLY VERIFIED** |
| **AUD-E-01** | E. RLS and Database Grants | `20261124`–`20261127` migrations, `20261119_procurement_grn_unit_aware.sql`, `20261120_tiered_pricing_engine.sql`, `supabase/audit_rls_and_grants.sql` | In PGlite catalog: (1) `20261124` & `20261125` ran `GRANT USAGE ON SCHEMA private TO authenticated`, allowing `authenticated` SQL callers to directly invoke `private.is_store_owner()`, `private.member_current_email()`, etc. (reversing `20261111`/`20261117` schema isolation); (2) `private.store_security_settings` has `relrowsecurity = false`; (3) `post_grn_receipt_atomic` & `post_purchase_return_atomic` retain `EXECUTE` for `PUBLIC`; (4) `product_price_tiers` & `store_pricing_policies` lack explicit `REVOKE ALL FROM PUBLIC, anon`. | Strict least-privilege schema/table/routine grants across all `public` and `private` objects; no `USAGE ON SCHEMA private` for `authenticated`; RLS enabled on sensitive tables; no unintended `PUBLIC` `EXECUTE`. | Run PGlite catalog audit queries from `supabase/audit_rls_and_grants.sql` and `SET LOCAL ROLE authenticated; SELECT private.is_store_owner(...)`. | Direct SQL access to `private.*` helpers for `authenticated` callers; relies on unverified Supabase `pg_default_acl` and PostgREST `exposed_schemas` config. | **PARTIALLY VERIFIED** (Live Supabase catalog **NOT VERIFIED**) |
| **AUD-E-02** | E. Live Supabase Catalog & Default ACLs | `supabase/audit_rls_and_grants.sql`, local environment | No live Supabase PostgreSQL instance is accessible. Effective `pg_default_acl`, PostgREST exposed schemas, `authenticator` role memberships, and live `pg_class`/`pg_policies`/`routine_privileges` could not be inspected. | Executed `audit_rls_and_grants.sql` against target staging/production Supabase catalog with full query output attached. | Check environment for `supabase`, `psql`, `DATABASE_URL` (all absent). | Live database drift, default ACLs granting `anon` privileges, or exposed `private` schema in PostgREST remain unknown. | **NOT VERIFIED** |
| **AUD-F-01** | F. Audit Evidence and Reports | `DATABASE_SECURITY_AUDIT_REPORT.md`, `PHASE_4_4_1_2_IMPLEMENTATION_REPORT.md`, `PHASE_4_4_1_2_TEST_REPORT.md`, `PHASE_4_4_1_FINDINGS_REGISTER.md` | Reports contain factual errors and unsubstantiated claims: (1) `DATABASE_SECURITY_AUDIT_REPORT.md` & `IMPLEMENTATION_REPORT.md` are dated `2026-11-22` (prior to `20261127` migration naming and `2026-11-23` commit) and claim live catalog verification with zero captured catalog output or DB version; (2) `IMPLEMENTATION_REPORT.md` misstates SQL implementation (`ON CONFLICT DO NOTHING`, `request.jwt.claims::json`, `search_path = public, pg_temp`, `inventory_items` forced RLS, `201` inventory tests); (3) `TEST_REPORT.md` misreports subtest counts (`11` vs `10`, `12` vs `11`, `8` vs `7`) and cites non-existent test filenames. | Audit reports must accurately match implemented code/SQL, cite real filenames and observed test counts, and distinguish PGlite simulation from live PostgreSQL/Supabase evidence. | Diff claims in `*.md` reports against `src/lib/currency.ts`, `20261127_phase_4_4_1_2_security_corrections.sql`, `tests/inventory/*`, and actual test runner output. | Misleads reviewers into believing live catalog checks and exact PG rounding parity were verified when they were not. | **FAILED** |

---

## 4. Detailed Findings

### Area A: INR Currency Arithmetic (`src/lib/currency.ts` & Financial Callers)

#### 1. Reproducible Failure: Half-Away-From-Zero Midpoint Rounding Mismatch with PostgreSQL `ROUND()`
`src/lib/currency.ts` documents:
> *"Midpoint rule: 0.005 rounds away from zero (0.005 -> 0.01; -0.005 -> -0.01)."*
> *"Half-away-from-zero rounding helper matching PostgreSQL ROUND(numeric, scale)."*

In `toPaise(rupees: number)` (lines 84–93), the implementation computes:
```ts
const paise = roundHalfAwayFromZero(rupees * 100);
```
where `roundHalfAwayFromZero(num)` (lines 44–50) computes `sign * Math.round(Math.abs(num))`.

Because `rupees` is an IEEE 754 binary64 floating-point number, multiplying by `100` before rounding loses precision on decimal midpoints whose binary64 representation or product falls strictly below `.5`:

| Input (INR) | JS `rupees * 100` | Actual `toPaise()` | Actual `fromPaise(toPaise())` | PostgreSQL `ROUND((v * 100)::numeric, 0)` | Expected Paise | Result |
| ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `1.005` | `100.49999999999999` | `100` | `1` (`₹1.00`) | `101` (`'1.01'`) | `101` | **FAIL** |
| `-1.005` | `-100.49999999999999` | `-100` | `-1` (`-₹1.00`) | `-101` (`'-1.01'`) | `-101` | **FAIL** |
| `0.005` | `0.5` | `1` | `0.01` | `1` (`'0.01'`) | `1` | PASS |
| `-0.005` | `-0.5` | `-1` | `-0.01` | `-1` (`'-0.01'`) | `-1` | PASS |
| `2.675` | `267.5` | `268` | `2.68` | `268` (`'2.68'`) | `268` | PASS |
| `-2.675` | `-267.5` | `-268` | `-2.68` | `-268` (`'-2.68'`) | `-268` | PASS |
| `1.015` | `101.49999999999999` | `101` | `1.01` | `102` (`'1.02'`) | `102` | **FAIL** |
| `1.025` | `102.49999999999999` | `102` | `1.02` | `103` (`'1.03'`) | `103` | **FAIL** |
| `1.035` | `103.49999999999999` | `103` | `1.03` | `104` (`'1.04'`) | `104` | **FAIL** |

- **Line-total and multiplication impact:**
  - `calculateLineTotalPaise(1, 1.005, 0)` returns `100` instead of `101`.
  - `calculateLineTotalPaise(1.005, 1.00, 0)` returns `100` instead of `101`.
  - `multiplyMoney(1.005, 1)` returns `1` instead of `1.01`.
- **Exception & Boundary Edge Cases:**
  - `toPaise(1e308)` overflows `rupees * 100` to `Infinity` before `Number.isSafeInteger()` is reached, throwing `TypeError: Cannot round non-finite value: Infinity` instead of `RangeError`.
  - `roundHalfAwayFromZero(-0.1)` returns `-0` (`Math.sign` is not used; `sign = num < 0 ? -1 : 1`, and `-1 * 0 === -0`).
- **Missing Integration Across Financial Services:**
  - `src/lib/pricing-engine.ts` (lines 128–130, 223, 236–251) and `src/lib/sales-service.ts` (lines 398, 407) **do not import or use** `toPaise`, `addMoney`, `subtractMoney`, `multiplyMoney`, or `calculateLineTotalPaise`. Both continue to use raw `Math.round(... * 100) / 100` and floating-point accumulation (`resolvedItems.reduce((sum, li) => sum + li.total, 0)`).
  - `tests/inventory/inr-arithmetic-regression.test.mjs` only tested `0.005`, `-0.005`, and `10.005`, missing `1.005`, `-1.005`, `1.015`, `1.025`, and `1.035`.

---

### Area B: Cancellation Transaction and Idempotency (`cancel_sale_atomic()` & `private.cancellation_idempotency`)

Inspected `supabase/migrations/20261127_phase_4_4_1_2_security_corrections.sql` (lines 30–303), `20261125_phase_4_4_1_security_corrections.sql`, `20261126_phase_4_4_1_security_closure.sql`, `20261120_pos_smart_billing_unit_aware.sql`, and `20261119_unit_aware_foundation.sql`.

1. **Idempotency Pre-Reservation Sequence (Lines 113–156):**
   - `cancel_sale_atomic()` checks caller authentication/membership (Steps 1–2) and reason length >= 5 (Step 3), then inserts into `private.cancellation_idempotency` (`status = 'pending'`, `result = '{"status": "pending"}'`) **before** locking `public.sales` or mutating `public.inventory_items` / `public.stock_movements`.
   - On any subsequent failure (e.g., `02000` missing sale or missing inventory item, `42501` wrong store), the PL/pgSQL exception aborts the transaction and rolls back the `private.cancellation_idempotency` row.
   - **Isolation-Level Edge Case:** On `unique_violation`, the handler queries `SELECT * INTO v_existing_idem FROM private.cancellation_idempotency WHERE idempotency_key = p_idempotency_key`. In `READ COMMITTED`, this sees the committed winner row once the winner commits. However, under `REPEATABLE READ` or `SERIALIZABLE` isolation, a transaction that started before the winner committed will see **no row** (`v_existing_idem` is `NULL`), causing `v_existing_idem.store_id IS DISTINCT FROM p_store_id` to evaluate to `TRUE` and falsely raise `42501`.

2. **Missing Explicit Store/Tenant Validation on Inventory Items During Cancellation (Lines 199–224):**
   - Step 8 loops over `public.sale_items` filtered only by `WHERE si.sale_id = p_sale_id AND si.inventory_item_id IS NOT NULL ORDER BY si.inventory_item_id ASC`.
   - It then executes:
     ```sql
     SELECT * INTO v_inv_row FROM public.inventory_items WHERE id = v_item.inventory_item_id FOR UPDATE;
     ...
     UPDATE public.inventory_items
     SET current_stock_base = current_stock_base + v_item.quantity_base, ...
     WHERE id = v_item.inventory_item_id
     ```
   - Because `cancel_sale_atomic()` is `SECURITY DEFINER`, RLS on `sale_items` and `inventory_items` is bypassed.
   - **Finding:** `cancel_sale_atomic()` **does NOT check** `v_inv_row.store_id IS DISTINCT FROM p_store_id` or `v_item.store_id IS DISTINCT FROM p_store_id` before locking and updating `public.inventory_items`!
   - **Verified Behavior in PGlite:** When a legacy or corrupted `sale_items` row in Store A references an `inventory_item_id` owned by Store B:
     - `cancel_sale_atomic` acquires a `FOR UPDATE` row lock on Store B's `inventory_items` row and updates it.
     - It is aborted *only afterward* when `INSERT INTO public.stock_movements` (line 227) fires the `BEFORE INSERT` trigger `enforce_child_store_matches_parent()` (`20261119_unit_aware_foundation.sql` lines 649–658), which raises `42501: Security Violation: stock movement store_id does not match its inventory item` and rolls back the transaction.
   - **Risk:** Relying on a downstream ledger trigger rather than explicit tenant validation inside `cancel_sale_atomic` violates defense-in-depth, permits cross-tenant row locking (`FOR UPDATE`) and speculative cross-tenant `UPDATE` prior to rollback, and would allow cross-store stock corruption if the trigger were absent or bypassed. Additionally, `post_sale_atomic` does not validate `sale_items` insert triggers against `inventory_items.store_id` (`check_sale_item_store_consistency` only verifies `sale_items.store_id = sales.store_id`).

3. **Lock Ordering & Deadlock Analysis:**
   - Verified in SQL source: `private.cancellation_idempotency` (PK insert) -> `public.sales` (`FOR UPDATE` by `id`) -> `public.inventory_items` (`ORDER BY si.inventory_item_id ASC`, `FOR UPDATE`).
   - Note: `post_sale_atomic()` locks `public.inventory_items` in `ORDER BY id ASC FOR UPDATE` (line 717) after inserting into `public.sales` (line 644), which is consistent with `sales` -> `inventory_items (ASC)` lock ordering. However, `post_sale_atomic()` locks `offline_authorization_tickets` before `sales` and `product_price_tiers` (`FOR SHARE`, line 874) after `inventory_items`. Real multi-session deadlock testing has not been executed.

4. **Unit Factor Division Edge Case (Line 225):**
   - `v_restored_stock_delta := ROUND((v_item.quantity_base / NULLIF(v_item.stock_unit_factor, 0))::numeric, 3);` — if a legacy `sale_items` row had `stock_unit_factor = 0` or `NULL`, `v_restored_stock_delta` evaluates to `NULL`, causing a `23502` `NOT NULL` violation on `stock_movements.quantity` (rolling back cancellation).

---

### Area C: Genuine PostgreSQL Concurrency (`tests/inventory/cancellation-concurrency.test.mjs`)

- **Status:** **`NOT VERIFIED`**
- **Findings from Inspection & Environment Check:**
  - `tests/inventory/cancellation-concurrency.test.mjs` uses `@electric-sql/pglite` (`PostgreSQL 18.6` compiled to single-threaded `wasm32-unknown-emscripten`).
  - `package.json` contains no `pg` PostgreSQL TCP client dependency.
  - `psql`, `postgres`, `pg_isready`, and `supabase` CLI are not installed; `DATABASE_URL` and `TEST_DATABASE_URL` are unset.
  - All 6 scenarios in `cancellation-concurrency.test.mjs` execute **sequentially** on a single PGlite connection (`await db.query(...)` followed by `await db.query(...)`).
  - There are **zero** overlapping transactions (`BEGIN` in Connection 1 holding an uncommitted `INSERT` or `FOR UPDATE` lock while Connection 2 blocks on the same key/sale), **zero** real PostgreSQL lock-wait queue tests, and **zero** multi-connection deadlock tests.
  - **Proposed Test Design (Not Created/Executed per Audit Constraints):** Use `node:worker_threads` or two independent `pg.Client` connections against a real PostgreSQL instance: Connection A opens `BEGIN`, calls `cancel_sale_atomic` (or holds an explicit lock on `public.sales` / `private.cancellation_idempotency` in a staging test transaction), Connection B concurrently invokes `cancel_sale_atomic` with (1) the same key & same sale, (2) the same key & different sale, (3) different keys & same sale, and (4) overlapping multi-item sales/cancellations in reverse item sets; assert Connection B blocks until Connection A `COMMIT`s or `ROLLBACK`s, verify final `current_stock_base`, `stock_movements` count, and `sales.status`.

---

### Area D: Service-Role Identity Verification (`post_sale_atomic()`, `cancel_sale_atomic()`, `service-role-identity-verification.test.mjs`)

1. **Grant vs. Function Logic Mismatch (`cancel_sale_atomic` & `issue_offline_authorization_ticket`):**
   - `20261127_phase_4_4_1_2_security_corrections.sql` lines 302–303 grant `EXECUTE` on `public.cancel_sale_atomic` to `authenticated, service_role`.
   - `20261126_phase_4_4_1_security_closure.sql` lines 199–200 grant `EXECUTE` on `public.issue_offline_authorization_ticket` to `authenticated, service_role`.
   - Yet **both** functions unconditionally require `v_caller_id := auth.uid(); IF v_caller_id IS NULL THEN RAISE EXCEPTION ... USING ERRCODE = '42501'`, and neither has a `service_role` path.
   - **Verified in PGlite via `SET LOCAL ROLE service_role`:**
     - `SELECT public.cancel_sale_atomic(...)` -> **REJECTED** (`42501 Security Violation: Authenticated identity required to cancel sales`).
     - `SELECT public.issue_offline_authorization_ticket(...)` -> **REJECTED** (`42501 Security Violation: Authenticated identity required to issue offline tickets`).

2. **`post_sale_atomic()` Identity Logic (`20261127` lines 397–490):**
   - `CURRENT_USER = 'anon'` was successfully removed.
   - Extracts `v_jwt_role := auth.role()` (falling back to `current_setting('request.jwt.claim.role', true)`) and `v_caller_id := auth.uid()`.
   - Rejects `v_jwt_role = 'anon' OR SESSION_USER = 'anon'` when `v_caller_id IS NOT NULL` (`42501`).
   - Authenticated path (`v_caller_id IS NOT NULL`) checks `private.is_store_owner` / `private.has_store_role` and enforces `p_created_by IS NOT DISTINCT FROM v_caller_id`.
   - Service-role path (`v_jwt_role = 'service_role'` OR `v_jwt_role IS NULL AND SESSION_USER IN ('service_role', 'postgres', 'supabase_admin')`) requires non-null `p_created_by` belonging to `public.store_members` or `public.stores`.
   - **Subtle Edge Case:** If a real PostgreSQL connection runs directly as `postgres` (no JWT claim set, `v_jwt_role IS NULL`) without an `auth.uid()`, `v_is_service_role` evaluates to `TRUE`. In Supabase PostgREST, `SESSION_USER` is `authenticator` and `request.jwt.claim.role` is populated; however, this relies on PostgREST GUC integrity and `auth.role()` returning `NULL` (not `''`) when unset.

3. **Test Harness Simulation Limitation (`service-role-identity-verification.test.mjs`):**
   - All 11 subtests run as PGlite's `postgres` superuser using `SET request.jwt.claim.role = ...` and `SET request.jwt.claim.sub = ...`.
   - The suite **never executes `SET ROLE`** (`anon`, `authenticated`, `service_role`, or `authenticator`), so it never verifies actual PostgreSQL `EXECUTE` ACLs or non-superuser `SESSION_USER` behavior.
   - Notably, Test `4.1` passes `role = 'unrecognized_guest'` rather than `role = null`, because passing `role = null` as `postgres` superuser in PGlite causes `v_jwt_role IS NULL AND SESSION_USER = 'postgres'` to treat the caller as `service_role`!

---

### Area E: RLS and Database Grants

Catalog queries from `supabase/audit_rls_and_grants.sql` were executed inside ephemeral PGlite (`PostgreSQL 18.6` WASM) after applying `supabase/schema.sql` and all 16 migrations (`20261111` through `20261127`). Live Supabase catalog inspection could not be performed.

1. **RLS & `FORCE ROW LEVEL SECURITY` (PGlite Catalog):**
   - **Forced (`relrowsecurity = true`, `relforcerowsecurity = true`):** `private.cancellation_idempotency`, `public.offline_authorization_tickets`, `public.sale_items`, `public.sales`, `public.stock_movements`.
   - **RLS Enabled, NOT Forced (`relrowsecurity = true`, `relforcerowsecurity = false`):** `goods_received_notes`, `grn_items`, `inventory_items`, `product_price_tiers`, `purchase_invoices`, `purchase_order_items`, `purchase_orders`, `purchase_payments`, `purchase_return_items`, `purchase_returns`, `store_invitations`, `store_members`, `store_pricing_policies`, `stores`, `suppliers`. (Note: `PHASE_4_4_1_2_IMPLEMENTATION_REPORT.md` line 161 inaccurately lists `public.inventory_items` as `RLS enabled, forced`.)
   - **RLS Disabled (`relrowsecurity = false`, `relforcerowsecurity = false`):** **`private.store_security_settings`** (though direct privileges are revoked from `PUBLIC`, `anon`, and `authenticated` in `20261123`/`20261124`).

2. **`private` Schema Exposure to `authenticated`:**
   - `20261124_phase_4_4_security_hardening.sql` (line 188) and `20261125_phase_4_4_1_security_corrections.sql` (line 1452) execute `GRANT USAGE ON SCHEMA private TO authenticated;`.
   - Verified in PGlite: under `SET LOCAL ROLE authenticated`, `SELECT private.is_store_owner(...)` and `SELECT private.member_current_email()` **succeed** directly via SQL. This reverses the defense-in-depth design in `20261111_secure_rls_remediation.sql` and `20261117_member_security_remediation.sql` (which intentionally withheld `USAGE ON SCHEMA private` from `authenticated`). Exposure over HTTP depends on Supabase PostgREST `exposed_schemas` configuration (`private` excluded), which is **NOT VERIFIED** in live Supabase.

3. **Policies & Table Grants:**
   - `stock_movements_insert_policy` was dropped in `20261127`. `sales`, `sale_items`, and `stock_movements` have only `SELECT` policies (`TO authenticated`) and only `SELECT` table privileges for `authenticated` (`ALL` revoked from `PUBLIC`, `anon`; DML revoked from `authenticated`).
   - `offline_authorization_tickets` and `private.cancellation_idempotency` have zero client policies and `ALL` revoked from `PUBLIC`, `anon`, `authenticated`.
   - **Gap on `product_price_tiers` and `store_pricing_policies`:** `20261120_tiered_pricing_engine.sql` never issued `REVOKE ALL FROM PUBLIC, anon` or explicit `GRANT ... TO authenticated` for `product_price_tiers` or `store_pricing_policies`. In PGlite (which lacks Supabase's default ACLs), `authenticated` has zero table grants on those two tables; in live Supabase, `pg_default_acl` typically grants `ALL` on `public` tables to `anon` and `authenticated` unless revoked.

4. **`SECURITY DEFINER` Search Paths & Function Grants:**
   - All 17 `SECURITY DEFINER` functions in `public` and `private` in the PGlite catalog have `proconfig = ['search_path=""']`. (Zero functions in `public`/`private` lack `proconfig`.)
   - **Unrestricted `PUBLIC` `EXECUTE` on Procurement RPCs:** `public.post_grn_receipt_atomic` and `public.post_purchase_return_atomic` (`20261119_procurement_grn_unit_aware.sql`, `SECURITY INVOKER`) retain default `PUBLIC` `EXECUTE` privileges (never revoked from `PUBLIC` or `anon`).

5. **Unverified Live Supabase Catalog Items (`NOT VERIFIED`):**
   - `pg_default_acl` on the live Supabase project, PostgREST `pgrst.db_schemas` / exposed schemas, effective `authenticator` role inheritance, `auth.uid()` / `auth.role()` definitions in live `auth` schema, and live `pg_policies` / `pg_proc` state.

---

### Area F: Audit Evidence and Reports

Inspection of `DATABASE_SECURITY_AUDIT_REPORT.md`, `PHASE_4_4_1_2_IMPLEMENTATION_REPORT.md`, `PHASE_4_4_1_2_TEST_REPORT.md`, and `PHASE_4_4_1_FINDINGS_REGISTER.md` revealed multiple factual discrepancies:

1. **Date & Migration Sequence Mismatch:**
   - `DATABASE_SECURITY_AUDIT_REPORT.md`, `PHASE_4_4_1_2_IMPLEMENTATION_REPORT.md`, and `PHASE_4_4_1_FINDINGS_REGISTER.md` are dated `2026-11-22`; `PHASE_4_4_1_2_TEST_REPORT.md` is dated `2026-11-23`; commit `165d5b9` is dated `2026-11-23 16:03:09 +0530`; yet the migration is timestamped `20261127_phase_4_4_1_2_security_corrections.sql` (`2026-11-27`).
2. **Unsubstantiated Live Catalog Claims (`DATABASE_SECURITY_AUDIT_REPORT.md`):**
   - Claims *"a comprehensive, zero-assumption audit of the effective PostgreSQL catalog was performed"* and marks `pg_class`, `pg_policies`, `table_privileges`, `routine_privileges`, and `pg_proc.proconfig` checks as `VERIFIED`, yet provides **no raw catalog output**, **no database version**, and **no environment identifier** (staging/production vs. PGlite).
3. **Inaccurate Implementation Descriptions (`PHASE_4_4_1_2_IMPLEMENTATION_REPORT.md`):**
   - Line 94 claims `cancel_sale_atomic` uses `INSERT ... ON CONFLICT (key) DO NOTHING`; actual SQL uses `BEGIN INSERT ... EXCEPTION WHEN unique_violation THEN ... END`.
   - Line 133 claims `post_sale_atomic` parses `current_setting('request.jwt.claims', true)::json->>'role'`; actual SQL calls `auth.role()` with fallback to `current_setting('request.jwt.claim.role', true)`.
   - Line 161 claims `public.inventory_items` has `FORCE ROW LEVEL SECURITY` (`relforcerowsecurity = false` in actual catalog).
   - Line 169 claims functions use `SET search_path = public, pg_temp;`; actual SQL uses `SET search_path = ''`.
   - Line 195 claims `npm run test:inventory` had `201 tests passed`; actual count is `232`.
4. **Inaccurate Test Counts & Filenames (`PHASE_4_4_1_2_TEST_REPORT.md`):**
   - Reports `inr-arithmetic-regression.test.mjs (11 tests)` (actual: `10` subtests under 1 suite), `service-role-identity-verification.test.mjs (12 tests)` (actual: `11` subtests under 1 suite), and `cancellation-concurrency.test.mjs (Scenarios 1-5, 8 tests)` (actual: `7` subtests under 1 suite).
   - Cites non-existent filenames (`units-regression.test.mjs`, `quantity-precision.test.mjs`, `purchase-receiving.test.mjs`, `pos-sales.test.mjs`, `adversarial-security.test.mjs`).
5. **Misclassified Finding Status (`PHASE_4_4_1_FINDINGS_REGISTER.md`):**
   - Marks `SEC-4.4.1.2-03` (`currency.ts`) as `VERIFIED` despite midpoint rounding failures on `1.005`, `-1.005`, `1.015`, `1.025`, `1.035`.
   - Marks `SEC-4.4.1.2-02` (`post_sale_atomic` service-role verification) as `VERIFIED` with `"Remaining Limitations: None"`, omitting that tests ran only as PGlite `postgres` superuser with simulated GUCs and that `cancel_sale_atomic` / `issue_offline_authorization_ticket` fail when invoked by `service_role`.

---

## 5. Test Evidence

### 5.1 Local Unit & Static Build Verification (Executed in Audit Session)

| Check / Command | Scope | Exit Code | Observed Result |
| :--- | :--- | :---: | :--- |
| `npx tsc --noEmit` | TypeScript 5 strict typecheck | `0` | Clean compilation (0 errors, no output). |
| `npm run test:voice` | `tests/voice/spoken-quantity.test.mjs` | `0` | `tests 13`, `pass 13`, `fail 0`, `skipped 0`. |
| `node --experimental-strip-types --test tests/inventory/inr-arithmetic-regression.test.mjs` | `src/lib/currency.ts` unit regression | `0` | `1` top-level test, `10` subtests passed (included in `test:inventory` total). |
| Ad-hoc `node` midpoint check on `src/lib/currency.ts` | Decimal midpoints & boundary cases | `0` | **Reproduced failures:** `toPaise(1.005) === 100`, `toPaise(-1.005) === -100`, `toPaise(1.015) === 101`, `toPaise(1.025) === 102`, `toPaise(1.035) === 103`, `calculateLineTotalPaise(1, 1.005, 0) === 100`, `toPaise(1e308)` throws `TypeError`, `roundHalfAwayFromZero(-0.1)` returns `-0`. |
| `npm run build` | Next.js 14.2.35 production build | `0` | Compiled successfully; `20` routes generated (`19` static `○`, `1` dynamic `ƒ /api/scan`). |

### 5.2 PGlite Single-Session WASM Tests (Executed in Audit Session)

- **`npm test` (`tests/android/*.test.mjs`):** Exit code `0` — `tests 131`, `pass 131`, `fail 0`, `cancelled 0`, `skipped 0`. (Database tests inside `tests/android/` use single-session `@electric-sql/pglite` WASM.)
- **`npm run test:inventory` (`tests/inventory/*.test.mjs`):** Exit code `0` — `tests 232`, `pass 232`, `fail 0`, `cancelled 0`, `skipped 0`.
  - Includes `cancellation-concurrency.test.mjs` (`1` suite / `7` subtests), `service-role-identity-verification.test.mjs` (`1` suite / `11` subtests), `inr-arithmetic-regression.test.mjs` (`1` suite / `10` subtests), and `phase4.4.1-security-corrections.test.mjs`.
- **Independent PGlite Forensic Verification (`PostgreSQL 18.6 (PGlite 0.5.16) on wasm32-unknown-emscripten`):**
  - **PostgreSQL `ROUND()` parity:** `ROUND((1.005 * 100)::numeric, 0) = 101` (`'1.01'`), `ROUND((-1.005 * 100)::numeric, 0) = -101` (`'-1.01'`).
  - **Cross-store inventory item in `cancel_sale_atomic`:** Locked and updated Store B item before aborting on `stock_movements` trigger `enforce_child_store_matches_parent()` (`42501`).
  - **Actual `SET LOCAL ROLE` execution:**
    - `ROLE=anon` calling `post_sale_atomic` / `cancel_sale_atomic` / `sales` / `product_price_tiers` -> `42501 permission denied`.
    - `ROLE=service_role` calling `cancel_sale_atomic` -> `42501 Security Violation: Authenticated identity required to cancel sales`.
    - `ROLE=service_role` calling `issue_offline_authorization_ticket` -> `42501 Security Violation: Authenticated identity required to issue offline tickets`.
    - `ROLE=authenticated` calling `private.is_store_owner` -> **ALLOWED** (`{"is_store_owner":true}`).
    - `ROLE=authenticated` calling `private.member_current_email` -> **ALLOWED** (`{"member_current_email":null}`).

### 5.3 Real PostgreSQL Tests
- **NOT EXECUTED (`NOT VERIFIED`).** No standalone PostgreSQL server, `psql`, `postgres` binary, or `DATABASE_URL` / `TEST_DATABASE_URL` exists in the environment.

### 5.4 Multi-Session Concurrency Tests
- **NOT EXECUTED (`NOT VERIFIED`).** Zero multi-connection concurrent tests exist in the repository (`tests/inventory/cancellation-concurrency.test.mjs` runs sequentially on a single PGlite WASM instance).

### 5.5 Live Supabase Catalog Checks
- **NOT EXECUTED (`NOT VERIFIED`).** No `supabase` CLI, staging/production URL, or database credentials exist in the environment; `supabase/audit_rls_and_grants.sql` has no captured live execution output in the repository.

---

## 6. Outstanding Risks

1. **INR Financial Rounding Divergence (High):** `src/lib/currency.ts` fails commercial half-away-from-zero rounding on binary64 midpoints (`1.005`, `-1.005`, `1.015`, `1.025`, `1.035`), producing 1-paise discrepancies against PostgreSQL `ROUND(numeric, 2)`. Moreover, `src/lib/pricing-engine.ts` and `src/lib/sales-service.ts` bypass `currency.ts` integer-paise arithmetic entirely.
2. **Unverified Multi-Session Concurrency & Isolation-Level Race (Critical):** Concurrent cancellation with identical or competing idempotency keys, `FOR UPDATE` row-lock contention, and deadlock freedom have never been tested against real multi-connection PostgreSQL. Additionally, `cancel_sale_atomic`'s `unique_violation` re-read fails under `REPEATABLE READ` / `SERIALIZABLE` isolation.
3. **Missing Explicit Inventory Tenant Check Inside `cancel_sale_atomic()` (High):** `cancel_sale_atomic()` locks (`FOR UPDATE`) and updates `public.inventory_items` without checking `inventory_items.store_id = p_store_id` or `sale_items.store_id = p_store_id`, relying solely on a downstream `stock_movements` trigger to roll back the transaction.
4. **Role Grant vs. Identity Check Mismatches (Medium):** `cancel_sale_atomic` and `issue_offline_authorization_ticket` grant `EXECUTE` to `service_role` yet unconditionally reject `service_role` callers lacking `auth.uid()`.
5. **`private` Schema Exposure & Incomplete Table/Routine Hardening (Medium–High):** `authenticated` holds `USAGE ON SCHEMA private` (permitting direct SQL calls to `private.is_store_owner`, `private.member_current_email`, etc.); `private.store_security_settings` has RLS disabled; `post_grn_receipt_atomic` and `post_purchase_return_atomic` retain `PUBLIC` `EXECUTE`; `product_price_tiers` and `store_pricing_policies` lack explicit `REVOKE ALL FROM PUBLIC, anon`.
6. **Unverified Live Supabase Catalog & Inaccurate Audit Documentation (High):** No live Supabase catalog output (`pg_default_acl`, `pg_policies`, `pg_class`, `routine_privileges`, PostgREST `exposed_schemas`) exists, and existing Phase 4.4.1.2 reports contain inaccurate dates, test counts, filenames, and SQL descriptions.

---

## 7. Production Closure Decision

**Decision:** **`NOT APPROVED`**

**Evidence Basis:**
1. **Reproducible Implementation Failures:** `src/lib/currency.ts` does not guarantee its documented half-away-from-zero rounding or PostgreSQL `ROUND()` parity (`toPaise(1.005) === 100` vs. PostgreSQL `101`; `toPaise(-1.005) === -100` vs. PostgreSQL `-101`), and core pricing/sales services (`pricing-engine.ts`, `sales-service.ts`) do not use `currency.ts` paise math.
2. **Defense-in-Depth & Privilege Gaps:** `cancel_sale_atomic()` performs cross-tenant `FOR UPDATE` locking and `UPDATE` on `inventory_items` before a downstream `stock_movements` trigger aborts it; `service_role` `EXECUTE` grants on `cancel_sale_atomic` and `issue_offline_authorization_ticket` conflict with their `auth.uid()` requirements; `USAGE ON SCHEMA private` is granted to `authenticated`.
3. **Critical Unverified Controls:** Genuine multi-session PostgreSQL concurrency (`SEC-4.4.1-12` / `SEC-4.4.1.2-01`) and live Supabase catalog/PostgREST configuration (`supabase/audit_rls_and_grants.sql`) remain **NOT VERIFIED**.
4. **Audit Trail Integrity:** Existing Phase 4.4.1.2 reports (`DATABASE_SECURITY_AUDIT_REPORT.md`, `PHASE_4_4_1_2_IMPLEMENTATION_REPORT.md`, `PHASE_4_4_1_2_TEST_REPORT.md`, `PHASE_4_4_1_FINDINGS_REGISTER.md`) make unsubstantiated `VERIFIED` claims and contain verifiable inaccuracies.

---

## 8. Phase 4.5 Gate

**`PHASE 4.5: ON HOLD`**

Phase 4.5 must remain strictly on hold until all of the following evidence is produced and independently verified:

1. **Decimal-Safe INR Arithmetic & Service Integration:** Fix `src/lib/currency.ts` (decimal/string-scaled or epsilon-free exact decimal parsing/rounding) so `toPaise`, `multiplyMoney`, and `calculateLineTotalPaise` match PostgreSQL `ROUND(numeric, 2)` on all midpoint cases (`1.005`, `-1.005`, `0.005`, `-0.005`, `2.675`, `-2.675`, `1.015`, `1.025`, `1.035`), enforce `RangeError` on numeric overflow, wire `pricing-engine.ts` and `sales-service.ts` to canonical paise arithmetic, and add regression tests for all midpoint cases.
2. **Explicit Tenant Guard in `cancel_sale_atomic()`:** Add explicit `v_item.store_id IS DISTINCT FROM p_store_id` and `v_inv_row.store_id IS DISTINCT FROM p_store_id` (`42501`) checks inside `cancel_sale_atomic()` prior to locking/mutating `public.inventory_items`, plus regression tests covering legacy cross-store references.
3. **Genuine Multi-Session PostgreSQL Concurrency Evidence:** Execute an independent multi-connection (`>= 2` TCP sessions) test suite against a real PostgreSQL server covering simultaneous same-key/same-sale, same-key/different-sale, different-key/same-sale, rollback on failure, and opposing-order deadlock checks, with captured raw output and PostgreSQL server version.
4. **Role & Privilege Alignment:** Reconcile `service_role` `EXECUTE` grants vs. `auth.uid()` checks on `cancel_sale_atomic` and `issue_offline_authorization_ticket`; revoke `USAGE ON SCHEMA private` from `authenticated` (verifying RLS policies still work via `SET ROLE authenticated`); enable RLS on `private.store_security_settings`; revoke `PUBLIC` `EXECUTE` on procurement RPCs and `PUBLIC`/`anon` privileges on `product_price_tiers` and `store_pricing_policies`; re-run identity tests under actual `SET ROLE` transitions.
5. **Live Staging Supabase Catalog Audit Output:** Execute `supabase/audit_rls_and_grants.sql` and `tests/staging/rls-staging.mjs` against a live staging Supabase instance (never production) and attach sanitized, verbatim catalog output including `pg_default_acl` and PostgREST `exposed_schemas` verification.
6. **Corrected Audit Documentation:** Reconcile `DATABASE_SECURITY_AUDIT_REPORT.md`, `PHASE_4_4_1_2_IMPLEMENTATION_REPORT.md`, `PHASE_4_4_1_2_TEST_REPORT.md`, and `PHASE_4_4_1_FINDINGS_REGISTER.md` to eliminate inaccurate counts, filenames, dates, and unsubstantiated claims.
