# KiranaAssist — RLS Security Remediation Report

**Date:** 2026-11-11
**Scope:** Supabase schema, RLS policies, store ownership, staff membership, inventory CRUD, offline mutation queue, client synchronization
**Status:** Local remediation, pre-deployment refinement and embedded-PostgreSQL verification complete. **Not applied to staging or production. No live Supabase RLS verification performed.**

---

## 1. Executive summary

The repository originally shipped four permissive RLS policies that granted every holder of the public anon key unrestricted read/write access to `stores` and `inventory_items`. A later uncommitted draft attempted to harden the schema, but it introduced a **confirmed infinite-recursion defect** in the `store_members` policy, only removed four named policies, left `SECURITY DEFINER` and `NULL`-comparison gaps, and was never exercised against a real database.

This remediation:

- Removes **every** policy on `stores`, `store_members` and `inventory_items`, including unknown/legacy policies.
- Introduces a deny-by-default, owner/member-scoped authorization model using `SECURITY DEFINER` helper functions with a pinned empty `search_path`.
- Makes `inventory_items.store_id` immutable through a trigger that also blocks `NULL` reassignment.
- Revokes broad table privileges (including `TRUNCATE`, which RLS cannot protect) from `anon` and `authenticated`, then grants only DML to `authenticated`.
- Adds a versioned, re-runnable migration and real PostgreSQL tests.
- Adds fail-fast handling for authorization errors in the offline mutation queue while preserving local data.

The pre-deployment refinement adds three controls:

- **Removes the PostgREST RPC surface.** The three `SECURITY DEFINER` helpers now live in `private`, a schema that is not exposed by Supabase PostgREST. `authenticated` keeps `EXECUTE` (required for policy evaluation) but has no `USAGE` on the schema, so direct SQL/RPC calls fail. The former `public.*` helpers are dropped.
- **Repairs an already-populated `store_members` table.** The migration reconciles missing columns, defaults, `NOT NULL` constraints, primary key, foreign keys, unique membership constraint, role check and indexes. Unresolvable data aborts the transaction with an explicit message instead of being silently skipped.
- **Documents and verifies the destructive owner-deletion cascade.** Deleting an `auth.users` row cascades to owned stores, their memberships and their inventory. The behaviour is intentional but must be treated as permanent data deletion.

**Critical deployment caveat:** the client application currently uses demo/local authentication and calls Supabase with the anon key but **without a Supabase Auth session**. Once strict RLS is applied, cloud sync will be denied until Supabase Auth is wired to `auth.uid()`. Local/offline mode continues to work. This is a deliberate fail-closed result, not a regression that should be “fixed” by relaxing RLS.

---

## 2. What was inspected

| Area | Files / evidence |
| --- | --- |
| Database schema | `supabase/schema.sql` |
| Existing migrations | `supabase/migrations/20261109_production_hardened_rls.sql` |
| Supabase client | `src/lib/supabase.ts` |
| Authentication | `src/context/AuthContext.tsx`, `src/app/auth/page.tsx`, `src/lib/storage.ts` |
| Inventory CRUD | `src/context/InventoryContext.tsx`, `src/lib/storage.ts` |
| Store selection / multi-store | `src/context/AuthContext.tsx`, `src/lib/sample-data.ts`, `src/lib/storage.ts` |
| Offline queue / sync | `src/lib/mutation-queue.ts`, `src/lib/sync-engine.ts`, `src/lib/capacitor-bridge.ts` |
| API routes | `src/app/api/items/route.ts`, `src/app/api/store/route.ts` |
| Existing security tests | `tests/android/security-rls.test.mjs`, `tests/android/android-suite.test.mjs` |
| Prior audit docs | `docs/release/FINAL_INDEPENDENT_SECURITY_AUDIT.md`, `docs/release/SECURITY_REVIEW.md` |
| Secrets | `.env.example`, `.env.local` metadata, client source, build configuration |

The repository contains exactly three application tables: `stores`, `store_members`, and `inventory_items`. No other table is exposed or referenced by the client.

---

## 3. Security weaknesses discovered

### F-1 — Critical: unrestricted public access to tenant data

The Git baseline schema contained:

```sql
CREATE POLICY "Allow public read access to stores"       ON public.stores          FOR SELECT USING (true);
CREATE POLICY "Allow public all access to stores"        ON public.stores          FOR ALL    USING (true);
CREATE POLICY "Allow public read access to inventory_items" ON public.inventory_items FOR SELECT USING (true);
CREATE POLICY "Allow public write access to inventory_items" ON public.inventory_items FOR ALL USING (true);
```

Any client with the public anon key could read, insert, update or delete every store and every inventory row. RLS was enabled but effectively bypassed.

### F-2 — High: the draft “hardened” migration causes infinite policy recursion

`20261109_production_hardened_rls.sql` defines `store_members_select_policy` with a subquery against `public.store_members` inside the policy for `public.store_members` itself. PostgreSQL applies the same policy to that subquery, producing:

```text
ERROR: infinite recursion detected in policy for relation "store_members"
```

This was **reproduced against an embedded PostgreSQL instance** by applying the historical draft as-is and querying `store_members` as an authenticated member. The `stores_select_policy` also reads `store_members`, so the recursion is reachable transitively.

### F-3 — High: only known policy names were dropped

The draft migration used four explicit `DROP POLICY IF EXISTS` statements plus drops for its own policy names. PostgreSQL combines permissive policies with `OR`, so any additional policy added through the SQL editor (for example another `USING (true)`) would survive and re-open the table.

### F-4 — Medium: `SECURITY DEFINER` trigger without a fixed `search_path`

The draft trigger function was declared `SECURITY DEFINER` and did not pin `search_path`. The function does not need elevated privileges. This remediation makes it `SECURITY INVOKER` and sets `search_path = ''`.

### F-5 — Medium: `NULL` store reassignment bypassed the draft trigger

The draft used `IF NEW.store_id <> OLD.store_id`. If `NEW.store_id` is `NULL`, the comparison evaluates to `NULL`, so the exception is not raised. RLS happened to block the tested path, but the trigger did not enforce the invariant it claimed to enforce. The new trigger uses `IS DISTINCT FROM`, which catches both non-`NULL` and `NULL` changes.

### F-6 — Medium: `TRUNCATE` is not protected by RLS

Supabase commonly grants broad table privileges to `anon` and `authenticated`. RLS does not apply to `TRUNCATE`, so a role with that privilege could erase a table without any policy being evaluated. The migration revokes all table privileges from `PUBLIC`, `anon`, and `authenticated`, then grants only `SELECT, INSERT, UPDATE, DELETE` to `authenticated`. `service_role` retains full access.

### F-7 — High (production blocker): the client has no Supabase Auth session

`src/context/AuthContext.tsx` and `src/app/auth/page.tsx` implement local/demo login only. The OTP is a hard-coded demo value, and no `supabase.auth.signIn*`, `getSession`, or JWT is used anywhere in `src/`. `src/lib/supabase.ts` creates the client with the anon key only.

Consequences:

- Before remediation, cloud calls worked only because public policies allowed anonymous access.
- After remediation, anonymous and session-less cloud reads are denied; reads fall back to local cache.
- Cloud mutations are denied and retained in the local mutation queue; they are now marked `FAILED` immediately for permanent authorization errors instead of retrying five times.
- **Cloud synchronization cannot function until Supabase Auth is integrated.** This is reported as a limitation, not worked around by weakening RLS.

### F-8 — Medium: legacy/null ownership

The seed store and any pre-existing rows can have `owner_id IS NULL`. Under strict ownership policies they become invisible to all non-service roles. The migration deliberately does **not** guess an owner. A controlled backfill is documented in `NEXT_STEPS.md`.

### F-9 — Low/Medium: no column-level or finer-grained role permissions

The existing `store_members.role` vocabulary (`owner`, `manager`, `cashier`, `staff`) is respected. Owners and managers may delete inventory; all members may read and write inventory. There is no column-level restriction preventing a cashier from changing prices, and staff can read store contact/UPI fields. This matches the current application’s single-store-operator behavior but is a limitation for stricter least-privilege requirements.

### F-10 — Medium: the previous “RLS tests” were simulations

`tests/android/security-rls.test.mjs` evaluated a JavaScript model of ownership; it never executed SQL, roles, policies, or triggers. It could not have caught F-2, F-4, F-5, or F-6.

### F-11 — Medium: authorization helpers were exposed as public PostgREST RPCs

The first remediation created these functions in `public`:

```sql
public.is_store_owner(target_store_id UUID)
public.is_store_member(target_store_id UUID)
public.has_store_role(target_store_id UUID, allowed_roles TEXT[])
```

Supabase PostgREST exposes every function in an exposed schema as an RPC endpoint, and `public` is exposed by default. Because `EXECUTE` was granted to `authenticated`, an authenticated client could call:

```text
POST /rest/v1/rpc/is_store_owner
POST /rest/v1/rpc/is_store_member
POST /rest/v1/rpc/has_store_role
```

The helpers only answer questions about the calling user and return booleans, so this was not a direct cross-tenant data leak. It was still an unnecessary authorization-probing surface and violated least privilege: the functions exist only to support RLS policy evaluation, not as a client API.

**Refinement:** the helpers were moved to `private`, the public functions were dropped, `PUBLIC`/`anon`/`authenticated` lost schema `USAGE`, and only `EXECUTE` for `authenticated` was retained. PostgREST does not expose `private` under the default configuration. Tests now assert the absence of the public functions and the denial of direct calls; the staging harness additionally probes the real RPC routes.

### F-12 — Medium: `CREATE TABLE IF NOT EXISTS` did not repair a populated `store_members` table

The original migration combined `CREATE TABLE IF NOT EXISTS` with the assumption that an existing `store_members` table already matched the definition. PostgreSQL treats the statement as a no-op when the relation exists, so a legacy table missing any of the following would remain broken:

- `created_at`
- defaults for `id` / `created_at`
- `NOT NULL` constraints
- primary key on `id`
- foreign keys with `ON DELETE CASCADE`
- `UNIQUE (store_id, user_id)`
- the four-role check constraint
- helper indexes

The refined migration now reconciles each of these. It also fails the whole transaction with a specific message when rows contain `NULL store_id`/`user_id`/`role`, duplicate ids, duplicate memberships, invalid roles or orphaned references. It never invents a tenant, user or role.

### F-13 — High consequence (documented behaviour): deleting an owner permanently deletes the store and inventory

The foreign-key chain is:

```text
auth.users(id)
  └─ stores.owner_id            ON DELETE CASCADE
       ├─ store_members.store_id ON DELETE CASCADE
       └─ inventory_items.store_id ON DELETE CASCADE

auth.users(id)
  └─ store_members.user_id      ON DELETE CASCADE
```

Deleting an owner's `auth.users` row therefore permanently deletes:

- every store they own;
- every membership row for those stores, including other staff memberships;
- every inventory item in those stores;
- every membership row where the deleted user was a member of someone else's store.

This matches a destructive “delete my account and data” requirement, but it is irreversible and has no soft-delete or retention window. It is **not changed** by this migration. The migration now verifies that the `owner_id` foreign key really is `ON DELETE CASCADE`; if an existing deployment has different delete semantics, it aborts and asks for a manual decision rather than silently changing account-deletion behaviour. See `RLS_FINAL_REVIEW.md` for the operational consequences and the required export/backup step.

---

## 4. Root causes

1. **Development convenience shipped as schema:** `USING (true)` policies were used to make the demo work without authentication.
2. **No tenant ownership model in the original schema:** `owner_id` and `store_members` were added later, after data already existed.
3. **Client-side isolation was mistaken for security:** `InventoryContext` filters by `store_id` locally, but the database accepted any store ID from any caller.
4. **No database-level test harness:** policies were reviewed by string matching rather than executed.
5. **Authentication was never connected to the cloud client:** demo local login and Supabase access evolved independently.

---

## 5. Final authorization architecture

### 5.1 Policy matrix

| Table | SELECT | INSERT | UPDATE | DELETE |
| --- | --- | --- | --- | --- |
| `stores` | `owner_id = auth.uid()` **or** caller is a member of the store | `owner_id = auth.uid()` | Owner only; `WITH CHECK` keeps `owner_id = auth.uid()` | Owner only |
| `store_members` | Store owner **or** any member of that store | Store owner only | Store owner only | Store owner **or** the member removing their own row |
| `inventory_items` | Store owner **or** member of the item’s store | Store owner **or** member of the target store | Store owner **or** member of the item’s store, checked on both old and new row | Store owner **or** member with role `owner`/`manager` |

All policies are declared `TO authenticated`. `anon` has no policy and no table privileges.

### 5.2 Recursion-safe helpers

Three `STABLE SECURITY DEFINER` functions answer authorization questions:

- `private.is_store_owner(target_store_id UUID)`
- `private.is_store_member(target_store_id UUID)`
- `private.has_store_role(target_store_id UUID, allowed_roles TEXT[])`

They read `stores`/`store_members` as the migration/table owner (RLS bypass applies because `FORCE ROW LEVEL SECURITY` is intentionally off), with `SET search_path = ''` and fully schema-qualified identifiers. This avoids PostgreSQL’s self-referential-policy recursion and search-path hijacking.

Privilege model:

```sql
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
-- No GRANT USAGE: RLS policy expressions do not need schema USAGE.

REVOKE ALL ON FUNCTION private.is_store_owner(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.is_store_member(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.has_store_role(UUID, TEXT[]) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION private.is_store_owner(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_store_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.has_store_role(UUID, TEXT[]) TO authenticated;
```

- `EXECUTE` is required because the policies are evaluated as `authenticated`.
- Schema `USAGE` is deliberately **not** granted: embedded-PostgreSQL testing confirmed policy expressions can invoke the helpers with `EXECUTE` alone, while a direct call as `authenticated` fails with `permission denied for schema private`.
- `anon` has neither privilege.
- `service_role` bypasses RLS, so it does not need helper execution. If future server-side code calls the helpers directly (not through RLS), grant it explicitly after review.
- `public.is_store_owner`, `public.is_store_member` and `public.has_store_role` are dropped. No CASCADE is used, so an unexpected dependency aborts the migration instead of silently breaking it.

**Supabase API configuration:** `private` must not be added to the project's exposed schema list (`db.schemas` / Dashboard API settings). The Supabase defaults are `public` and `graphql_public`. Even if an operator mistakenly exposed `private`, `authenticated` has no schema `USAGE`, so PostgREST access would still fail.

### 5.3 Tenant and ownership immutability

- `inventory_items.store_id` is immutable for every role. The `BEFORE UPDATE` trigger raises SQLSTATE `42501` on any `IS DISTINCT FROM` change, including `NULL`.
- `stores.owner_id` cannot be changed by an authenticated owner because the `UPDATE` policy’s `WITH CHECK` requires the new `owner_id` to equal `auth.uid()`. Unauthorized users cannot reach the row at all. Service-role administration can still perform controlled transfers.
- `store_members.store_id` is protected by the owner-only `INSERT`/`UPDATE` checks; a non-owner cannot create or move a membership.

### 5.4 Privilege hardening

```sql
REVOKE ALL ON TABLE public.stores, public.store_members, public.inventory_items
    FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE public.stores, public.store_members, public.inventory_items
    TO authenticated;

GRANT ALL
    ON TABLE public.stores, public.store_members, public.inventory_items
    TO service_role;

-- Helpers stay in a non-exposed schema.
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.is_store_owner(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_store_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.has_store_role(UUID, TEXT[]) TO authenticated;
```

This removes `TRUNCATE`, `REFERENCES`, `TRIGGER` and other non-DML privileges from client roles, and removes the helper RPC surface.

### 5.5 Idempotency

The migration drops every policy on the three tables from `pg_catalog.pg_policies` inside a `DO` block, then recreates the twelve secure policies. Functions use `CREATE OR REPLACE`, triggers are dropped/recreated, grants are reset, and every schema/constraint change is guarded by a catalog check. It was executed twice in the embedded database tests, both against a fresh schema and against a populated legacy `store_members` table.

The migration is intentionally **revised in place** rather than accompanied by a second migration because `20261111_secure_rls_remediation.sql` is unreleased and has never been applied to staging or production. `RLS_MIGRATION.sql` is a byte-identical review copy.

### 5.6 Existing-database reconciliation

`CREATE TABLE IF NOT EXISTS` is only a create-if-absent guard; it does not repair an existing relation. The migration therefore reconciles `public.store_members` explicitly:

| Element | Reconciliation |
| --- | --- |
| Columns | `ADD COLUMN IF NOT EXISTS` for `id`, `store_id`, `user_id`, `role`, `created_at` |
| Types | Aborts if an existing column has an incompatible type |
| Defaults | `id → gen_random_uuid()`, `created_at → timezone('utc', now())` |
| Surrogate backfill | `id` and `created_at` only; these carry no authorization meaning |
| `NOT NULL` | Applied to all five columns after the data pre-checks |
| Primary key | Adds `store_members_pkey (id)` if absent; aborts if a different primary key exists |
| Unique membership | Adds `store_members_store_id_user_id_key (store_id, user_id)` if no equivalent unique constraint exists |
| Foreign keys | Adds `store_id → public.stores(id)` and `user_id → auth.users(id)`, both `ON DELETE CASCADE`, using `NOT VALID` + `VALIDATE CONSTRAINT` |
| Role check | Rebuilt as `CHECK (role IN ('owner','manager','cashier','staff'))` |
| Indexes | `idx_store_members_store_id`, `idx_store_members_user_id`, `idx_store_members_user_store` |
| Owner FK | Adds/validates `stores.owner_id → auth.users(id) ON DELETE CASCADE`; aborts on different delete semantics |

The migration aborts with a specific error for `NULL store_id`, `NULL user_id`, `NULL role`, an invalid role, duplicate `id`, duplicate `(store_id, user_id)`, an orphaned store/user reference, or a conflicting primary key. It never guesses tenant or role data.

### 5.7 Account-deletion cascade

Deleting a row from `auth.users` is a hard, cascading delete:

```text
auth.users
  → stores.owner_id (CASCADE)
      → store_members.store_id (CASCADE)
      → inventory_items.store_id (CASCADE)
  → store_members.user_id (CASCADE)
```

Consequences:

- The owner's stores are deleted permanently.
- All inventory for those stores is deleted permanently.
- All membership rows for those stores are deleted, including memberships belonging to other staff.
- Membership rows where the deleted user belonged to someone else's store are also deleted.
- Other users' accounts, stores and inventory are unaffected.

This is the intended implementation of a destructive account-deletion requirement. It is documented rather than changed. Before using it on real data, export or back up the store and inventory, and confirm the legal/product requirement for retention. There is no soft delete, grace period or restore path. A future product change to “deactivate and retain” would require changing the foreign keys to `RESTRICT`/`SET NULL` plus an application-level purge process; that must not be done as an incidental migration change.

---

## 6. Policies removed and created

### Removed

- `Allow public read access to stores`
- `Allow public all access to stores`
- `Allow public read access to inventory_items`
- `Allow public write access to inventory_items`
- **Every other policy** on `stores`, `store_members`, and `inventory_items`, including all draft policies from `20261109_production_hardened_rls.sql`.

### Created

**stores**
- `stores_select_policy`
- `stores_insert_policy`
- `stores_update_policy`
- `stores_delete_policy`

**store_members**
- `store_members_select_policy`
- `store_members_insert_policy`
- `store_members_update_policy`
- `store_members_delete_policy`

**inventory_items**
- `inventory_items_select_policy`
- `inventory_items_insert_policy`
- `inventory_items_update_policy`
- `inventory_items_delete_policy`

---

## 7. Application functionality impact

| Area | Impact |
| --- | --- |
| Local/offline mode | Unaffected. LocalStorage remains the offline source of truth. |
| Authentication UI | Unchanged. Still demo/local, and therefore not a Supabase Auth session. |
| Store selection / multi-store | Local selection works; the server now independently enforces each store. |
| Inventory create/edit/delete (local) | Unaffected. Local write occurs before any network attempt. |
| Inventory cloud CRUD | **Denied until Supabase Auth is wired.** This is the intended fail-closed behavior. |
| Offline mutation queue | Local data preserved. Permanent 401/403/42501 errors now mark the mutation `FAILED` immediately instead of retrying. |
| Background sync | Continues for transient/network errors; stops retrying authorization failures. |
| Financial calculations | Pure client-side calculations; unaffected. |
| Store ownership changes | No application UI performs this; RLS blocks unauthorized changes. |

### Required follow-up for cloud sync

Before cloud sync is expected to work in any environment with this migration:

1. Integrate Supabase Auth (email/password, OTP, or OAuth) and establish a real session.
2. Ensure every store row has `owner_id = auth.uid()` for its owner.
3. Ensure staff have `store_members` rows with the correct role.
4. Verify the client uses the authenticated client instance for all Supabase calls. It already does, provided a session exists in the same client.

This follow-up is intentionally outside the RLS-remediation scope.

---

## 8. Remaining security limitations

1. **No live staging or production verification.** Only an embedded PostgreSQL engine was used locally. The PostgREST RPC assertions in `tests/staging/rls-staging.mjs` are written but have not been executed.
2. **No Supabase Auth integration.** The current client cannot satisfy `auth.uid()` policies.
3. **Legacy rows with `owner_id IS NULL` remain inaccessible** until an administrator performs a reviewed backfill.
4. **`private` schema exposure is a project-level setting.** SQL can revoke schema `USAGE`, but it cannot prove that an operator has not added `private` to the Supabase API exposed schema list. Staging review must confirm the Dashboard/API setting and run the RPC checks.
5. **Account deletion is destructive and irreversible.** Deleting an owner's `auth.users` row deletes the store, its inventory and its memberships. There is no soft delete or retention window. An export/backup is required before account deletion.
6. **No column-level security.** Staff can read store contact/UPI data and can change inventory prices.
7. **No audit logging or anomaly alerting** for denied or unusual access.
8. **No protection against a compromised authenticated device.** LocalStorage is not encrypted; RLS protects the server, not a rooted device.
9. **`public` schema CREATE privileges were not changed.** A broader Supabase hardening review should consider revoking `CREATE ON SCHEMA public` from client roles.
10. **The old draft migration remains in the repository.** Filename ordering applies it before the new migration, which then replaces its policies. Do not apply `20261109_production_hardened_rls.sql` manually after the new migration.
11. **Helper functions rely on table-owner RLS bypass.** Do not enable `FORCE ROW LEVEL SECURITY` without re-owning the helpers to a `BYPASSRLS` role.
12. **`inventory_items.store_id` is still nullable at the column level.** The policy and trigger deny `NULL` for client writes, but a `NOT NULL` constraint should be added after legacy data cleanup.
13. **No rate limiting on PostgREST/RPC calls.**
14. **Service-role key isolation was verified only statically.** No service-role key exists in `.env.local`, client source, or client bundle patterns. Server-side secret handling was not otherwise audited.
15. **`service_role` no longer has helper `EXECUTE`.** This is intentional (it bypasses RLS), but any future server-side code that calls `private.is_store_*` directly must be granted `EXECUTE` explicitly after review.
16. **A pre-existing `private` schema is an environment risk.** If the staging project already uses `private`, the migration may replace same-signature functions or fail on ownership. Inspect the schema before applying.

---

## 9. Files created / modified

### Created

- `supabase/migrations/20261111_secure_rls_remediation.sql` — versioned remediation migration, revised in place with `private` helpers, schema reconciliation and owner-cascade verification.
- `RLS_MIGRATION.sql` — byte-identical review copy of the migration SQL.
- `RLS_SECURITY_REMEDIATION_REPORT.md` — this report.
- `RLS_TEST_REPORT.md` — test cases and actual results.
- `RLS_FINAL_REVIEW.md` — pre-staging security review, exact changes, risks and staging-readiness decision.
- `NEXT_STEPS.md` — staging/production runbook.
- `tests/android/rls-database.test.mjs` — 33 real-database and static RLS tests (including private-helper exposure, direct schema-access denial, removal of pre-existing public helpers, legacy `store_members` repair, invalid-legacy-data aborts, owner cascade and staff role).
- `tests/android/authorization-errors.test.mjs` — 4 queue/authorization tests.
- `tests/staging/rls-staging.mjs` — credential-gated real Supabase staging harness, extended with PostgREST RPC/schema-profile checks (not run).
- `src/lib/authorization-errors.ts` — permanent authorization-error classifier.

### Modified

- `supabase/schema.sql` — fresh-install schema now matches the secure model.
- `src/lib/mutation-queue.ts` — permanent authorization failures stop retrying but preserve local data.
- `package.json` / `package-lock.json` — added `@electric-sql/pglite` as a dev dependency and `test:rls` / `test:rls:staging` scripts.

### Not modified

- `supabase/migrations/20261109_production_hardened_rls.sql` (historical draft; superseded).
- Android SDK / Gradle / API-level configuration.
- UI, localization, scanner, financial-calculation logic.

---

## 10. Verification summary

| Check | Result |
| --- | --- |
| `npm test` | **68 / 68 passed** (31 pre-existing + 37 focused RLS/authorization) |
| Embedded PostgreSQL RLS suite | **33 / 33 passed** (5 static + 28 database) |
| Authorization/offline-safety suite | **4 / 4 passed** |
| `npm run test:rls` | **37 / 37 passed** |
| Migration applied twice on fresh schema | Passed (idempotent) |
| Pre-existing public helpers removed; dependent policy rebuilt | Passed |
| Migration applied twice on populated legacy `store_members` | Passed; rows preserved, constraints/indexes restored |
| Invalid legacy data (`NULL store_id`, duplicate membership, invalid role, orphan user) | Rejected with the intended clear messages |
| Private helpers absent from `public`; no schema `USAGE`; direct calls denied | Passed in embedded PostgreSQL |
| Owner account deletion cascade | Passed: store, memberships and inventory deleted; unrelated data retained |
| Historical draft recursion reproduced | Confirmed: `infinite recursion detected in policy for relation "store_members"` |
| `npm run lint` | Fails on **pre-existing** issue in `src/app/account/delete/page.tsx`; 2 pre-existing warnings |
| `npx tsc --noEmit` | Fails on **pre-existing** errors in `src/app/settings/page.tsx` and `src/components/CameraScanner.tsx` |
| `git diff --check` | Fails on one **pre-existing** trailing-whitespace line in `src/components/CameraScanner.tsx:910`; new files checked clean |
| `npm run test:rls:staging` | Exited 2: missing staging configuration; no request made |
| PostgREST RPC exposure checks | Written in the staging harness; **not executed** against a live project |
| Live Supabase verification | **Not performed** |

See `RLS_TEST_REPORT.md` for the full matrix and exact outputs, and `RLS_FINAL_REVIEW.md` for the staging-readiness decision.

---

## 11. Deployment status

- **Staging:** not applied.
- **Production:** not applied.
- **Migration file:** ready for **staging review**, not production deployment.
- **Required staging checks before approval:** confirm `private` is absent from the API exposed schema list; run `npm run test:rls:staging` with real staging accounts; confirm the RPC routes and `Accept-Profile: private` are rejected; apply the migration twice; run the catalog queries in `NEXT_STEPS.md`.
- **Next action:** follow `NEXT_STEPS.md`. Do not enable cloud sync in production until Supabase Auth is connected and the staging suite passes with real accounts.
