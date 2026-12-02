# KiranaAssist — Security Audit Report (Phase 4.5)

**Date:** 2026-12-01  
**Branch:** `supabase_rls_security_audit`  
**Checkpoint:** `checkpoint/pre-phase-4.5-security-remediation` (`6067782`)  
**Target Environments:**
- Local PostgreSQL 17.12 (`kirana_test` at `127.0.0.1:5432`)
- Embedded PGlite v0.5.16 (`@electric-sql/pglite`)
- Next.js 14 / TypeScript 5 Application & Offline POS Services

---

## 1. Executive Summary

An independent, evidence-based security audit was conducted across all SQL schemas, 18 historical migrations (`20261109`–`20261128`), `SECURITY DEFINER` RPCs, offline authorization ticket flows, backend API routes, and client/offline storage layers.

While the Phase 4.4.1.3 hardening established strong foundations (`private` schema isolation, `FORCE ROW LEVEL SECURITY` on ledger/ticket/secret tables, HMAC-SHA256 offline tickets with `FOR UPDATE` replay protection, and strict `authenticated`/`service_role` context checks in `post_sale_atomic` and `cancel_sale_atomic`), the independent audit identified **9 confirmed findings** (2 High, 4 Medium, 2 Low-Medium, 1 Low) across procurement RPCs, offline cache/queue isolation, `service_role` membership status checks, and client store-switching.

---

## 2. Audit Scope & Methodology

1. **Database Catalog & RLS Audit:** Direct inspection of `supabase/schema.sql`, `supabase/migrations/*.sql`, and execution of `supabase/audit_rls_and_grants.sql` on local PostgreSQL 17.12 (`kirana_test`).
2. **Helper & `SECURITY DEFINER` Function Review:** Line-by-line review of `private.is_store_owner`, `private.is_store_member`, `private.has_store_role`, `private.member_current_email`, `private.get_or_create_signing_secret`, `private.compute_ticket_signature`, `public.issue_offline_authorization_ticket`, `public.post_sale_atomic`, `public.cancel_sale_atomic`, `public.post_grn_receipt_atomic`, `public.post_purchase_return_atomic`, and member management RPCs.
3. **Offline Ticket Lifecycle Verification:** End-to-end review of issuance, HMAC-SHA256 key generation/storage, nonce uniqueness, expiration, scope, device binding, atomic redemption, and concurrent replay protection.
4. **Application & API Review:** Inspection of `src/app/api/scan/route.ts`, `src/lib/*-service.ts`, `src/lib/storage.ts`, `src/lib/mutation-queue.ts`, `src/lib/member-permissions.ts`, and `src/context/AuthContext.tsx`.

---

## 3. Table-by-Table RLS & Privilege Matrix

Verified on PostgreSQL 17.12 (`kirana_test`) via `supabase/audit_rls_and_grants.sql`:

| Schema | Table | RLS Enabled | Force RLS | `anon` / `PUBLIC` Privs | `authenticated` Privs | `service_role` Privs | Policies (Target: `authenticated`) |
|---|---|---|---|---|---|---|---|
| `private` | `cancellation_idempotency` | Yes | Yes | None | None | ALL | None (internal RPC only) |
| `private` | `store_security_settings` | Yes | Yes | None | None | ALL | None (internal RPC only) |
| `public` | `offline_authorization_tickets` | Yes | Yes | None | None | ALL | None (RPC only) |
| `public` | `sales` | Yes | Yes | None | `SELECT` only | ALL | `SELECT` (`is_store_member`) |
| `public` | `sale_items` | Yes | Yes | None | `SELECT` only | ALL | `SELECT` (`is_store_member`) |
| `public` | `stock_movements` | Yes | Yes | None | `SELECT` only | ALL | `SELECT` (`is_store_member`) |
| `public` | `store_invitations` | Yes | No | None | `SELECT` only | ALL | `SELECT` (owner or invitee email) |
| `public` | `stores` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Owner/member CRUD + immutability triggers |
| `public` | `store_members` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Owner/self + guard triggers |
| `public` | `inventory_items` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member/role CRUD + immutability triggers |
| `public` | `suppliers` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member/role CRUD |
| `public` | `purchase_orders` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member/role CRUD |
| `public` | `purchase_order_items` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member/role CRUD |
| `public` | `goods_received_notes` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member/role CRUD |
| `public` | `grn_items` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member/role CRUD |
| `public` | `purchase_invoices` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member/role CRUD |
| `public` | `purchase_payments` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member/role CRUD |
| `public` | `purchase_returns` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member/role CRUD |
| `public` | `purchase_return_items` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member/role CRUD |
| `public` | `product_price_tiers` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member CRUD + `store_id` immutability trigger |
| `public` | `store_pricing_policies` | Yes | No | None | `SELECT, INSERT, UPDATE, DELETE` | ALL | Member/owner CRUD + `store_id` immutability trigger |

**Schema Privileges (`kirana_test`):**
- `private`: `anon = false`, `authenticated = false`, `service_role = true`, `PUBLIC = false`
- `public`: `anon = true (USAGE)`, `authenticated = true (USAGE)`, `service_role = true`, `CREATE = false` for all three.
- Views / Materialized Views / Partitions: `0` in `public` and `private`.

---

## 4. Verified Findings Register

### Confirmed Vulnerabilities & Defects

| ID | Severity | Affected Component | Evidence & Root Cause | Impact | Status |
|---|---|---|---|---|---|
| **SEC-01** | **High** | `post_grn_receipt_atomic` & `post_purchase_return_atomic` (`20261119_procurement_grn_unit_aware.sql`) | Both functions were `SECURITY INVOKER` and inserted into `public.stock_movements`, but `20261125`/`20261127` revoked `INSERT` on `stock_movements` from `authenticated`. Additionally, `post_purchase_return_atomic` inserted `reference_type = 'return'` which violated `20261124`'s `stock_movements_reference_type_check` (`'purchase_return'`). | Authenticated GRN receipts and purchase returns failed with permission/constraint errors. | **Remediated** (`20261201`) |
| **SEC-02** | **High** | `AuthContext.tsx`, `storage.ts`, `mutation-queue.ts` | `kirana_assist_*` `localStorage` caches and `kirana_assist_mutation_queue` were global and not cleared on `logout()`. Queued mutations had no `userId` binding. | On shared devices, User B could read User A's cached data or replay User A's queued offline mutations under User B's JWT. | **Remediated** |
| **SEC-03** | **Medium** | `post_sale_atomic` (`20261128_phase_4_4_1_3_security_remediation.sql:895-915`) | `v_is_service_role` branch queried `public.store_members` without `AND status = 'active'`. | An inactive (`invited`) member could be supplied as `p_created_by` via `service_role`. | **Remediated** (`20261201`) |
| **SEC-04** | **Medium** | `sales-service.ts` | `issueOfflineTicket` was unused; no `device_id` was generated/persisted; offline queued sales always sent `p_offline_ticket: null`. | Device-bound offline ticket authorization was not wired into the client POS flow. | **Remediated** |
| **SEC-05** | **Medium** | `AuthContext.tsx`, `member-permissions.ts` | `switchStore(storeId)` did not verify store membership or re-derive `user.role`; `isStoreOwner` returned `true` when `store.owner_id` was `undefined` and `user.role === 'owner'`. | Client UI could display stale owner/role state across stores or demo branches. | **Remediated** |
| **SEC-06** | **Medium** | `grn-service.ts`, `purchase-return-service.ts` | Fallback `.from(...).insert(...)` blocks after atomic RPC failure ignored `{ error }` and attempted direct `stock_movements` inserts. | Silent failure / local-vs-cloud divergence on RLS `42501` errors. | **Remediated** |
| **SEC-07** | **Low-Med** | `post_sale_atomic` (`20261128:1141-1153`) | `FOR UPDATE` lock on `public.inventory_items` ran before validating `inv_row.store_id = p_store_id`. | Brief cross-store row lock contention before transaction abort. | **Remediated** (`20261201`) |
| **SEC-08** | **Low-Med** | `src/app/api/scan/route.ts`, `sales-service.ts` | `/api/scan` fell back to `NEXT_PUBLIC_GOOGLE_CLOUD_VISION_API_KEY`, lacked payload size limits, and leaked `.env.local`/raw error messages; `SalesService` forwarded raw DB error strings. | Potential API key exposure in client bundle if `NEXT_PUBLIC_*` set; internal schema/error leakage. | **Remediated** |
| **SEC-09** | **Low** | `20261120_tiered_pricing_engine.sql`, `20261128` (`issue_offline_authorization_ticket`), `storage.ts` | `price_tiers_update_policy` lacked explicit `WITH CHECK`; pricing tables lacked `store_id` immutability triggers; `issue_offline_authorization_ticket` lacked `p_scope` allowlist; `StorageService.updateItem` fallback enqueued `id`/`created_at`. | Defense-in-depth gaps on pricing `UPDATE`s, ticket scope issuance, and offline item updates. | **Remediated** |

### Intentional Design Decisions & Non-Issues
- **`stores` and `store_members` without `FORCE ROW LEVEL SECURITY`:** Intentional to prevent infinite RLS recursion when `store_members` policies invoke `private.is_store_owner(store_id)` (owned by `postgres` with `BYPASSRLS`).
- **Server-only writes on `sales`, `sale_items`, `stock_movements`, `store_invitations`, `offline_authorization_tickets`:** Intentional; all mutations are mediated by `SECURITY DEFINER` RPCs.
- **No `service_role` key in client bundle:** Confirmed `0` occurrences in `src/`.


---

## Independent Verification Addendum (2026-12-01)

Independent review recorded in `PHASE_4_5_INDEPENDENT_VERIFICATION.md` identified **3 confirmed defects** (`VER-01`, `VER-02`, `VER-03`) and **4 potential issues** (`VER-05`–`VER-08`), and marked live PostgreSQL 17.12 (`kirana_test`) catalog/concurrency checks as **NOT VERIFIED** due to missing `TEST_DATABASE_URL` / `PGPASSWORD` in the verification environment.

**Status:** `NOT VERIFIED — ACTION REQUIRED`

---

## Post-Remediation Update (2026-12-02 — `fix/phase-4.5-independent-verification`)

- Remediated **VER-01, VER-02, VER-03, VER-05, VER-06, VER-07, VER-08** (including `kirana_returns_*`/`kirana_invoices_*`/`kirana_payments_*` cache prefix fix, `sanitizeDbError()` in GRN/Return services, and `AuthContext` fallback `setActiveStore()`).
- Verified in PGlite (`test:rls` 37/37, `test:inventory` 251/251), Node (`npm test` 138/138, `test:voice` 13/13), `tsc --noEmit` (exit 0), `npm run lint` (exit 0), and `npm run build` (exit 0, 20/20 static pages).
- **Live PostgreSQL 19.0 (`kirana_test` at `127.0.0.1:5433`):** `supabase/audit_rls_and_grants.sql` passed all **7 / 7** catalog assertions (21 tables, 58 policies, 20 `SECURITY DEFINER` functions with `search_path=""`, 17 non-trigger routines); `tests/staging/postgres-concurrency-integration.test.mjs` passed all **11 / 11** multi-PID TCP scenarios (Session PIDs `5740`, `20356`).
- Remote Supabase staging (`npm run test:rls:staging`) remains **NOT RUN** (no staging credentials; production forbidden).
- **Status:** `VERIFIED WITH REMAINING RISKS`

---

## Final Pre-Merge Audit Status (2026-12-02)

- **Catalog Audit (`supabase/audit_rls_and_grants.sql`):** Passed **7 / 7** assertions in PGlite v0.5.16 AND **7 / 7** assertions on live PostgreSQL 19.0 (`kirana_test` at `127.0.0.1:5433`).
- **Multi-Session Concurrency (`postgres-concurrency-integration.test.mjs`):** Passed **11 / 11** scenarios on live PostgreSQL 19.0 (`kirana_test` at `127.0.0.1:5433`).
- **Merge Readiness:** **YES** (ready for human-reviewed commit & merge; run `npm run test:rls:staging` during Phase 5 remote staging rollout).
- **Final Status:** **`VERIFIED WITH REMAINING RISKS`**
