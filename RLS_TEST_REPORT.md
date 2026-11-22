# KiranaAssist — RLS Test Report

**Date:** 2026-11-11 (pre-staging refinement)
**Migration under test:** `supabase/migrations/20261111_secure_rls_remediation.sql`
**Result:** Local automated suites **68 / 68 passed**; focused RLS/authorization suites **37 / 37 passed**. Live Supabase/staging verification **not performed** (no staging credentials or authorization provided).

---

## 1. Test environment and classification

| Class | Environment | What it proves |
| --- | --- | --- |
| **Real database (local)** | Embedded PostgreSQL via `@electric-sql/pglite@0.5.16`, with real `anon`, `authenticated`, and `service_role` roles, a Supabase-compatible `auth.uid()` stub, real RLS, real functions, real triggers, and real grants. | The SQL policies, private helpers, trigger, cascade behaviour and privilege model behave as specified in PostgreSQL. |
| **Legacy-schema database (local)** | Separate embedded PostgreSQL instances with a deliberately partial/populated `store_members` table. | The migration repairs an existing table and rejects unresolvable data with clear messages. |
| **Static analysis** | Node tests reading `schema.sql`, the migration, and client source. | No permissive policies, no public helper functions, private-helper grants, reconciliation statements, search-path/trigger issues, and offline write ordering. |
| **Unit (pure function)** | Node tests importing `src/lib/authorization-errors.ts`. | Authorization-error classification used by the mutation queue. |
| **Existing client simulation** | `tests/android/security-rls.test.mjs` JavaScript model. | Client-side tenant filtering only; **not** database proof. |
| **Live Supabase staging** | `tests/staging/rls-staging.mjs` | Written and extended with PostgREST RPC/schema-profile checks, but **not executed**. |
| **Production** | None. | Not tested; migration not applied. |

The embedded harness is a real PostgreSQL engine, but it is **not** Supabase. It does not prove PostgREST JWT handling, PostgREST schema exposure, Supabase connection pooling, project configuration, or network behavior. Those are explicitly isolated to the staging harness.

---

## 2. Commands executed and actual results

### 2.1 Full repository test suite

```text
npm test
```

Actual result:

```text
tests 68
suites 0
pass 68
fail 0
cancelled 0
skipped 0
todo 0
duration_ms 18989.889
```

Breakdown:

- 31 pre-existing tests (Android/Capacitor, scanner, financial, client-side security simulation).
- 33 RLS database/static tests in `tests/android/rls-database.test.mjs` (5 static + 28 database).
- 4 authorization/offline-safety tests in `tests/android/authorization-errors.test.mjs`.

### 2.2 Focused RLS suites

```text
npm run test:rls
```

Actual result:

```text
tests 37
suites 0
pass 37
fail 0
cancelled 0
skipped 0
todo 0
duration_ms 18923.7134
```

### 2.3 Staging harness

```text
npm run test:rls:staging
```

Actual result:

```text
SKIP: missing staging configuration: STAGING_SUPABASE_URL, STAGING_SUPABASE_ANON_KEY,
RLS_USER_A_EMAIL, RLS_USER_A_PASSWORD, RLS_USER_B_EMAIL, RLS_USER_B_PASSWORD
No staging request was made. See NEXT_STEPS.md.
EXIT_CODE=2
```

**No live Supabase request was made.** The harness refuses to run if configuration is absent or if the URL looks like production.

### 2.4 Historical draft recursion reproduction

The historical draft `20261109_production_hardened_rls.sql` was applied as-is to the embedded database, then `store_members` was queried as an authenticated member. Actual result:

```text
ERROR: infinite recursion detected in policy for relation "store_members"
```

This is the defect the new migration removes.

### 2.5 Private-helper privilege probe

Before changing the migration, a standalone embedded-PostgreSQL probe established the intended model:

```text
POLICY WITHOUT USAGE: rows 1
DIRECT CALL WITHOUT USAGE ERROR: permission denied for schema private
POLICY WITHOUT EXECUTE/USAGE ERROR: permission denied for function is_owner
```

Conclusion: RLS policy expressions can invoke a `private` helper with `EXECUTE` and no schema `USAGE`; direct client calls are denied; removing `EXECUTE` breaks policy evaluation. The migration therefore grants only `EXECUTE` to `authenticated` and no schema `USAGE` to any client role.

### 2.6 Migration execution and idempotency

- `schema.sql` and `20261111_secure_rls_remediation.sql` both applied successfully to embedded PostgreSQL.
- The migration was applied **twice** on the fresh schema to prove idempotency.
- The migration was applied **twice** on a populated legacy `store_members` table (missing columns/defaults/keys/indexes) to prove safe repair and re-runnability.
- A separate instance reproduced the previous deployment with `public.is_store_owner`, `public.is_store_member`, `public.has_store_role` and a `stores_select_policy` that depended on `public.is_store_member`. After the migration, all three public functions were gone, the policy referenced `private.is_store_member`, and a cashier could still read their store.
- Four invalid legacy data sets (NULL `store_id`, duplicate `(store_id, user_id)`, invalid role, orphan `user_id`) were each rejected with the intended message, and the transaction aborted before applying constraints.

### 2.7 Linting

```text
npm run lint
```

Actual result: **failed**, due to a pre-existing error unrelated to this task:

```text
./src/app/account/delete/page.tsx
108:150  Error: `'` can be escaped with `&apos;`, ... react/no-unescaped-entities

./src/components/CameraScanner.tsx
161:6  Warning: React Hook useEffect has a missing dependency: 'startScanner'.

./src/components/DealBuilder.tsx
56:6  Warning: React Hook React.useEffect has a missing dependency: 'selectedIds.length'.
```

These files were already modified/untracked before this task. No lint error points at a file changed by this refinement.

### 2.8 Type checking

```text
npx tsc --noEmit
```

Actual result: **failed**, due to pre-existing errors unrelated to this task:

```text
src/app/settings/page.tsx(84,7): error TS2304: Cannot find name 'StorageService'.
src/app/settings/page.tsx(85,7): error TS2304: Cannot find name 'StorageService'.
src/components/CameraScanner.tsx(458,13): error TS2322: Type '"generic"' is not assignable to type
  '"inventory_match" | "catalog_match" | "json_qr" | "upi_qr" | "url_qr" | "text_qr" | "unknown_barcode"'.
```

No error points at a file changed by this refinement.

### 2.9 Diff hygiene

```text
git diff --check
```

Actual result: **failed** on one pre-existing trailing-whitespace line in `src/components/CameraScanner.tsx:910` (a file not touched by this task). All files created/modified by this refinement were checked separately and contain no trailing whitespace.

### 2.10 Secret-pattern scan

A pattern scan of every file created by this remediation found no JWT-shaped strings, `sb_secret_` values, `AIza...` API keys, or assigned service-role keys. `service_role` appears only as a PostgreSQL role name in SQL and documentation. The existing `tests/android/security-rls.test.mjs` service-role check also passed.

---

## 3. Test case matrix

The numbered rows below are **verification cases**; several related assertions are grouped into one automated test. `rls-database.test.mjs` contains **33 automated tests** (5 static + 28 database) and `authorization-errors.test.mjs` contains **4 automated tests**.

### 3.1 Static SQL analysis — `rls-database.test.mjs`

| # | Test | Result | Class |
| --- | --- | --- | --- |
| 1 | No `USING (true)`, `WITH CHECK (true)`, `FOR ALL`, or legacy public policies in executable SQL | PASS | Static |
| 2 | Exactly 12 policies, every one `TO authenticated`, full CRUD coverage on all three tables | PASS | Static |
| 3 | Helpers pin `search_path`, policies are dropped by catalog, `IS DISTINCT FROM` guard, anon grants revoked, RLS enabled | PASS | Static |
| 4 | Helpers are declared only in `private`; legacy `public.*` helpers are dropped; no schema `USAGE` grant; policies do not reference public helpers | PASS | Static |
| 5 | `store_members` reconciliation and owner-cascade checks are present; clear-failure messages exist | PASS | Static |
| 6 | Trigger function is `SECURITY INVOKER`, not `SECURITY DEFINER` (assertion within test 3) | PASS | Static |

### 3.2 Live catalog, private helpers and privileges — embedded PostgreSQL

| # | Test | Result | Class |
| --- | --- | --- | --- |
| 7 | RLS enabled on all three tables | PASS | Real DB |
| 8 | Exactly 12 policies; every policy role is `authenticated` only | PASS | Real DB |
| 9 | All three `UPDATE` policies have both `USING` and `WITH CHECK` | PASS | Real DB |
| 10 | `authenticated` has `SELECT` but not `TRUNCATE`; `anon` has no `SELECT`/`INSERT` | PASS | Real DB |
| 11 | Exactly three helpers, all in `private`, all `SECURITY DEFINER`, all with pinned `search_path` | PASS | Real DB |
| 12 | `to_regprocedure('public.is_store_owner...')` and the other two public helpers return `NULL` | PASS | Real DB |
| 13 | `authenticated` has `EXECUTE` but no schema `USAGE`/`CREATE` on `private`; `anon` has neither | PASS | Real DB |
| 14 | Direct `private.*` calls and `CREATE TABLE private.*` as `authenticated` fail with `permission denied for schema private` | PASS | Real DB |
| 15 | Direct `private.*` call as `anon` fails with the same schema denial | PASS | Real DB |
| 16 | Owner and member policy-scoped queries still succeed, proving policy evaluation can execute the private helpers | PASS | Real DB |

### 3.3 User A — positive authorization

| # | Test | Result | Class |
| --- | --- | --- | --- |
| 17 | User A reads own stores only | PASS | Real DB |
| 18 | User A reads own inventory, not Store B inventory | PASS | Real DB |
| 19 | User A inserts, updates and deletes own inventory | PASS | Real DB |
| 20 | User A updates own store settings | PASS | Real DB |
| 21 | User A cannot transfer store ownership to User B or `NULL` | PASS | Real DB |

### 3.4 User B — cross-tenant denial

| # | Test | Result | Class |
| --- | --- | --- | --- |
| 22 | User B reads only Store B/C stores | PASS | Real DB |
| 23 | User B cannot read User A inventory | PASS | Real DB |
| 24 | User B `UPDATE` on User A inventory affects 0 rows | PASS | Real DB |
| 25 | User B `DELETE` on User A inventory affects 0 rows | PASS | Real DB |
| 26 | User B `INSERT` into User A store raises an RLS violation | PASS | Real DB |
| 27 | User B `UPDATE`/`DELETE` on User A store affects 0 rows | PASS | Real DB |

### 3.5 Attack scenarios

| # | Test | Result | Class |
| --- | --- | --- | --- |
| 28 | Move inventory to another store owned by the same user → trigger rejects | PASS | Real DB |
| 29 | Move inventory to another user’s store → trigger rejects | PASS | Real DB |
| 30 | Move inventory to `NULL` store → trigger rejects | PASS | Real DB |
| 31 | Insert a store with another user’s `owner_id` → RLS rejects | PASS | Real DB |
| 32 | `store_members` role `owner` does not confer store ownership or member-management rights | PASS | Real DB |
| 33 | Anonymous `SELECT`/`INSERT`/`UPDATE`/`DELETE` denied by privileges | PASS | Real DB |
| 34 | Authenticated role with empty/missing JWT subject sees 0 rows and cannot insert | PASS | Real DB |
| 35 | `TRUNCATE` denied to `authenticated` and `anon` | PASS | Real DB |
| 36 | Membership policy evaluation completes without infinite recursion | PASS | Real DB |

### 3.6 Staff / membership roles

| # | Test | Result | Class |
| --- | --- | --- | --- |
| 37 | Cashier reads own store only; cannot see Store B | PASS | Real DB |
| 38 | Cashier updates inventory in own store | PASS | Real DB |
| 39 | Cashier cannot delete inventory | PASS | Real DB |
| 40 | Cashier cannot add a member or promote self | PASS | Real DB |
| 41 | `staff` role reads own store, updates inventory, cannot delete or manage members | PASS | Real DB |
| 42 | Manager can delete inventory in own store, not another store | PASS | Real DB |
| 43 | Roster visible to members of that store only | PASS | Real DB |
| 44 | Member can remove own membership but not another member | PASS | Real DB |
| 45 | `service_role` retains all-tenant access | PASS | Real DB |

### 3.7 Account deletion and legacy schema compatibility — embedded PostgreSQL

| # | Test | Result | Class |
| --- | --- | --- | --- |
| 45a | Pre-existing public helpers are dropped; a policy that referenced `public.is_store_member` is rebuilt against `private` and still grants member access | PASS | Real DB (separate instance) |
| 46 | Deleting an owner `auth.users` row cascades to owned stores | PASS | Real DB |
| 47 | Cascade deletes inventory in the deleted store | PASS | Real DB |
| 48 | Cascade deletes memberships for the deleted store, including other staff | PASS | Real DB |
| 49 | Cascade deletes the deleted user’s membership in another owner’s store | PASS | Real DB |
| 50 | Unrelated user, store, inventory and membership remain intact | PASS | Real DB |
| 51 | Populated legacy `store_members` gains all five columns, defaults and `NOT NULL` | PASS | Real DB (separate instance) |
| 52 | Legacy table gains primary key, unique `(store_id, user_id)`, both cascade FKs and the four-role check | PASS | Real DB (separate instance) |
| 53 | Legacy table gains the three membership indexes; existing rows are preserved with a backfilled `created_at` | PASS | Real DB (separate instance) |
| 54 | `stores.owner_id` FK is added/validated as `ON DELETE CASCADE` | PASS | Real DB (separate instance) |
| 55 | Migration is re-runnable on the repaired legacy table | PASS | Real DB (separate instance) |
| 56 | NULL `store_id` aborts with `NULL store_id` | PASS | Real DB (separate instance) |
| 57 | Duplicate `(store_id, user_id)` aborts with the duplicate-membership message | PASS | Real DB (separate instance) |
| 58 | Invalid role (`superadmin`) aborts with the role-vocabulary message | PASS | Real DB (separate instance) |
| 59 | Orphan `user_id` aborts with the `auth.users` message | PASS | Real DB (separate instance) |

### 3.8 Offline queue and authorization safety — `authorization-errors.test.mjs`

| # | Test | Result | Class |
| --- | --- | --- | --- |
| 60 | `42501`, HTTP 401/403, RLS/permission/JWT messages classified as permanent | PASS | Unit |
| 61 | Network/5xx/constraint errors remain retryable | PASS | Unit |
| 62 | Queue stops retrying permanent authorization failures but keeps the mutation | PASS | Static + unit |
| 63 | Local cache is written before the remote request for add/update/delete | PASS | Static |

### 3.9 Existing functionality regression

| # | Suite | Result | Class |
| --- | --- | --- | --- |
| 64 | Android/Capacitor configuration, navigation, camera, notifications, PWA, theme, localization, multi-store isolation | PASS (12 tests) | Static/simulation |
| 65 | Scanner accuracy and zero-fabrication behavior | PASS (11 tests) | Unit |
| 66 | Financial calculations and margin handling | PASS (5 tests) | Unit |
| 67 | Existing client-side security audit and multi-store simulation | PASS (3 tests) | Static/simulation |

### 3.10 Staging harness coverage (written, not executed)

`tests/staging/rls-staging.mjs` now covers, in addition to the original tenant/CRUD checks:

- `supabase.rpc('is_store_owner' | 'is_store_member' | 'has_store_role')` must fail for an authenticated user (`PGRST202`/404/not found).
- The same RPC call must fail for anonymous users.
- Raw `POST /rest/v1/rpc/<helper>` must return 404, 401 or 403.
- `Accept-Profile: private` on `/rest/v1/store_members` must be rejected (401/403/404/406).
- The PostgREST OpenAPI root must not advertise `/rpc/is_store_owner`, `/rpc/is_store_member` or `/rpc/has_store_role`.

These assertions require a real staging project and were **not executed** in this run.

---

## 4. Requirement coverage

| Task requirement | Covered by |
| --- | --- |
| Direct execution of helpers through public RPC exposure | Tests 4, 11–13; staging harness section 3.10 |
| Removal of pre-existing public helpers and dependent policy rebuild | Test 45a |
| Policies still evaluate after the move | Tests 14–16, 17–21, 37–45, 45a |
| Unauthorized schema access | Tests 13–15 |
| Existing populated `store_members` compatibility | Tests 51–55 |
| Unresolvable legacy data fails clearly | Tests 56–59 |
| Owner account deletion and cascading | Tests 46–50 |
| Owner/manager/cashier/staff permissions | Tests 17–21, 37–45 |
| User A reads own store / inventory | Tests 17–18 |
| User B cannot read/modify User A data | Tests 22–27 |
| Anonymous cannot access or modify protected records | Test 33 |
| Change inventory `store_id` attack | Tests 28–30 |
| Unauthorized ownership modification | Tests 21, 31–32 |
| Invalid/expired session | Test 34 |
| Offline mode does not bypass server auth | Tests 60–63 |
| Existing functionality preserved | Tests 64–67 |

---

## 5. Failed tests

**None in the remediation suites.** All 68 tests under `npm test` passed, and all 37 focused RLS/authorization tests passed.

Non-test quality gates that failed:

- ESLint: 1 pre-existing error and 2 pre-existing warnings in files not modified by this task.
- TypeScript: 3 pre-existing errors in files not modified by this task.
- `git diff --check`: 1 pre-existing trailing-whitespace line in `src/components/CameraScanner.tsx`.

These were **not fixed** because they are outside the RLS remediation scope and the files were already modified before this task.

---

## 6. Untested / not verified

The following must not be claimed as verified:

1. **Live Supabase RLS enforcement.** No staging or production project was contacted.
2. **PostgREST/JWT behavior.** Real expired/invalid JWT rejection happens before PostgreSQL; the test simulates an empty `auth.uid()`.
3. **Live PostgREST RPC exposure.** The staging harness assertions are written but not executed; the local tests prove the SQL-side preconditions (no public function, no schema `USAGE`).
4. **Supabase project API schema configuration.** SQL cannot prove that an operator has not added `private` to `db.schemas`; this must be checked in the Dashboard/API settings.
5. **Applying the migration to the real populated staging database** with its actual legacy policies, grants, triggers, rows and null owners. A synthetic populated table was tested locally.
6. **Owner backfill correctness.** No legacy production data was available.
7. **Supabase Auth integration.** The client currently has no Supabase session.
8. **Multi-device/background sync** against a real network.
9. **Concurrency and performance** of the helper functions and constraint validation under production load. `NOT VALID` + `VALIDATE` reduces lock time but still scans the table.
10. **Service-role secret handling** beyond static client/bundle checks.
11. **Supabase project-level settings** (network restrictions, JWT expiry, rate limits).
12. **Production rollback.** Only forward remediation is documented.

---

## 7. Conclusion

The SQL authorization model is correct under a real PostgreSQL engine: ownership and membership isolation, anonymous denial, staff roles, immutability, recursion safety, private-helper separation, legacy-table repair and privilege hardening all passed. The existing application regression suite also passed.

**This is not staging or live verification.** Before production, the migration must be applied to a staging Supabase project, `private` must be confirmed absent from the exposed schema list, real accounts must exercise the scenarios in `tests/staging/rls-staging.mjs`, and Supabase Auth must be connected to the client.
