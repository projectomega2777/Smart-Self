# KiranaAssist — Security Test Report (Phase 4.5)

**Latest Verification Date:** 2026-12-02  
**Branch:** `fix/phase-4.5-independent-verification`  
**Latest Live PostgreSQL Target:** PostgreSQL 19.0 (`kirana_test` at `127.0.0.1:5433`)

---

## 1. Historical Initial Run Summary (2026-12-01 — Branch `supabase_rls_security_audit`, PostgreSQL 17.12)

> **Historical Note:** The table below records the initial 2026-12-01 pre-remediation/pre-worktree-fix run (which included a `PostgreSQL 17.12` local run on `supabase_rls_security_audit` and a `134/135` `npm test` failure before `tests/android/security-rls.test.mjs` was updated). See **Section 5** for the latest **2026-12-02** post-remediation results.

| Suite / Command | Environment | Result | Pass / Total | Notes |
|---|---|---|---|---|
| `npx tsc --noEmit` | TypeScript 5 | **PASS** (exit 0) | — | Zero type errors |
| `npm run lint` | ESLint / Next.js | **PASS** (exit 0) | — | Zero errors (5 pre-existing hook/img warnings) |
| `npm run build` | Next.js 14 Static Export | **PASS** (exit 0) | — | 20 static routes built cleanly |
| `npm run test:voice` | Node unit tests | **PASS** (exit 0) | 13 / 13 | All voice/quantity parsing tests pass |
| `npm run test:inventory` | PGlite v0.5.16 + unit | **PASS** (exit 0) | 250 / 250 | Includes new `phase4.5-security-remediation.test.mjs` (5/5) & `phase4.4.1.3` (10/10) |
| `npm run test:rls` | PGlite + unit | **PASS** (exit 0) | 36 / 36 | RLS, role matrix, private helper isolation |
| `npm test` | PGlite + Android/PWA/unit | **PARTIAL** (exit 1) | 134 / 135 | 1 fail: `tests/android/security-rls.test.mjs:6` (`ENOENT: .env.local` absent in git worktree); includes new `offline-cache-isolation.test.mjs` (4/4) |
| `npm run test:pg:concurrency` | PostgreSQL 17.12 (`kirana_test`) | **PASS** (exit 0) | 11 / 11 | All 11 multi-session TCP concurrency scenarios pass, including Scenario 11 (Concurrent Offline Ticket Redemption) |
| `psql ... -f supabase/audit_rls_and_grants.sql` | PostgreSQL 17.12 (`kirana_test`) | **PASS** (exit 0) | 7 / 7 assertions | All `DO $$` catalog assertions pass |
| `npm run test:rls:staging` | Supabase Staging | **NOT RUN** | — | No `STAGING_SUPABASE_URL`, `STAGING_SUPABASE_ANON_KEY`, or staging test-user credentials configured; production forbidden |

---

## 2. Newly Added Regression & Concurrency Coverage

### `tests/inventory/phase4.5-security-remediation.test.mjs` (5 / 5 PASS)
- **SEC-01 (`post_grn_receipt_atomic`):** Authenticated manager succeeds; outsider rejected with `Security Violation` (`42501`).
- **SEC-01 (`post_purchase_return_atomic`):** Authenticated manager succeeds (with `reference_type = 'purchase_return'`); cashier and outsider denied (`42501`).
- **SEC-03 & SEC-07 (`post_sale_atomic`):** `service_role` rejects non-active (`invited`) member `p_created_by`; cross-store `inventory_item_id` rejected before locking.
- **SEC-09 & Stage 6 Offline Ticket Matrix:** Issuance bounds (`device_id` empty / >255 chars, `validity_hours` 0 / 169, unsupported `p_scope`), post-expiration (`valid_until` passed), cross-store ticket redemption, missing/unknown `ticket_nonce`, invalid DB `scope`, and DB-tampered `signature`.
- **SEC-09 Pricing Immutability:** `UPDATE public.product_price_tiers SET store_id = ...` rejected by `guard_pricing_store_id_immutable()`.

### `tests/android/offline-cache-isolation.test.mjs` (4 / 4 PASS)
- `StorageService.clearSessionCaches()` clears tenant/user caches while preserving `kirana_assist_device_id`.
- `MutationQueue` binds `userId` and `storeId` to queued mutations and `clearQueue()` empties persisted mutations.
- `isStoreOwner()` fails closed when `store.owner_id` is missing.
- `SalesService.getCachedOfflineTicket()` enforces `store_id`, `device_id`, and expiry eviction.

### `tests/staging/postgres-concurrency-integration.test.mjs` (11 / 11 PASS on PostgreSQL 17.12)
- Fixed Scenario 3 SQL alias (`AS res`) and made Scenarios 1–11 repeatable with `crypto.randomUUID()`.
- Added **Scenario 11: Concurrent Offline Ticket Redemption**, proving two independent PostgreSQL 17.12 backend sessions (`pg_backend_pid()`) racing on the same `p_offline_ticket` serialize via `FOR UPDATE`, committing exactly 1 sale and rejecting the second with `23514`.

---

## 3. Failed / Not Run Tests

1. **`tests/android/security-rls.test.mjs:6` (`ENOENT: .env.local`):** Failed because `.env.local` is gitignored and intentionally absent from this worktree.
2. **`npm run test:rls:staging` (`NOT RUN`):** Blocked due to absence of dedicated Supabase staging URL and staging test-user credentials (`STAGING_SUPABASE_URL` / `STAGING_SUPABASE_ANON_KEY`).


---

## Independent Verification Test Run (2026-12-01)

| Suite / Command | Exit Code | Independent Result | Notes |
|---|---|---|---|
| `npx tsc --noEmit` | 0 | **PASS** | Zero type errors |
| `npm run lint` | 0 | **PASS** | Zero errors (5 pre-existing warnings) |
| `npm run test:voice` | 0 | **PASS** | 13 / 13 passed |
| `npm run test:rls` | 0 | **PASS** | 37 / 37 passed |
| `npm run test:inventory` | 0 | **PASS** | 250 / 250 passed |
| `npm test` | 1 | **FAIL (134/135)** | `tests/android/security-rls.test.mjs:6` (`ENOENT: .env.local` absent in worktree) |
| `npm run build` | 0 | **PASS** | 20 routes built cleanly |
| `tests/staging/postgres-concurrency-integration.test.mjs` | — | **NOT RUN** | `TEST_DATABASE_URL` / `PGPASSWORD` unset (`psql -w` failed with `fe_sendauth: no password supplied`) |
| `supabase/audit_rls_and_grants.sql` (`kirana_test`) | — | **NOT RUN** | Same as above |
| `npm run test:rls:staging` | — | **NOT RUN** | No staging credentials; production forbidden |

**Final Independent Status:** `NOT VERIFIED — ACTION REQUIRED` (see `PHASE_4_5_INDEPENDENT_VERIFICATION.md`).

---

## 5. Latest Post-Remediation Verification Run (2026-12-02 — `fix/phase-4.5-independent-verification`)

| Suite / Command | Exit Code | Result | Notes |
|---|---|---|---|
| `npx tsc --noEmit` | 0 | **PASS** | Zero type errors |
| `npm run lint` | 0 | **PASS** | Zero errors (5 pre-existing warnings) |
| `npm run test:voice` | 0 | **PASS** | 13 / 13 passed |
| `npm run test:rls` | 0 | **PASS** | 37 / 37 passed |
| `npm run test:inventory` | 0 | **PASS** | 251 / 251 passed (includes `phase4.5-security-remediation.test.mjs` 6/6) |
| `node --experimental-strip-types --test tests/android/offline-cache-isolation.test.mjs` | 0 | **PASS** | 7 / 7 passed |
| `npm test` | 0 | **PASS** | 138 / 138 passed (`tests/android/security-rls.test.mjs` `.env.local` optional fix verified) |
| `npm run build` | 0 | **PASS** | 20 routes built cleanly |
| `tests/staging/postgres-concurrency-integration.test.mjs` | 0 | **PASS** | 11 / 11 passed on live PostgreSQL 19.0 (`kirana_test` at `127.0.0.1:5433`, PIDs `5740`, `20356`) |
| `supabase/audit_rls_and_grants.sql` (`kirana_test`) | 0 | **PASS** | 7 / 7 `ASSERTION PASS` notices on live PostgreSQL 19.0 (`kirana_test` at `127.0.0.1:5433`) |
| `npm run test:rls:staging` | — | **NOT RUN** | No staging credentials; production forbidden |

### Outstanding / Not-Executed Items (2026-12-02)
1. **VER-06 Live GRN & Purchase Return Multi-PID Concurrency:** `post_grn_receipt_atomic` and `post_purchase_return_atomic` idempotency and deterministic `ORDER BY id ASC` locking are verified in PGlite (`phase4.5-security-remediation.test.mjs`), not as dedicated multi-PID TCP scenarios in `postgres-concurrency-integration.test.mjs`.
2. **`AuthContext` React Hook Mount Tests:** `applySession()`, `switchStore()`, and `logout()` session/store isolation are verified by code inspection and `MutationQueue` / `StorageService` unit tests (no DOM/React hook mount test).
3. **Remote Supabase Staging RLS Verification (`npm run test:rls:staging`):** Not run due to absence of staging credentials.

**Final Status:** `VERIFIED WITH REMAINING RISKS`
