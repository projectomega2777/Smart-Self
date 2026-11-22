# KiranaAssist — RLS Migration Final Security Review

**Date:** 2026-11-11
**Review type:** Focused pre-staging security refinement
**Migration:** `supabase/migrations/20261111_secure_rls_remediation.sql`
**Review copy:** `RLS_MIGRATION.sql` (byte-identical)

---

## 1. Decision

**The migration is ready for staging review.** It is **not** approved for production and has **not** been applied to staging or production.

Local embedded-PostgreSQL verification passed: **68 / 68** total tests, **37 / 37** focused RLS/authorization tests. No live Supabase request was made, so no claim of live RLS, PostgREST or JWT verification is made.

The migration was revised **in place** rather than accompanied by a second migration because `20261111_secure_rls_remediation.sql` is unreleased and has never been applied to staging or production. The review copy `RLS_MIGRATION.sql` is a byte-identical copy.

---

## 2. Task 1 — Authorization helper exposure

### 2.1 Finding

The previous migration placed three `STABLE SECURITY DEFINER` helpers in `public` and granted `EXECUTE` to `authenticated`:

```text
public.is_store_owner(target_store_id UUID)
public.is_store_member(target_store_id UUID)
public.has_store_role(target_store_id UUID, allowed_roles TEXT[])
```

Supabase PostgREST exposes functions from exposed schemas as RPC endpoints. `public` is exposed by default, so an authenticated client could reach:

```text
POST /rest/v1/rpc/is_store_owner
POST /rest/v1/rpc/is_store_member
POST /rest/v1/rpc/has_store_role
```

The functions only return booleans about the calling user, so this was not a cross-tenant data leak. It was still an unnecessary authorization-probing surface and violated the principle that these helpers exist only for RLS evaluation.

### 2.2 Change

- Created schema `private`.
- Moved the three helpers to `private.*`, preserving:
  - `SECURITY DEFINER`
  - `STABLE`
  - `SET search_path = ''`
  - fully schema-qualified `public.stores`, `public.store_members` and `auth.uid()` references.
- Rebuilt all 12 policies to call `private.*`.
- Dropped `public.is_store_owner(UUID)`, `public.is_store_member(UUID)` and `public.has_store_role(UUID, TEXT[])` **after** the old policies were removed. No `CASCADE` is used, so an unexpected dependency aborts the migration rather than silently breaking an object.
- Reset grants:
  - `REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated`
  - no `GRANT USAGE ON SCHEMA private`
  - `GRANT EXECUTE` on the three helpers to `authenticated` only.
- Added a schema comment warning that `private` must never be added to the Supabase API exposed schema list.

### 2.3 Why `EXECUTE` without `USAGE` is correct

Embedded-PostgreSQL probes established:

| Scenario | Result |
| --- | --- |
| Policy calls `private.is_owner(...)`; `authenticated` has `EXECUTE`, no schema `USAGE` | **Works** (rows returned) |
| `authenticated` calls `private.is_owner(...)` directly | **Denied**: `permission denied for schema private` |
| Policy calls helper; `EXECUTE` removed | **Denied**: `permission denied for function` |

Therefore `EXECUTE` is the minimum needed for policy evaluation, and withholding schema `USAGE` blocks direct calls. This is tested in the embedded suite.

### 2.4 Supabase configuration requirement

`private` must not be added to `db.schemas` (Dashboard → API settings). The Supabase defaults are `public` and `graphql_public`. Even if an operator mistakenly exposed `private`, `authenticated` has no schema `USAGE`, so PostgREST access would still fail. This is a defence-in-depth pair, not a substitute for checking the project setting during staging review.

---

## 3. Task 2 — `store_members` schema assumptions

### 3.1 Verified expected schema

The canonical definition is:

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `id` | `UUID` | `NOT NULL` | `gen_random_uuid()` |
| `store_id` | `UUID` | `NOT NULL` | — |
| `user_id` | `UUID` | `NOT NULL` | — |
| `role` | `TEXT` | `NOT NULL` | — |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `timezone('utc', now())` |

Expected constraints and indexes:

| Object | Definition |
| --- | --- |
| `store_members_pkey` | `PRIMARY KEY (id)` |
| `store_members_store_id_user_id_key` | `UNIQUE (store_id, user_id)` |
| `store_members_store_id_fkey` | `FOREIGN KEY (store_id) REFERENCES public.stores(id) ON DELETE CASCADE` |
| `store_members_user_id_fkey` | `FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE` |
| `store_members_role_check` | `CHECK (role IN ('owner','manager','cashier','staff'))` |
| `idx_store_members_store_id` | `(store_id)` |
| `idx_store_members_user_id` | `(user_id)` |
| `idx_store_members_user_store` | `(user_id, store_id)` |

### 3.2 Finding

`CREATE TABLE IF NOT EXISTS public.store_members (...)` does **not** repair an existing table. If a legacy or partial deployment created the table with missing columns, defaults, keys or indexes, the old migration would silently leave it broken and the new policies could fail or lose integrity guarantees.

### 3.3 Change

The migration now explicitly reconciles an existing table:

1. `ADD COLUMN IF NOT EXISTS` for all five columns.
2. Type verification for each column; incompatible types abort with the found type.
3. Backfill only non-authorization surrogate values: `id` (random UUID) and `created_at` (UTC now).
4. Abort with specific messages for:
   - `NULL store_id`
   - `NULL user_id`
   - `NULL role`
   - role outside `owner|manager|cashier|staff`
   - duplicate `id`
   - duplicate `(store_id, user_id)`
   - `store_id` not present in `public.stores`
   - `user_id` not present in `auth.users`
5. Apply defaults and `NOT NULL` to all five columns.
6. Add the primary key if absent; abort if a different primary key already exists.
7. Add the unique membership constraint if no equivalent unique constraint exists; abort on a conflicting same-name constraint.
8. Add/validate both foreign keys with `ON DELETE CASCADE`. Existing FKs with different delete semantics abort rather than being silently changed.
9. Rebuild the named role check and validate it.
10. Create the three indexes with `IF NOT EXISTS`.

The same reconciliation is present in `supabase/schema.sql` so a manual fresh-install run and the versioned migration stay aligned.

A separate embedded instance was populated with a deliberately partial table (`id`, `store_id`, `user_id`, `role` only; no defaults, keys, FKs, check or `created_at`) and two membership rows. After two migration runs, all columns, defaults, `NOT NULL`s, constraints and indexes existed, and both rows were preserved with a backfilled `created_at`.

---

## 4. Task 3 — Owner account deletion consequences

### 4.1 Complete cascade chain

```text
auth.users(id)
  └─ stores.owner_id             ON DELETE CASCADE
       ├─ store_members.store_id  ON DELETE CASCADE
       └─ inventory_items.store_id ON DELETE CASCADE

auth.users(id)
  └─ store_members.user_id       ON DELETE CASCADE
```

### 4.2 What deleting an owner does

Deleting an owner's `auth.users` row **permanently deletes**:

1. Every store where `stores.owner_id` is that user.
2. Every inventory item in those stores.
3. Every membership row for those stores, including memberships belonging to other staff.
4. Every membership row where the deleted user was a member of someone else's store.

It does **not** delete other users' accounts, stores, inventory or unrelated membership rows.

### 4.3 Assessment

This is consistent with a destructive “delete my account and associated data” requirement. It is **not** a vulnerability, but it is a high-consequence behaviour with no soft delete, grace period, retention window or restore path.

The migration **does not change** the deletion behaviour. It verifies that `stores.owner_id` really has `ON DELETE CASCADE` to `auth.users`; if an existing deployment has different semantics (`RESTRICT`, `SET NULL`, `NO ACTION`) or no foreign key, the migration aborts and requests a manual decision. This prevents an incidental migration from silently changing account-deletion behaviour.

Staging must confirm the product/legal requirement and document the export/backup step before account deletion is offered to real users.

---

## 5. Task 4 — Expanded security testing

Added to `tests/android/rls-database.test.mjs`:

| Area | Coverage |
| --- | --- |
| Static helper placement | No `CREATE FUNCTION public.is_store_*`; `private` only; public helpers dropped; no schema `USAGE` grant; policies do not reference public helpers |
| Static reconciliation | Required `ALTER TABLE`/constraint/validation statements and clear-failure messages are present in both SQL files |
| Live catalog | Exactly three helpers, all `private`, all `SECURITY DEFINER`, all with pinned `search_path` |
| Public RPC precondition | `to_regprocedure('public.is_store_owner(uuid)')` and the other two are `NULL` |
| Public-helper migration | A reproduced previous deployment with public helpers and a dependent policy is upgraded: public helpers are dropped, the policy is rebuilt against `private`, and the member still has access |
| Privileges | `authenticated` has `EXECUTE` but no `USAGE`/`CREATE` on `private`; `anon` has neither |
| Unauthorized access | Direct helper calls and `CREATE TABLE private.*` fail for `authenticated` and `anon` |
| Policy evaluation | Owner and member scoped queries still succeed after the move |
| Legacy populated table | Partial table repaired; rows preserved; all constraints/indexes added; migration re-run |
| Invalid legacy data | NULL tenant, duplicate membership, invalid role and orphan user each abort clearly |
| Owner cascade | Auth user deletion removes store, inventory and memberships; unrelated data remains |
| Staff role | `staff` can read/write inventory, cannot delete or manage members |

Extended `tests/staging/rls-staging.mjs` (credential-gated, **not executed**):

- `supabase.rpc()` calls for all three helpers must fail for authenticated and anonymous users.
- Raw `POST /rest/v1/rpc/<helper>` must return 404/401/403.
- `Accept-Profile: private` must be rejected.
- The PostgREST OpenAPI root must not advertise the helper RPC paths.

---

## 6. Exact files changed

### Modified

- `supabase/migrations/20261111_secure_rls_remediation.sql`
  - helpers moved to `private`, grants reset, public helpers dropped, policies rebuilt;
  - `store_members` reconciliation and clear failure modes;
  - `stores.owner_id` cascade verification;
  - comments document the PostgREST/RPC rationale and account-deletion chain.
- `supabase/schema.sql`
  - mirror of the private-helper model, reconciliation and owner-cascade checks;
  - wrapped in a transaction.
- `RLS_MIGRATION.sql`
  - byte-identical copy of the migration.
- `tests/android/rls-database.test.mjs`
  - 23 → 33 tests (5 static + 28 database), including all new coverage above.
- `tests/staging/rls-staging.mjs`
  - access-token capture, RPC/OpenAPI/private-profile probes, corrected run command.
- `RLS_SECURITY_REMEDIATION_REPORT.md`
  - new findings F-11 (public RPC exposure), F-12 (`CREATE TABLE IF NOT EXISTS` assumption), F-13 (destructive owner cascade);
  - updated architecture, privileges, reconciliation, limitations, files and verification.
- `RLS_TEST_REPORT.md`
  - rewritten matrix with actual results and explicit unverified items.

### Created

- `RLS_FINAL_REVIEW.md` — this document.

### Not changed

- Deletion behaviour or foreign-key actions.
- `supabase/migrations/20261109_production_hardened_rls.sql` (historical draft).
- Application code, Android configuration, UI, scanner, financial logic.
- No staging/production migration was applied.

---

## 7. Test results

| Command | Result |
| --- | --- |
| `npm test` | **68 / 68 passed** |
| `npm run test:rls` | **37 / 37 passed** |
| `rls-database.test.mjs` | **33 / 33 passed** (5 static + 28 database) |
| `authorization-errors.test.mjs` | **4 / 4 passed** |
| Migration applied twice on fresh schema | Passed |
| Migration applied twice on populated legacy table | Passed |
| Pre-existing public helpers removed; dependent policy rebuilt | Passed |
| Invalid legacy data (4 cases) | Rejected with intended messages |
| Owner cascade test | Passed |
| `npm run test:rls:staging` | Exit 2: missing staging configuration; no request made |
| `npm run lint` | Fails on **pre-existing** error in `src/app/account/delete/page.tsx`; 2 pre-existing warnings |
| `npx tsc --noEmit` | Fails on **pre-existing** errors in `src/app/settings/page.tsx` and `src/components/CameraScanner.tsx` |
| `git diff --check` | Fails on **pre-existing** trailing whitespace in `src/components/CameraScanner.tsx:910`; new files clean |

The lint, TypeScript and diff-check failures are in pre-existing files that were already modified before this task. No new failure was introduced by the refinement.

---

## 8. Remaining risks and pre-staging checklist

### Remaining risks

1. **No live Supabase verification.** PostgREST RPC exposure, JWT handling and project API settings are not proven in this run.
2. **`private` exposure is configuration, not just SQL.** Staging review must confirm `private` is absent from the exposed schema list.
3. **Account deletion is permanent.** No soft delete or retention. An export/backup is required before deleting an owner.
4. **Legacy data may not satisfy the new constraints.** The migration will abort rather than guess; orphaned rows, duplicates, invalid roles or `NULL` tenants must be repaired manually.
5. **`NOT VALID` + `VALIDATE` still scans the table.** On a large staging table, plan for lock/scan time.
6. **`service_role` has no helper `EXECUTE`.** It bypasses RLS, so this is intentional; future direct server-side helper calls need an explicit grant.
7. **`public` schema CREATE privileges are unchanged.** Broader Supabase hardening is out of scope.
8. **No Supabase Auth integration.** Cloud sync remains fail-closed until a real session exists.
9. **A pre-existing `private` schema could collide.** If the staging project already uses `private` for other functions, `CREATE OR REPLACE FUNCTION` with the same signature could replace project code, or fail if the migration role does not own the schema. Inspect the schema before applying; the migration aborts rather than proceeding if it lacks ownership.

### Required staging checklist

1. Confirm `private` is **not** in the Supabase project's API exposed schema list, and inspect any pre-existing `private` schema for object/name collisions or different ownership.
2. Apply `RLS_MIGRATION.sql` twice in a throwaway staging project and confirm the second run succeeds.
3. Run the catalog queries in `NEXT_STEPS.md`, plus these refinement-specific checks:
   - 12 policies, all `TO authenticated`;
   - RLS enabled and FORCE RLS off on all three tables;
   - three helpers in `private`, none in `public`;
   - `authenticated` has no `USAGE` on `private`;
   - `store_members` has all columns, keys, cascade FKs, unique constraint, role check and indexes.
4. Create User A, User B and an optional staff user; run `npm run test:rls:staging`.
5. Confirm the RPC checks, OpenAPI check and `Accept-Profile: private` check all pass.
6. Confirm the populated `store_members` table in staging either already matches or is repaired without data loss; review any abort message against the real data.
7. Document and test the account-deletion/export procedure in staging.
8. Do **not** enable cloud sync in production until Supabase Auth is connected and the staging suite passes with real accounts.

---

## 9. Staging-review readiness

**Ready for staging review. Not ready for production.**

The SQL-side controls are implemented and verified in a real PostgreSQL engine. The remaining gates are environment-specific: live PostgREST exposure, Supabase project API configuration, real JWT behaviour, real legacy data and account-deletion policy. Those cannot be proven locally and must be completed in a throwaway staging project.

---

## 10. Explicit non-claims

This review did **not**:

- apply the migration to staging or production;
- contact any live Supabase project;
- verify PostgREST RPC routing or JWT handling;
- verify the Supabase Dashboard/API exposed-schema setting;
- verify Supabase Auth integration;
- verify production-scale locks, query plans or concurrency;
- start Android API 36 work.
