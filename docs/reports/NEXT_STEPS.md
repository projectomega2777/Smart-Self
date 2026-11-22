# KiranaAssist — RLS Migration Next Steps

**Current state:** the secure migration is written and locally verified. It has **not** been applied to staging or production. Cloud sync will be denied for the current client until Supabase Auth is connected.

---

## 0. Do not do these things

- **Do not apply this migration to production.**
- **Do not apply it to a project containing real customer data until staging approval.**
- **Do not use a service-role key in the client.** The client must keep using only the anon key plus an authenticated user session.
- **Do not re-apply `supabase/migrations/20261109_production_hardened_rls.sql` after the new migration.** It contains the recursive policy that this migration removes.
- **Do not relax the policies to make demo cloud sync work.** Wire Supabase Auth instead.
- Do not start the Android API 36 upgrade or any unrelated release work in this task.

---

## 1. Review the change set

Review these files in order:

1. `RLS_FINAL_REVIEW.md` — pre-staging review, exact changes, risks and readiness decision.
2. `RLS_SECURITY_REMEDIATION_REPORT.md` — findings, authorization model, limitations.
3. `RLS_TEST_REPORT.md` — what was actually executed and what was not.
4. `supabase/migrations/20261111_secure_rls_remediation.sql` — source of truth.
5. `RLS_MIGRATION.sql` — review copy of the same SQL.
6. `supabase/schema.sql` — fresh-install schema, kept in sync with the migration.
7. `src/lib/mutation-queue.ts` and `src/lib/authorization-errors.ts` — offline failure behavior.

Confirm in review:

- No `USING (true)`, `WITH CHECK (true)`, or `FOR ALL` policies.
- All 12 policies are `TO authenticated`.
- Helper functions live in `private`, never `public`, and pin `search_path = ''`.
- `private` is not in the Supabase API exposed schema list.
- `inventory_items.store_id` trigger uses `IS DISTINCT FROM`.
- `TRUNCATE` is revoked from `anon` and `authenticated`.
- No service-role key appears in client code or docs.

---

## 2. Prepare a staging project

Use a **dedicated throwaway Supabase staging project**, not production and not a shared demo project with real data.

1. Create or identify the staging project.
2. Note its project URL and public anon key. Do **not** copy the service-role key into any file.
3. In **Authentication → Users**, create and confirm:
   - User A: `rls-a@<your-test-domain>`
   - User B: `rls-b@<your-test-domain>`
   - Optional staff user: `rls-staff@<your-test-domain>`
4. Set passwords you can use for the staging harness. Do not reuse production passwords.
5. Take a snapshot/backup if the staging project contains any data you care about.

---

## 3. Apply the migration to staging

### Option A — Supabase Dashboard (recommended for a single migration)

1. Open the staging project → **SQL Editor**.
2. Open `RLS_MIGRATION.sql` from this repository.
3. Paste the entire file and run it **once**.
4. Run it a second time to confirm idempotency. It should complete without error.

### Option B — Supabase CLI (only if the repository is already CLI-configured)

This repository currently contains `supabase/schema.sql` and `supabase/migrations/` but no `supabase/config.toml`. Do not invent a CLI setup as part of this task unless you intend to adopt it.

If you already use the CLI elsewhere:

```bash
supabase link --project-ref <staging-project-ref>
supabase db push
```

Verify the migration is recorded, then apply it again only in a disposable project to prove idempotency.

---

## 4. Verify the staging catalog

Run these read-only queries in the staging SQL Editor.

### 4.1 Exactly 12 policies, authenticated only

```sql
select schemaname, tablename, policyname, roles, cmd
from pg_catalog.pg_policies
where schemaname = 'public'
  and tablename in ('stores', 'store_members', 'inventory_items')
order by tablename, policyname;
```

Expected:

- 12 rows.
- Every `roles` value is `{authenticated}`.
- Four policies per table.
- `UPDATE` policies have both `qual` and `with_check`.

### 4.2 RLS enabled, force-RLS off

```sql
select relname, relrowsecurity, relforcerowsecurity
from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('stores', 'store_members', 'inventory_items')
order by relname;
```

Expected: `relrowsecurity = true` and `relforcerowsecurity = false` for all three.

### 4.3 No legacy public policies

```sql
select tablename, policyname
from pg_catalog.pg_policies
where schemaname = 'public'
  and policyname ilike 'Allow public%';
```

Expected: 0 rows.

### 4.4 Privileges

```sql
select
  has_table_privilege('anon', 'public.stores', 'select') as anon_select,
  has_table_privilege('anon', 'public.inventory_items', 'insert') as anon_insert,
  has_table_privilege('authenticated', 'public.stores', 'select') as auth_select,
  has_table_privilege('authenticated', 'public.stores', 'truncate') as auth_truncate,
  has_table_privilege('service_role', 'public.stores', 'select') as service_select;
```

Expected:

- `anon_select = false`
- `anon_insert = false`
- `auth_select = true`
- `auth_truncate = false`
- `service_select = true`

### 4.5 Helper functions

```sql
-- The three authorization helpers must live in private, never public.
select n.nspname, p.proname, p.prosecdef, p.proconfig
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where p.proname in ('is_store_owner', 'is_store_member', 'has_store_role')
order by p.proname;

-- These legacy public RPCs must all be null.
select to_regprocedure('public.is_store_owner(uuid)') as public_owner,
       to_regprocedure('public.is_store_member(uuid)') as public_member,
       to_regprocedure('public.has_store_role(uuid,text[])') as public_role;

-- authenticated needs EXECUTE, but must not have schema USAGE.
select has_schema_privilege('authenticated', 'private', 'USAGE') as auth_usage,
       has_function_privilege('authenticated', 'private.is_store_owner(uuid)', 'EXECUTE') as auth_exec;

-- The trigger function may stay in public and must remain SECURITY INVOKER.
select proname, prosecdef, proconfig
from pg_proc
where pronamespace = 'public'::regnamespace
  and proname = 'prevent_inventory_store_id_change';
```

Expected:

- The three helpers are all `nspname = private`, `prosecdef = true`, and `proconfig` contains `search_path=`.
- `public_owner`, `public_member` and `public_role` are all `NULL`.
- `auth_usage = false`, `auth_exec = true`.
- `private` is **not** in the Supabase project's API exposed schema list.
- `/rest/v1/rpc/is_store_owner`, `/rest/v1/rpc/is_store_member` and `/rest/v1/rpc/has_store_role` return 404/401/403.
- `prevent_inventory_store_id_change`: `prosecdef = false`.

---

## 5. Backfill legacy store ownership (staging)

Rows with `owner_id IS NULL` are intentionally inaccessible to client roles. Find them:

```sql
select id, name, owner_name, phone, created_at
from public.stores
where owner_id is null
order by created_at;
```

For each store, verify the correct Supabase Auth user id in **Authentication → Users**, then run one store at a time:

```sql
-- Replace the placeholders only after verifying both values.
update public.stores
set owner_id = '<VERIFIED_AUTH_USER_UUID>'
where id = '<STORE_UUID>'
  and owner_id is null;
```

Do **not** bulk-assign every null-owner store to the same user. If ownership is genuinely unknown, leave it null and keep the store inaccessible; assign it only after a business decision.

To grant staff access:

```sql
insert into public.store_members (store_id, user_id, role)
values ('<STORE_UUID>', '<STAFF_AUTH_USER_UUID>', 'cashier')
on conflict (store_id, user_id)
do update set role = excluded.role;
```

Allowed roles: `owner`, `manager`, `cashier`, `staff`.

Run backfills as the project administrator in the SQL Editor (or a trusted server process). Never run them from the client.

---

## 6. Run the real staging verification harness

The harness uses only the anon key plus normal user sign-in. It creates its own stores/items, attacks them from User B and an anonymous client, verifies staff behavior if configured, and cleans up.

Set environment variables in your shell (not in a committed file):

### PowerShell

```powershell
$env:STAGING_SUPABASE_URL = "https://<staging-ref>.supabase.co"
$env:STAGING_SUPABASE_ANON_KEY = "<staging-anon-key>"
$env:RLS_USER_A_EMAIL = "rls-a@<your-test-domain>"
$env:RLS_USER_A_PASSWORD = "<password>"
$env:RLS_USER_B_EMAIL = "rls-b@<your-test-domain>"
$env:RLS_USER_B_PASSWORD = "<password>"

# Optional staff verification
$env:RLS_STAFF_EMAIL = "rls-staff@<your-test-domain>"
$env:RLS_STAFF_PASSWORD = "<password>"

npm run test:rls:staging
```

### Bash

```bash
export STAGING_SUPABASE_URL="https://<staging-ref>.supabase.co"
export STAGING_SUPABASE_ANON_KEY="<staging-anon-key>"
export RLS_USER_A_EMAIL="rls-a@<your-test-domain>"
export RLS_USER_A_PASSWORD="<password>"
export RLS_USER_B_EMAIL="rls-b@<your-test-domain>"
export RLS_USER_B_PASSWORD="<password>"
# export RLS_STAFF_EMAIL="rls-staff@<your-test-domain>"
# export RLS_STAFF_PASSWORD="<password>"

npm run test:rls:staging
```

Expected: every executed scenario prints `PASS`, the summary shows `0 failed`, and exit code is `0`.

If the script exits `2`, configuration is missing and **nothing was tested**.

Do not paste real keys into `RLS_TEST_REPORT.md`, chat, tickets, or commits.

---

## 7. Manual verification against staging

The database harness proves the API-level RLS behavior. Manual verification is still required for the application.

### 7.1 Before app testing: wire Supabase Auth (prerequisite for cloud sync)

The current app uses demo/local login and has no Supabase session. Until Supabase Auth is integrated:

- The app’s local/offline features can be tested.
- Cloud reads are denied and fall back to local cache.
- Cloud writes are denied and retained as failed mutations.

Do not claim cloud sync works until a real session exists.

### 7.2 Required manual checks

1. **User A**
   - Sign in as User A.
   - Store selection shows only stores owned/member-of by A.
   - Inventory list shows only A’s stores.
   - Create, edit, adjust stock, and delete inventory in A’s store.
   - Refresh and confirm persistence.
2. **User B**
   - Sign in as User B.
   - User A’s store and inventory are not visible.
   - Directly attempt (DevTools/PostgREST) to read/update/delete A’s inventory: expect 0 rows or 401/403/42501.
   - Attempt to insert into A’s store: expect rejection.
3. **Anonymous**
   - Use the anon key without a user session.
   - `GET /rest/v1/stores?select=id` and `GET /rest/v1/inventory_items?select=id`: expect 401/403 or an empty result, never data.
4. **Ownership / store move**
   - Attempt to change a store’s `owner_id`: expect rejection.
   - Attempt to change an inventory item’s `store_id`, including to `NULL`: expect rejection.
5. **Staff (if configured)**
   - Cashier can read and update inventory in their store.
   - Cashier cannot delete inventory.
   - Cashier cannot add members or promote themselves.
   - Cashier cannot see another store.
6. **Offline / queue**
   - Disable network, add/update/delete an item, confirm local persistence.
   - Re-enable network.
   - Confirm transient/network failures retry.
   - Confirm authorization failures are marked `FAILED` and do **not** erase or overwrite local data.
7. **Financial calculations**
   - Compare stock value, margin, dead stock, and expiry-risk totals before/after; they are client-side and should be unchanged.
8. **Multi-store**
   - Switch between A’s stores; confirm inventory filters correctly and no B data appears.

---

## 8. Production deployment (only after staging approval)

Do not start this section until the staging harness and manual checks pass, and Supabase Auth is connected for the production client.

1. **Freeze writes / announce a maintenance window.**
2. **Take a verified database backup** or confirm PITR is enabled and recent.
3. Confirm the exact migration file hash reviewed in staging is the one being applied.
4. Confirm no service-role key is present in any client bundle, `.env.local`, or build output.
5. Apply the migration during the window.
6. Run the catalog verification queries from section 4.
7. Run the real staging harness against a production-like canary project if possible; otherwise perform read-only smoke tests with two real accounts.
8. Monitor Supabase logs for:
   - `42501` (RLS/permission denied)
   - `401`/`403` (JWT/session)
   - unexpected `PGRST` errors
9. Smoke test:
   - User A store selection and inventory CRUD.
   - User B cannot see A.
   - Anonymous cannot read.
   - Offline queue still preserves local data.
10. Keep the old application build available for rollback of **client** code, but understand that rolling back the database policies would re-open the vulnerability.
11. **Account deletion is permanent.** Deleting an owner's `auth.users` row cascades to their stores, inventory and memberships. Require an export/backup and a confirmed product/legal decision before offering this to real users.

### Rollback

- Preferred: restore the pre-migration database snapshot/PITR.
- Do **not** restore the old public policies as a quick fix.
- If cloud sync must be disabled temporarily, disable it in the client / revoke anon access; do not re-open RLS.
- If the migration fails partway through in a transaction-capable runner, the transaction rolls back. Verify with the catalog queries.

---

## 9. Exact next action required from you

1. Read `RLS_SECURITY_REMEDIATION_REPORT.md` and `RLS_TEST_REPORT.md`.
2. Provide a **staging Supabase project** and **two confirmed test users** (A and B), plus an optional staff user.
3. Apply `RLS_MIGRATION.sql` to staging using section 3.
4. Run `npm run test:rls:staging` with the environment variables from section 6.
5. Report the actual staging output and any failures.

Until then, the migration is **not staging-verified and must not be deployed to production**.
