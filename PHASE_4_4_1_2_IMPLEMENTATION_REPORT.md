# KiranaAssist — Phase 4.4.1.2 Implementation Report (Corrected Historical Record)
## Security Corrections, INR Financial Integrity & Database Hardening

**Checkpoint Commit:** `165d5b9` (`checkpoint-post-phase-4.4.1.2`)  
**Commit Date:** 2026-11-23 (Original draft was misdated `2026-11-22`; reconciled 2026-11-25 during Phase 4.4.1.3 Remediation G)  
**Branch:** `phase-4.4.1-security-remediation`  
**Base Checkpoint:** `checkpoint-pre-phase-4.4.1.2` (`44c80a3`)  
**Status at Checkpoint `165d5b9`:** **SUPERSEDED BY PHASE 4.4.1.3** (Independent verification identified defects in midpoint rounding, `cancel_sale_atomic` pre-lock tenant checks, `service_role` grant alignment, `private` schema grants, and inaccurate claims in this report; see `PHASE_4_4_1_2_INDEPENDENT_SECURITY_VERIFICATION.md` and `PHASE_4_4_1_3_REMEDIATION_REPORT.md`).

---

## 1. Executive Summary

Phase 4.4.1.2 introduced `supabase/migrations/20261127_phase_4_4_1_2_security_corrections.sql`, `src/lib/currency.ts` updates, and new verification tests. Historical migrations were preserved untouched, and Phase 4.5 remained on hold.

> **Factual Corrections Applied (Remediation G):**
> - **Date & Migration Sequence:** Commit `165d5b9` was created on `2026-11-23` with migration filename `20261127_phase_4_4_1_2_security_corrections.sql`.
> - **Cancellation Idempotency Implementation:** `20261127` used `BEGIN INSERT INTO private.cancellation_idempotency ... EXCEPTION WHEN unique_violation THEN SELECT * INTO v_existing_idem ... END`, **not** `INSERT ... ON CONFLICT (key) DO NOTHING`.
> - **JWT Claim Extraction:** `20261127` called `auth.role()` with a fallback to `current_setting('request.jwt.claim.role', true)`, **not** `current_setting('request.jwt.claims', true)::json->>'role'`.
> - **`inventory_items` Force RLS:** `public.inventory_items` has `relrowsecurity = true` and `relforcerowsecurity = false` (not forced).
> - **Function `search_path`:** Functions in `20261127` pin `SET search_path = ''`, **not** `SET search_path = public, pg_temp;`.
> - **Test Count:** At checkpoint `165d5b9`, `npm run test:inventory` executed **232** tests (not 201).

---

## 2. File & Migration Inventory at Checkpoint `165d5b9`

| File Path | Action | Accurate Scope at `165d5b9` |
| :--- | :--- | :--- |
| `src/lib/currency.ts` | Modified | Added integer paise wrappers (`toPaise`, `fromPaise`, `addMoney`, `subtractMoney`, `multiplyMoney`, `calculateLineTotalPaise`, `calculateLineTotalRupees`). *Defect found in audit:* used binary64 `rupees * 100` before rounding (`1.005 -> 100` paise instead of `101`) and was not wired into `pricing-engine.ts` / `sales-service.ts`. Remediated in Phase 4.4.1.3. |
| `supabase/migrations/20261127_phase_4_4_1_2_security_corrections.sql` | Created | Redesigned `private.cancellation_idempotency`, updated `cancel_sale_atomic()` with pre-mutation reservation, updated `post_sale_atomic()` identity checks (`auth.role()`, `auth.uid()`, `SESSION_USER`), dropped `stock_movements_insert_policy`, and hardened `sales`/`sale_items`/`stock_movements`/`offline_authorization_tickets` table grants. *Remaining gaps remediated in `20261128`.* |
| `tests/inventory/inr-arithmetic-regression.test.mjs` | Created | 1 top-level test / 10 subtests (missed `1.005`, `-1.005`, `1.015`, `1.025`, `1.035`). Expanded in Phase 4.4.1.3. |
| `tests/inventory/service-role-identity-verification.test.mjs` | Created | 1 top-level test / 11 subtests running in PGlite as `postgres` superuser with simulated `request.jwt.claim.*` GUCs. Expanded with real `SET LOCAL ROLE` tests in Phase 4.4.1.3. |
| `tests/inventory/cancellation-concurrency.test.mjs` | Created | 1 top-level test / 7 subtests (Multi-Session Environment Declaration + Scenarios 1–6) running sequentially in single-threaded PGlite WASM. |
| `tests/inventory/phase4.4.1-security-corrections.test.mjs` | Modified | Added `20261127` to `MIGRATIONS` and updated `calculateLineTotalPaise` assertions. |
| `supabase/audit_rls_and_grants.sql` | Created | Catalog inspection script (contained `defaclnsp` typo and lacked pass/fail assertions; fixed in Phase 4.4.1.3). |

---

## 3. Environmental & Concurrency Verification Boundary at `165d5b9`

- Local database tests at `165d5b9` ran exclusively on `@electric-sql/pglite` v0.5.16 (`PostgreSQL 18.6` WASM, single-threaded in-process).
- Genuine multi-session PostgreSQL concurrency (`SEC-4.4.1-12` / `SEC-4.4.1.2-01`) and live Supabase catalog inspection were **`NOT VERIFIED`** at `165d5b9`.
- Phase 4.5 remained **`ON HOLD`**.
