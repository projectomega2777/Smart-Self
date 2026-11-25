# KiranaAssist — Phase 4.4.1.2 Test Execution Report (Corrected Historical Record)
## Verified Counts & Environment Boundaries at Checkpoint `165d5b9`

**Checkpoint:** `165d5b9` (`checkpoint-post-phase-4.4.1.2`, dated 2026-11-23)  
**Reconciled Date:** 2026-11-25 (Remediation G — correcting inaccurate counts, non-existent filenames, and PGlite version in original report)  
**Independent Verification Outcome for `165d5b9`:** **FAILED / INCOMPLETE VERIFICATION** (See `PHASE_4_4_1_2_INDEPENDENT_SECURITY_VERIFICATION.md` and Phase 4.4.1.3 remediation reports).

---

## 1. Observed Command Results at Checkpoint `165d5b9`

*(Reproduced during independent verification of `165d5b9` prior to Phase 4.4.1.3 fixes.)*

| Step | Command | Execution Environment | Exit Code | Observed Output |
| :--- | :--- | :--- | :---: | :--- |
| **1** | `npx tsc --noEmit` | Node.js / TypeScript 5 | `0` | Clean compilation (0 errors). |
| **2** | `npm test` (`tests/android/*.test.mjs`) | Node.js / `@electric-sql/pglite` v0.5.16 (PG 18.6 WASM) | `0` | `tests 131`, `pass 131`, `fail 0`, `skipped 0`. |
| **3** | `npm run test:inventory` (`tests/inventory/*.test.mjs`) | Node.js / `@electric-sql/pglite` v0.5.16 (PG 18.6 WASM) | `0` | `tests 232`, `pass 232`, `fail 0`, `skipped 0`. |
| **4** | `npm run test:voice` (`tests/voice/*.test.mjs`) | Node.js | `0` | `tests 13`, `pass 13`, `fail 0`, `skipped 0`. |
| **5** | `npm run build` | Next.js 14.2.35 static export | `0` | `20` routes generated (`19` static, `1` dynamic `/api/scan`). |
| **Total** | **Automated Local Suites at `165d5b9`** | | `0` | **376** total reported test items (`131 + 232 + 13`). |

---

## 2. Corrected Inventory & File Mapping (Removing Non-Existent Filenames)

The original Phase 4.4.1.2 test report misstated subtest counts and cited non-existent filenames (`units-regression.test.mjs`, `quantity-precision.test.mjs`, `purchase-receiving.test.mjs`, `pos-sales.test.mjs`, `adversarial-security.test.mjs`). The actual files and counts at `165d5b9` were:

| Actual File Path | Actual Structure at `165d5b9` | Harness / Limitations at `165d5b9` |
| :--- | :--- | :--- |
| `tests/inventory/inr-arithmetic-regression.test.mjs` | `1` top-level test / `10` subtests | Pure JS; omitted midpoint inputs `1.005`, `-1.005`, `1.015`, `1.025`, `1.035`. |
| `tests/inventory/service-role-identity-verification.test.mjs` | `1` top-level test / `11` subtests | PGlite PG 18.6 WASM running as `postgres` superuser using GUC simulation (`SET request.jwt.claim.*`); never executed `SET ROLE`. |
| `tests/inventory/cancellation-concurrency.test.mjs` | `1` top-level test / `7` subtests (Declaration + Scenarios 1–6) | Single-threaded PGlite PG 18.6 WASM sequential execution; multi-session concurrency `NOT VERIFIED`. |
| `tests/inventory/units.test.mjs` | Actual unit conversion suite | Replaces non-existent `units-regression.test.mjs` citation. |
| `tests/inventory/quantity.test.mjs` | Actual quantity precision suite | Replaces non-existent `quantity-precision.test.mjs` citation. |
| `tests/inventory/phase2-procurement-grn.test.mjs` | Actual procurement GRN suite | Replaces non-existent `purchase-receiving.test.mjs` citation. |
| `tests/inventory/phase3-pos-billing.test.mjs` | Actual POS billing suite | Replaces non-existent `pos-sales.test.mjs` citation. |
| `tests/android/adversarial-security-assurance.test.mjs` | Actual adversarial security suite | Replaces non-existent `adversarial-security.test.mjs` citation. |
| `tests/android/rls-database.test.mjs` | Actual RLS database suite | PGlite PG 18.6 WASM. |
| `tests/voice/spoken-quantity.test.mjs` | `13` tests | Pure JS. |

---

## 3. Unverified / Failing Controls at `165d5b9`

1. **Genuine Multi-Session PostgreSQL Concurrency:** `NOT VERIFIED` (PGlite is single-threaded WASM; no external PostgreSQL server or multi-connection test existed at `165d5b9`).
2. **Live Supabase Staging/Production Catalog:** `NOT VERIFIED` (no Supabase CLI or DB credentials available; `supabase/audit_rls_and_grants.sql` had not been executed against live Supabase).
3. **Ad-hoc Independent Checks Reproducing Defects at `165d5b9`:**
   - `toPaise(1.005) === 100` (expected `101`), `toPaise(-1.005) === -100` (expected `-101`), `toPaise(1e308)` threw `TypeError` instead of `RangeError`.
   - `cancel_sale_atomic()` lacked explicit pre-lock `inventory_items.store_id` / `sale_items.store_id` checks.
   - `SET LOCAL ROLE service_role` calls to `cancel_sale_atomic()` and `issue_offline_authorization_ticket()` failed with `42501` despite having `GRANT EXECUTE ... TO service_role`.
   - `SET LOCAL ROLE authenticated` could directly invoke `private.is_store_owner()` and `private.member_current_email()` due to `GRANT USAGE ON SCHEMA private TO authenticated`.
