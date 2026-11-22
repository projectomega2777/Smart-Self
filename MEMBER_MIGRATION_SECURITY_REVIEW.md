# KiranaAssist — Member Migration Security Review

**Review date:** 2026-11-16
**Target:** `supabase/migrations/20261116_member_management.sql`
**Baseline reviewed against:** `supabase/schema.sql`, `supabase/migrations/20261111_secure_rls_remediation.sql`, `supabase/migrations/20261109_production_hardened_rls.sql`
**Status:** **NOT APPROVED FOR PRODUCTION.** Staging verification is required. This review does not authorize applying the migration to production.

---

## 1. Scope, method, and evidence level

### 1.1 Scope

This is a read-only security review of the staged member-management migration. It covers:

1. Compatibility with existing `public.store_members`, `public.stores`, and `private.is_store_owner(uuid)`.
2. Owner-only invitation, role assignment, and removal.
3. Self-removal prevention and unauthorized owner creation.
4. Invitation token generation, storage, expiry, and replay protection.
5. Cross-store isolation.
6. RPC `EXECUTE` grants and `SECURITY DEFINER` `search_path` safety.
7. RLS coverage and anonymous-access denial.
8. Compatibility with the existing authentication and membership model.
9. Rollback implications.
10. Invitation delivery limitations.

### 1.2 Method and constraints observed

- **No SQL was executed** during this review.
- **No Supabase project was connected to**, staging or production.
- **No application code, schema, migration, or RLS policy was modified.**
- The working tree contains many pre-existing uncommitted changes. `supabase/schema.sql` is modified, and `supabase/migrations/` is untracked. This review used the **working-tree versions**; line numbers refer to those files. Only this report was added.
- The existing PGlite database tests were **read, not re-run**. Their prior passing result is treated as simulated evidence, not production proof.

### 1.3 Evidence levels

| Level | What it proves | Used in this review |
|---|---|---|
| **L0 — Static SQL review** | Policy text, grants, function bodies, migration order, and client call paths | Yes — primary evidence |
| **L1 — Simulated database** | SQL semantics inside PGlite with a synthetic `auth` schema and `SET ROLE` | Reviewed, not re-executed |
| **L2 — Real Supabase staging** | GoTrue email/JWT behavior, PostgREST exposure, real RLS, catalog state, cascades | **Not performed** |
| **L3 — Production** | Production behavior | **Not performed and not authorized** |

**The migration is not safe merely because the PGlite suite passes.** PGlite does not implement GoTrue, PostgREST, real JWT issuance, Supabase's `auth.users` schema, or the platform's function-exposure and schema-cache behavior. Sections 8 and 9 define what must be verified at L2 before any production decision.

### 1.4 Severity scale

| Severity | Meaning |
|---|---|
| **Critical** | Directly defeats a required security control or is exploitable in the documented deployment path. Blocks production. |
| **High** | Likely exploit, privilege/role integrity failure, or operational lockout with meaningful impact. Fix before production. |
| **Medium** | Privacy exposure, deployment fragility, or defense-in-depth gap. Fix or formally accept with rationale. |
| **Low** | Hardening, auditability, or edge-case issue. |
| **Informational** | Test/process observation; no direct exploit. |

---

## 2. Executive summary

### 2.1 Verdict

**The migration is suitable for deployment to a dedicated staging Supabase project for verification, but it is not approved for production as written.**

The core authorization design is sound: owner authority is derived from `public.stores.owner_id`, the four new RPCs are `SECURITY DEFINER` with `search_path = ''`, execute is granted only to `authenticated`, anonymous table access to `store_invitations` is revoked, invitation acceptance locks the row and checks pending/unexpired status, and cross-store checks are present.

However, this review found:

1. **A deployment-blocking policy-order defect (Critical).** `20261116` replaces only the policy named `store_members_delete_policy`. PostgreSQL ORs permissive policies. Re-running `schema.sql`, `20261111`, or the root `RLS_MIGRATION.sql` after `20261116` recreates the old `OR user_id = auth.uid()` delete policy and reopens employee self-removal. Supabase migration tracking will not re-run `20261116` automatically because it is already recorded.
2. **A configuration-dependent invitation takeover path (High; Critical if email confirmations are disabled).** Invitation acceptance trusts `auth.users.email` without checking `email_confirmed_at`. If Supabase Auth confirmations are off, an attacker can register the invited address and accept the invitation.
3. **An owner-role model mismatch (High).** `owner` is an assignable invitation/role value. The database treats it as a label, but the UI treats any `role = 'owner'` row as the protected primary owner. A second owner-labelled member becomes unmanageable in the UI.
4. **A privacy regression (Medium).** The migration adds coworker emails to `store_members`, but the inherited SELECT policy lets every store member read the full roster.
5. **Several staging-only unknowns (Medium).** Cascade behavior for store/account deletion, pre-existing `store_invitations` shape, token design, and rollback are not covered by the PGlite tests.

### 2.2 Findings at a glance

| ID | Severity | Finding | Primary location(s) | Evidence status |
|---|---|---|---|---|
| **F-01** | **Critical** | Policy drift/re-run restores employee self-removal; only one named DELETE policy is replaced | `20261116:234-239`; `schema.sql:594-599`; `20261111:698-703`; `RLS_MIGRATION.sql:698-703` | Confirmed static |
| **F-02** | **High** (Critical if confirmations off) | Invitation acceptance does not require a confirmed email | `20261116:172-187, 529-589`; test fixture `102-106` | Confirmed static; runtime depends on Auth config |
| **F-03** | **High** | `owner` is assignable; DB and UI disagree on who is primary; second owner becomes unmanageable in UI | `20261116:143-144, 353-356`; `member-permissions.ts:98-102, 116-120`; `MemberManagement.tsx:59, 665-667` | Confirmed static |
| **F-04** | **Medium** | Every member can read the full roster, including emails, roles, and status | `20261111:676-681`; `schema.sql:578-583`; `20261116:69-72` | Confirmed static |
| **F-05** | **Medium** | Invitation token is generated and exposed but never validated; acceptance is UUID + email | `20261116:146, 396-412, 529-589` | Confirmed static |
| **F-06** | **Medium** (High if confirmed) | Cascade-delete guard may block store deletion or owner account deletion | `20261116:280-314` | **Unverified — staging test required** |
| **F-07** | **Medium** | `CREATE TABLE IF NOT EXISTS` cannot reconcile a pre-existing incompatible `store_invitations` table | `20261116:139-160, 69-80` | Confirmed static risk |
| **F-08** | **Medium** | No rollback/down path; reverting the schema restores self-removal or breaks the app | `20261116:42, 615` | Confirmed static |
| **F-09** | **Medium** (functional) | No invitation email or notification; recipient must already sign in and discover it | `20261116:492-520`; `member-service.ts:396-414` | Confirmed static |
| **F-10** | **Low–Medium** | Guards are `SECURITY INVOKER` and depend on caller visibility of `stores`; trigger functions not revoked from `PUBLIC` | `20261116:244-314` | Confirmed static |
| **F-11** | **Low** | `accept_store_invitation()` with the default `NULL` accepts the oldest matching invitation | `20261116:529-557` | Confirmed static |
| **F-12** | **Low** | `status = 'invited'` is not enforced by RLS or `AuthContext` | `20261116:72-78`; `AuthContext.tsx:94-100` | Confirmed static |
| **F-13** | **Low** | `store_members.email` normalization is UPDATE-only and can go stale | `20261116:69-72, 272-274`; `20261111:683-687` | Confirmed static |
| **F-14** | **Low/Informational** | Revoke error oracle, audit-trail loss, and direct owner INSERT bypassing invitations | `20261116:145, 153, 458-478`; `20261111:683-687` | Confirmed static |
| **F-15** | **Informational** | PGlite tests do not cover the real Supabase auth/PostgREST/cascade/policy-catalog surface | `tests/android/member-management-database.test.mjs:55-57, 102-106, 154-178` | Confirmed static |

### 2.3 What is strong

These controls were confirmed by reading the SQL and should be preserved:

- Owner authority is derived from `public.stores.owner_id`, not from a client-supplied field or the `role` label (`20261116:24-27, 343-351, 470-478`).
- All four new RPCs are `SECURITY DEFINER` with `SET search_path = ''` and fully qualified identifiers (`20261116:322-330, 441-447, 492-505, 529-535`).
- RPC execution is revoked from `PUBLIC` and `anon` and granted only to `authenticated` (`20261116:595-613`).
- `store_invitations` has RLS enabled, only `SELECT` is granted to `authenticated`, and all writes go through definer RPCs (`20261116:195-225`).
- Acceptance derives the email from `auth.users` for `auth.uid()`, never from the caller (`20261116:172-182, 539`).
- Acceptance locks the invitation `FOR UPDATE`, requires `pending` and unexpired, and marks it `accepted` in the same transaction (`20261116:548-582`). This blocks ordinary replay.
- Acceptance only inserts the invited `(store_id, auth.uid())` pair and never demotes an existing membership (`20261116:564-576`).
- A partial unique index prevents duplicate pending invitations per store/email (`20261116:158-160`).
- The primary owner's membership is protected by a trigger against role/status changes and deletion (`20261116:258-270, 287-295`).
- No service-role credential is used in the client; `.env.example:2` explicitly prohibits it. The migration grants `service_role` only the trusted server-side access (`20261116:225`).

---

## 3. Architecture and authorization model (as written)

### 3.1 Objects added

| Object | Purpose | Location |
|---|---|---|
| `store_members.email`, `display_name`, `status` | Roster metadata; `status` constrained to `active`/`invited` | `20261116:69-80` |
| `private.member_current_email()` | Returns normalized `auth.users.email` for `auth.uid()` | `20261116:172-187` |
| `public.store_invitations` | Pending/accepted/revoked/expired invitations with token, expiry, inviter, accepter | `20261116:139-167` |
| `public.invite_store_member_by_email(uuid, text, text)` | Owner-only create/refresh invitation | `20261116:322-436` |
| `public.revoke_store_invitation(uuid)` | Owner-only revoke | `20261116:441-484` |
| `public.my_store_invitations()` | Invitee inbox derived from `auth.uid()` email | `20261116:492-520` |
| `public.accept_store_invitation(uuid)` | Invitee accepts; inserts membership | `20261116:529-589` |
| `public.guard_store_membership_update()` | Blocks `store_id`/`user_id` changes and primary-owner role/status changes | `20261116:244-278` |
| `public.guard_store_membership_delete()` | Blocks deletion of the primary owner's membership | `20261116:280-314` |
| `store_members_delete_policy` replacement | Owner-only deletion | `20261116:234-239` |

### 3.2 Authorization invariants

1. `owner` = `public.stores.owner_id = auth.uid()` (`20261116:24-27`).
2. A `store_members` row with `role = 'owner'` is a label only and grants no owner authority (`20261116:26-27`).
3. Only the primary owner can invite, revoke, change roles, or remove members.
4. Invitees can only act on invitations addressed to their `auth.users.email`.
5. Acceptance inserts only the invited store/caller pair; it cannot move a user between tenants (`20261116:30-31`).

The design is coherent. The findings below concern **enforcement gaps and deployment fragility**, not a fundamentally wrong model.

---

## 4. Detailed findings

### F-01 — Critical — Policy drift and re-run order can restore employee self-removal

**Requirement:** Prevention of self-removal; owner-only removal.
**Locations:** `20261116:234-239`; `schema.sql:594-599`; `20261111:698-703`; root `RLS_MIGRATION.sql:698-703`; baseline policy cleanup `schema.sql:457-478`, `20261111:505-518`.

**Evidence**

`20261116` does exactly one policy replacement:

```sql
DROP POLICY IF EXISTS "store_members_delete_policy"
    ON public.store_members;
CREATE POLICY "store_members_delete_policy"
    ON public.store_members
    FOR DELETE TO authenticated
    USING (private.is_store_owner(store_id));
```

It does not drop other DELETE policies with different names, and it does not re-assert a clean policy catalog.

The baseline scripts still create the permissive version:

```sql
-- schema.sql:594-599, 20261111:698-703, RLS_MIGRATION.sql:698-703
CREATE POLICY "store_members_delete_policy" ON public.store_members
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR user_id = auth.uid()
    );
```

PostgreSQL combines permissive policies with `OR`. Therefore a leftover `store_members_delete_own`, `allow_self_delete`, or the baseline policy itself reopens self-removal.

The documented order is `schema.sql` → `20261111` → `20261116`, so a clean run ends correctly. The failure modes are operational and realistic:

- Re-running `schema.sql` (fresh-install bootstrap, local reset, manual repair) after `20261116` performs a catalog-wide policy drop (`schema.sql:457-478`) and then recreates the permissive policy at `schema.sql:594-599`.
- Re-running `20261111` after `20261116` does the same (`20261111:505-518`, `698-703`).
- Running the untracked root `RLS_MIGRATION.sql` creates the same permissive policy at `RLS_MIGRATION.sql:698-703`.
- Supabase migration tracking does not re-run an already-applied migration on an existing database. A manual `schema.sql` or `20261111` re-run after `20261116` therefore leaves the permissive policy in place. (A full `db reset` that rebuilds from scratch is a different path: it must include `20261116` after the baselines, and the order must be verified.)
- An ad-hoc policy with a different name from an earlier branch or manual fix survives `20261116` entirely.

The PGlite static test checks only the text of `20261116` (`tests/android/member-management-database.test.mjs:154-178`), and the runtime self-removal test (`595-612`) runs the clean order. Neither catches a post-`20261116` baseline re-run or a stale differently-named policy.

**Impact**

Any employee can delete their own `store_members` row. Depending on the app, that removes their access and may allow them to be re-invited into a different role/state. It directly defeats the requirement that removal is owner-only. The behavior is silent: RLS returns zero rows rather than an error in some paths, so the app may report success.

**Required correction**

1. In `20261116`, drop **all** DELETE policies on `store_members` from `pg_catalog.pg_policies` before creating the owner-only policy (same pattern as `20261111:505-518`), or add a `DO` block that raises if any DELETE policy other than the intended one remains.
2. Make `schema.sql` and `20261111` create the **hardened** delete policy, so re-running them cannot regress. At minimum, add a post-migration assertion that fails if any DELETE policy on `store_members` contains `user_id = auth.uid()`.
3. Add a regression test that applies the full chain, then re-applies `schema.sql` (and separately `20261111`) on a clone, and asserts the effective `pg_policies` still contains only the owner-only DELETE policy.
4. Document that root `RLS_MIGRATION.sql` must not be run after `20261116`.

**Verification**

Run the regression test above in staging, then query `pg_policies` for `store_members` and inspect every `cmd = 'DELETE'` row. Verify no `qual` contains `user_id = auth.uid()`.

---

### F-02 — High (Critical if email confirmations are disabled) — Invitation acceptance does not require a confirmed email

**Requirement:** Invitation token/identity security; prevention of unauthorized membership.
**Locations:** `20261116:172-187` (`member_current_email`), `20261116:529-589` (`accept_store_invitation`), test fixture `tests/android/member-management-database.test.mjs:102-106`.

**Evidence**

```sql
CREATE OR REPLACE FUNCTION private.member_current_email()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT lower(btrim(u.email))
      FROM auth.users AS u
     WHERE u.id = auth.uid();
$$;
```

There is no `email_confirmed_at IS NOT NULL` check, no `deleted_at` check, and no ban check. `accept_store_invitation` uses this value as the sole identity proof:

```sql
v_email TEXT := private.member_current_email();
...
WHERE lower(btrim(i.email)) = v_email
```

The PGlite fixture defines only `id`, `email`, and `raw_user_meta_data` (`tests/...:102-106`), so the simulation cannot exercise confirmation state.

**Impact**

If Supabase Auth email confirmations are disabled (or “autoconfirm” is enabled), an attacker can sign up with an invited address that has no account yet, receive a session immediately, and call `accept_store_invitation` for the invitation ID. The result is an authenticated membership with the invited role (manager/cashier/staff, or an `owner` label if offered). This is account/tenant takeover by email spoofing.

If confirmations are enabled, an unconfirmed attacker normally cannot sign in, so the practical risk is lower. But the database function does not enforce the invariant, so a project-level configuration change silently reopens the path. This is exactly the kind of control that must be enforced in depth, not only by Auth settings.

**Required correction**

1. Add `AND u.email_confirmed_at IS NOT NULL` to `private.member_current_email()`.
2. Also exclude deleted/banned users (`u.deleted_at IS NULL`, and a ban check appropriate to the Auth schema version).
3. Update the PGlite fixture to include `email_confirmed_at`, `deleted_at`, and any ban column used, and add tests for confirmed/unconfirmed callers.
4. In staging, test with confirmations **on** and **off**. With off, the accept call must be denied after the fix. Treat “confirmations must stay on” as a compensating control only if the DB check cannot be added.
5. Verify the email-change flow also requires confirmation of the new address; otherwise an attacker could change an account's email to the invited address.

**Verification**

Create an unconfirmed user with the invited email in a dedicated staging project with confirmations disabled. Attempt `accept_store_invitation`. Expected after fix: `42501`/denied. Before fix: membership created — do not test with real user addresses.

---

### F-03 — High — `owner` is assignable, and the UI/DB disagree on who is primary

**Requirement:** Prevention of unauthorized owner creation; owner-only role assignment.
**Locations:** `20261116:143-144`, `20261116:353-356`; `src/lib/member-service.ts:384-391`; `src/components/members/MemberManagement.tsx:59, 665-667, 741, 1017`; `src/lib/member-permissions.ts:98-102, 116-120`.

**Evidence**

The table and RPC accept `owner` as an invitation role:

```sql
role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'cashier', 'staff'))
...
IF v_role NOT IN ('owner', 'manager', 'cashier', 'staff') THEN
```

The client allows it too (`member-service.ts:384-391`), and the UI exposes it in the invite dialog and role-change dropdown (`MemberManagement.tsx:59, 741, 1017`).

The database treats this as a label only (`20261116:24-27`), and the guard only protects the row whose `user_id` matches `stores.owner_id` (`20261116:258-270, 287-295`). However, the UI treats **any** `role = 'owner'` row as protected:

```ts
if (
  member.role === 'owner' ||
  (ownerUserId && member.user_id === ownerUserId)
) {
  return 'primary_owner';
}
```

and marks it as primary in the roster (`MemberManagement.tsx:665-667`).

**Impact**

A primary owner can invite or promote a second `owner`-labelled member. The UI will then refuse to change that member's role or remove them, because it believes they are the primary owner. The database would allow removal (the guard checks `OLD.user_id = stores.owner_id`, which is false for the second row), so the UI and DB disagree. The result is an unmanageable “co-owner” and a misleading authorization label. A mistaken role change to `owner` cannot be undone in the UI.

This is not staff-to-owner privilege escalation: only the primary owner can invite/promote, and `private.is_store_owner` still checks `stores.owner_id`. It is a role-integrity and operational-lockout defect. It also violates the stated intent that `role = 'owner'` is only a label, because the UI gives it primary-owner protection semantics.

**Required correction**

1. Remove `owner` from the invitation role allowlist and the role-change allowlist in the DB and UI. Invitations should be `manager`/`cashier`/`staff`.
2. Add a database guard that prevents a second `owner` row: a partial unique index on `(store_id) WHERE role = 'owner'`, plus a trigger/constraint ensuring that row's `user_id = stores.owner_id`; or simply reject `role = 'owner'` for any row whose `user_id` is not `stores.owner_id`.
3. In the UI, identify the primary owner by `stores.owner_id` **only**. Treat a non-primary `role = 'owner'` row as invalid data and provide a repair path (or allow the primary owner to fix it).
4. Add tests for: invite as `owner` rejected; direct update to `owner` rejected; second owner row cannot be inserted; UI does not mark a non-primary owner as primary.

**Verification**

In staging, attempt to invite `owner` via RPC and via direct PostgREST insert/update. Both must be rejected. Create a legacy second `owner` row manually (service role) and confirm the UI shows it as an invalid/repairable row rather than an unremovable primary owner.

---

### F-04 — Medium — Every store member can read the full roster, including emails

**Requirement:** Owner-only member management; least-privilege data access.
**Locations:** `20261111:676-681`; `schema.sql:578-583`; `20261116:69-72` (adds email), `89-105` (backfill); `src/lib/member-service.ts:254-259`; `src/components/members/MemberManagement.tsx:174`.

**Evidence**

The inherited policy is:

```sql
CREATE POLICY "store_members_select_policy" ON public.store_members
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );
```

`20261116` adds `email` and backfills it from `auth.users`, but does not change SELECT. Every member of a store can therefore read every coworker's email, role, status, and `user_id` through PostgREST.

`MemberService.getMemberDirectory` selects `*` (`member-service.ts:254-259`) and does not itself require owner status. The page only calls it when `canManage` is true (`MemberManagement.tsx:174`), but that is a UI convention, not the security boundary. A staff user can call the same client method or PostgREST query directly.

`AuthContext` only needs the caller's own row (`AuthContext.tsx:94-100`), and invitation acceptance does not need SELECT on `store_members`. The owner roster needs all rows for the store. A policy of `owner OR self` satisfies both.

**Impact**

Coworker email addresses and role/status metadata are disclosed to every employee. Before this migration, `store_members` had no email column and `mapMember` only filled email for the current user (`member-service.ts:212-214`), so the migration materially increases the PII exposure. This may be unacceptable for privacy/compliance and contradicts the owner-only management model.

**Required correction**

Narrow the policy to:

```sql
USING (
    private.is_store_owner(store_id)
    OR user_id = auth.uid()
)
```

Keep the owner roster working. If a coworker directory is a product requirement, expose a minimized view/RPC (display name + role only, no email, no user_id) rather than the base table.

**Verification**

Staff/manager/cashier direct `select * from store_members` must return only their own row after the fix; owner must see all rows for their store; cross-store must return none. Add these as staging tests.

---

### F-05 — Medium — The invitation token is generated and exposed but never validated

**Requirement:** Token generation, storage, expiry, replay protection.
**Locations:** `20261116:146` (token), `396-412` and `415-430` (rotation), `199-205` (SELECT exposure), `529-589` (accept).

**Evidence**

- `token UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE` is created and rotated on re-invite.
- `accept_store_invitation` never reads `token`. It authorizes by `p_invitation_id` + `private.member_current_email()`.
- `invite_store_member_by_email` returns `public.store_invitations`, so the owner receives the token.
- The invitee SELECT policy exposes the full row, including `token`, to the addressed email.
- No client code in `src/` references an invitation token (grep confirms).

**Impact**

The token provides no replay protection and no capability semantics. If a future client treats a token-bearing link as authorization, that link is not actually checked, so the security model would be misunderstood. Conversely, if the token is meant to be a bearer secret, storing it in plaintext and exposing it via `SELECT *` / the RPC return is not a hardened design. Replay protection currently comes from `status = 'pending'` + `FOR UPDATE` + the status update, which is sound for the UUID-based flow.

**Required correction**

Choose one:

- **Remove `token`** (simplest). The invitation UUID + verified email is the capability.
- **Implement token redemption explicitly:** store a hash (not the raw UUID), never expose it through SELECT, require it in a dedicated RPC, mark it single-use, bind it to the invitation + email + expiry, and use a generic landing page if it is delivered by email.

Do not describe the current token as a security control in documentation or UI.

**Verification**

If the token is removed, confirm no client/serializer depends on it. If it is implemented, add tests for wrong token, reused token, expired token, revoked token, and cross-invitation token.

---

### F-06 — Medium (High if confirmed) — Cascade-delete guard may block store or owner-account deletion

**Requirement:** Database lifecycle compatibility; rollback/deletion safety.
**Locations:** `20261116:280-314`; related FKs `schema.sql:24-31`, `20261111` store/owner FK verification, `20261116:139-145` (invitation FKs).

**Evidence**

```sql
CREATE OR REPLACE FUNCTION public.guard_store_membership_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM public.stores AS s
         WHERE s.id = OLD.store_id
           AND s.owner_id = OLD.user_id
    ) THEN
        RAISE EXCEPTION
            'Security Violation: the primary store owner cannot be removed'
            USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
END;
$$;
```

The trigger fires on direct deletes and on foreign-key cascades. Two lifecycle cases are not covered by the PGlite suite:

1. **Owner deletes the store.** The cascade from `stores` to `store_members` deletes the primary owner's membership. Whether the parent store row is still visible to the trigger's `EXISTS` query at that moment determines whether the delete succeeds or raises.
2. **Owner account deletion.** `auth.users` has cascading FKs to both `stores.owner_id` and `store_members.user_id` (verified in `schema.sql`/`20261111`). The order in which PostgreSQL fires those cascades is not controlled by this migration. If `store_members` is cascaded before `stores`, the guard sees the still-existing store and raises, blocking account deletion.

The trigger is `SECURITY INVOKER`, so its `EXISTS` query is also subject to the caller's RLS visibility of `stores`.

**Impact**

If confirmed, an owner cannot delete their store or their account without manual intervention, and the failure appears as a `42501` “primary store owner cannot be removed” error during an unrelated lifecycle operation. This is a serious operational regression, though not a privilege escalation.

**Required correction**

1. In staging, test: (a) owner deletes store, (b) admin deletes owner `auth.users` row, (c) admin deletes employee `auth.users` row, (d) owner deletes a non-owner membership directly.
2. If any lifecycle delete is blocked, replace the direct `BEFORE DELETE` check with a **deferred constraint trigger** that validates at commit: if the store still exists at commit, block; if the store was deleted in the same transaction, allow. Alternatively, change the account-deletion sequence to delete the store first, then the auth user, and document it.
3. Add regression tests for all four cases.
4. Keep the direct-delete protection; do not remove the guard without an equivalent control.

**Verification**

Capture the exact error and `pg_trigger_depth()`/cascade order in staging. Do not run account-deletion tests against production.

---

### F-07 — Medium — `CREATE TABLE IF NOT EXISTS` cannot reconcile a pre-existing incompatible table

**Requirement:** Deployment safety; compatibility with the existing schema.
**Locations:** `20261116:139-160`, `69-80`, preconditions `47-64`.

**Evidence**

`CREATE TABLE IF NOT EXISTS public.store_invitations` is a no-op if any table with that name exists. The migration then creates indexes, policies, and RPCs that assume the exact columns `token`, `status`, `accepted_at`, `accepted_by`, the inline CHECKs, and the normalized-email constraint. If the table pre-exists with a different shape (earlier draft, manual creation, branch deployment):

- Missing `token`/`status`/`accepted_by` → RPCs compile but fail at runtime.
- Missing CHECKs → mixed-case emails and invalid roles/statuses can enter.
- Duplicate pending rows → `SELECT ... FOR UPDATE` at `396-402` returns an arbitrary row; the later update may affect multiple rows.
- Duplicate `(store_id, lower(email))` pending rows → `CREATE UNIQUE INDEX` at `158-160` fails and aborts the transaction.
- Pre-existing nullable `status` → `ADD COLUMN IF NOT EXISTS` does nothing; the CHECK allows NULL, so `status` remains nullable despite the apparent `NOT NULL` intent.
- Pre-existing `email` with a different type → the normalization `UPDATE`/backfill can fail.

The precondition block checks only that `public.store_members`, `public.stores`, and `private.is_store_owner` exist. It does not validate column shapes, constraints, grants, or policy state. The “safe to re-run” claim at `20261116:38-39` is true for the same schema, not for a drifted one.

**Impact**

The migration can fail mid-transaction (safe rollback, but deployment blocked) or succeed while leaving a structurally weaker invitations table. The latter is more dangerous: the RPCs may work while constraints that prevent duplicate or malformed invitations are absent.

**Required correction**

1. Add explicit `ALTER TABLE public.store_invitations ADD COLUMN IF NOT EXISTS ...` for every expected column, with type/`NOT NULL`/default checks.
2. Add `DO` blocks that raise on duplicate pending invitations and on non-normalized emails before creating the unique index.
3. Add catalog assertions for the required constraints (`store_invitations_email_normalized`, role/status CHECKs, token UNIQUE, PK).
4. Keep `CREATE TABLE IF NOT EXISTS` for the fresh case, but do not rely on it for reconciliation.
5. Add a preflight report/query (Section 8.3) and require it to pass in staging.

**Verification**

Create a staging clone with a deliberately malformed `store_invitations` table (missing `token`, duplicate pending rows). Apply the migration. Expected: it fails with a clear, actionable error before creating dependent objects, not at first RPC call.

---

### F-08 — Medium — No rollback path; reverting the schema reopens self-removal or breaks the app

**Requirement:** Rollback implications.
**Locations:** `20261116:42` (`BEGIN`), `615` (`COMMIT`), `234-239` (policy replacement), `139-167` (new table).

**Evidence**

The migration is a single transaction, so a failed apply rolls back atomically. A successful apply is forward-only; there is no down migration, no archive table, and no documented app/schema compatibility window.

**Impact**

| Scenario | Effect |
|---|---|
| App rolled back, schema stays | Old self-leave path is blocked by the new delete policy (intended). Old UI ignores invitations; new columns are harmless. Self-service “leave store” is broken until the app is rolled forward. |
| Schema rolled back, app stays | The four RPCs disappear; `/members` fails. Dropping `store_invitations` loses invitation history. Recreating the old `OR user_id = auth.uid()` delete policy reopens self-removal. |
| Full restore from backup | Invitation data since the backup is lost; the old permissive policy returns unless the backup is post-`20261116`. |
| Failed migration | Transaction rolls back; locks/validation may still have consumed time; retry after fixing data. |

**Required correction**

1. Declare a forward-only policy for this migration; prefer a compensating migration over a schema rollback.
2. Write a rollback/compensation script that drops the new RPCs/table only after the app is rolled back, archives invitation rows if needed, and **never** recreates the permissive delete policy.
3. Document the app/DB compatibility matrix and a rollback rehearsal in staging.
4. Take a pre-migration backup/snapshot and record the restore procedure.

**Verification**

Rehearse app rollback with the schema applied, and schema rollback with the app rolled back, on a staging clone. Confirm no path recreates the self-delete policy.

---

### F-09 — Medium (functional, not a direct vulnerability) — No invitation delivery

**Requirement:** Invitation delivery limitations.
**Locations:** `20261116:492-520` (`my_store_invitations`); `src/lib/member-service.ts:396-414`.

**Evidence**

`inviteMember` calls the RPC and returns the invitation row. No email, SMS, push notification, or deep link is sent. The recipient only sees the invitation after signing in with the invited email and visiting `/members`; `my_store_invitations` filters by `private.member_current_email()`. If the recipient has no account, they cannot discover the invitation. The token is not used in any link (F-05).

**Impact**

The feature is effectively “pre-authorization by email,” not an invitation. Recipients may never learn they were invited. There is no resend/reminder, bounce handling, or delivery audit. This is a product/onboarding limitation, but it can create support and security confusion (“I invited them, why can they not see it?”).

**Required correction**

1. Implement server-side email delivery (Supabase Edge Function or transactional email provider). Never put a service-role key in the browser.
2. Send a generic link to `/members` (or a dedicated accept page). If a token link is used, implement F-05's hashed, single-use, expiring token and a generic landing page.
3. Add rate limiting and avoid disclosing whether an email is registered.
4. Document manual onboarding for recipients without accounts.

**Verification**

Send a test invitation to a controlled mailbox in staging. Verify the link, expiry, revocation, and that the email does not contain sensitive store data beyond what the recipient should see.

---

### F-10 — Low–Medium — Invoker guards depend on `stores` RLS, and trigger functions are not revoked

**Requirement:** RLS/trigger integrity; least privilege.
**Locations:** `20261116:244-314`; RPC grants `595-613`.

**Evidence**

Both guard functions are `SECURITY INVOKER` and query `public.stores`. The primary-owner check only works if the caller can see the store row under `stores_select_policy` (owner or member). Today the owner can, so owner-driven changes are guarded. But if `stores` RLS is narrowed, `FORCE ROW LEVEL SECURITY` is enabled, or the caller is a role without SELECT, `EXISTS` returns false and the guard silently allows changing/deleting the primary owner's membership. A security control that fails open when a policy changes is fragile.

The guard functions are in `public` and their default `EXECUTE` is not revoked. PostgREST should not expose trigger-returning functions as RPCs, but least privilege says revoke them explicitly, as the migration does for the four RPCs.

**Impact**

A future RLS hardening on `stores` could disable the primary-owner protection without any test failure. The trigger-function grant is low risk because trigger functions cannot be called as normal functions, but it is unnecessary exposure.

**Required correction**

1. Make the guards `SECURITY DEFINER` with `SET search_path = ''` and fully qualified names (they only read `stores`), so they do not depend on caller RLS. Add a test where the caller cannot SELECT `stores` and confirm the guard still blocks.
2. Add `REVOKE ALL ON FUNCTION public.guard_store_membership_update() FROM PUBLIC, anon, authenticated;` and the same for the delete guard.
3. Alternatively, enforce the primary-owner invariant with a deferred constraint trigger plus a partial unique index, reducing reliance on procedural checks.

**Verification**

In staging, revoke SELECT on `stores` from a test caller (or use a role that cannot see the store) and attempt to change/delete the primary owner membership. Expected: still blocked.

---

### F-11 — Low — No-argument acceptance joins the oldest matching invitation

**Requirement:** Replay/acceptance safety.
**Locations:** `20261116:529-531`, `548-557`.

**Evidence**

```sql
CREATE OR REPLACE FUNCTION public.accept_store_invitation(
    p_invitation_id UUID DEFAULT NULL
)
...
AND (p_invitation_id IS NULL OR i.id = p_invitation_id)
ORDER BY i.created_at ASC
LIMIT 1
```

The app always passes an ID (`member-service.ts:554-556`), but PostgREST exposes the no-arg form. If a user has invitations to multiple stores, omitting the ID silently accepts the oldest one.

**Impact**

A user can join an unintended store by an accidental no-arg call. The membership is still one they were invited to, so this is not a cross-tenant breach; it is an informed-consent/UX defect.

**Required correction**

Make `p_invitation_id` required (remove the default), or require an explicit confirmation when multiple invitations exist. Add a test for the no-arg form.

**Verification**

Call the RPC with no argument as a user with two invitations. Expected after fix: error requiring an ID. Before fix: oldest invitation accepted — record as a defect.

---

### F-12 — Low — `status = 'invited'` is not enforced anywhere

**Requirement:** Auth-model compatibility; status semantics.
**Locations:** `20261116:72-78`; `src/context/AuthContext.tsx:94-100`; `src/lib/member-service.ts:215`.

**Evidence**

The CHECK allows `active` and `invited`, but no RLS policy, helper (`is_store_member`, `has_store_role`), or `AuthContext` path filters on `status`. The accept path only inserts `active` (`571-575`), so `invited` is currently unused. `mapMember` displays it as invited.

**Impact**

If a future flow inserts `status = 'invited'`, that user still gets store access because membership is based on row existence, not status. The UI would show “invited” while the user has full access — a misleading state. Low today because no code creates it.

**Required correction**

Either remove `invited` from the constraint until a real pre-membership flow exists, or enforce status in `private.is_store_member`, `has_store_role`, `AuthContext`, and all store policies. Add tests for both states.

**Verification**

Insert an `invited` row via service role in staging. Confirm whether the user can access the store. Expected after fix: no access until accepted/activated.

---

### F-13 — Low — `store_members.email` normalization and staleness

**Requirement:** Data integrity; roster correctness.
**Locations:** `20261116:69-72`, `82-85`, `89-105`, `272-274`; `20261111:683-687`.

**Evidence**

- The migration normalizes existing emails (`82-85`) and backfills missing ones (`99-104`).
- The guard lowercases email only on **UPDATE** (`272-274`), not INSERT.
- There is no CHECK on `store_members.email` for normalized form.
- The owner has direct INSERT (`20261111:683-687`), so a mixed-case or blank email can be inserted.
- If a user changes their `auth.users.email`, `store_members.email` is not refreshed. The invite duplicate check reads both `m.email` and `u.email` (`20261116:377-383`), so matching still works, but the roster display can be stale.

**Impact**

Inconsistent display and future unique-constraint behavior; possible duplicate-looking rows. Low because the invite RPC normalizes and comparisons use `lower(btrim(...))`.

**Required correction**

1. Add `CHECK (email IS NULL OR email = lower(btrim(email)))` and a `BEFORE INSERT OR UPDATE` trigger (or extend the guard to INSERT) for normalization.
2. Decide whether to refresh `store_members.email` from `auth.users` on login or drop the duplicate column and join `auth.users` in the roster RPC/view.
3. Add tests for mixed-case insert, update, and auth-email change.

**Verification**

Insert a mixed-case email as owner via PostgREST. Expected after fix: rejected or normalized. Change the auth email in staging and verify the roster behavior is documented.

---

### F-14 — Low/Informational — Error oracle, audit-trail loss, and direct owner INSERT

**Requirement:** Auditability; invitation-only model.
**Locations:** `20261116:145` (`invited_by ON DELETE CASCADE`), `153` (`accepted_by ON DELETE SET NULL`), `458-478` (revoke lookup before ownership check); `20261111:683-687` (owner INSERT).

**Evidence and impact**

- **Error oracle:** `revoke_store_invitation` selects by ID/status first (`458-468`) and only then checks store ownership (`470-478`). A non-owner can distinguish “not found” (`P0002`) from “not owner” (`42501`) for a guessed UUID. Invitation UUIDs are random, so practical risk is low.
- **Audit trail:** `accepted_by` is set to `NULL` if the accepting user is deleted; `invited_by` cascades the invitation away if the inviter is deleted. The former loses who accepted; the latter loses history (mostly moot because owner deletion cascades the store).
- **Direct owner INSERT:** the owner can INSERT into `store_members` directly (`20261111:683-687`), bypassing the invitation UX, duplicate-email checks, and the “clients never write invitations” model. It is owner-authorized, so not privilege escalation, but it weakens the intended flow and can create rows with missing/odd metadata.

**Recommended correction**

1. Scope the revoke lookup by ownership in one query (`WHERE id = $1 AND store_id IN (owned stores)`), or return a uniform “not found” for unauthorized IDs.
2. Retain audit rows: use `ON DELETE SET NULL` plus a snapshot column (e.g., `accepted_by_email`), or remove the FK and keep the UUID.
3. Decide whether to revoke direct `INSERT` on `store_members` in favor of an RPC that enforces the invitation/membership rules. If direct insert is kept, add an INSERT trigger for normalization and owner checks.
4. Add an audit table for role changes/removals if the product requires accountability.

**Verification**

Attempt revoke with another store's invitation ID and with a random UUID; compare error codes. Delete an accepted user via the admin API in staging and inspect the invitation row. Attempt direct owner INSERT with a mixed-case email and missing display name.

---

### F-15 — Informational — PGlite coverage is necessary but not sufficient

**Requirement:** Do not treat simulated tests as production proof.
**Locations:** `tests/android/member-management-database.test.mjs:55-57` (`SET ROLE authenticated` + `request.jwt.claim.sub`), `102-106` (synthetic `auth.users`), `154-178` (static text assertions), `595-612` (self-removal), `771-787` (re-run `20261116`).

**Evidence**

The suite covers a lot: owner/non-owner RPC calls, cross-store denial, normalized invitations, revoke, accept, replay via status, self-removal, primary-owner guards, grants, and re-running `20261116` after data exists. That is valuable.

It does **not** cover:

- Real GoTrue email confirmation, JWT issuance, JWT claims, or banned/deleted users.
- Real PostgREST schema cache, function exposure, HTTP status codes, or `private` schema behavior.
- `auth.users` deletion cascades, store deletion, or FK trigger order.
- Stale/differently-named policies, re-running `schema.sql`/`20261111` after `20261116`, or a dirty production catalog.
- Concurrent accept/revoke/re-invite (beyond `FOR UPDATE` reasoning).
- Supabase project settings: confirmations, autoconfirm, exposed schemas, API grants, connection pooler behavior.
- The root `RLS_MIGRATION.sql` drift source.

The static test at `154-178` inspects only the migration text; it does not inspect `pg_policies` after the full chain.

**Impact**

A green PGlite run can coexist with F-01, F-02, F-04, and F-06. It must not be used as the production gate.

**Required correction**

Add L2 staging integration tests using the Supabase JS client with real user JWTs, the admin API for account deletion, and catalog queries for effective policies/grants. Keep the PGlite suite as a fast regression layer, not the security proof.

---

## 5. Compatibility assessment

### 5.1 With `public.store_members`

- Additive columns only (`email`, `display_name`, `status`), with defaults for existing rows. `UNIQUE(store_id, user_id)` is unchanged (`schema.sql:24-31`).
- The migration normalizes/backfills emails but does not delete or re-key rows.
- The delete policy becomes stricter (`20261116:234-239`); direct owner updates/deletes remain available and are still owner-gated by `store_members_update_policy` / the new delete policy.
- `AuthContext` reads only `store_id` and `role` for the caller (`AuthContext.tsx:94-100`); new columns do not break it. Ownership still takes precedence via `stores.owner_id` (`AuthContext.tsx:75-88`), so a missing/legacy owner membership row does not downgrade the owner.
- `member-service.ts` selects `*` for the owner directory and maps fields by name; new columns are harmless.

**Conclusion:** compatible, subject to F-04 (SELECT exposure) and F-07 (pre-existing shape).

### 5.2 With `public.stores`

- No change to `stores` policies, `owner_id`, or the ownership-transfer block. `stores_update_policy` still prevents changing `owner_id` (`schema.sql:568-571`; `20261111` stores policies).
- Invitations cascade on store deletion (`20261116:141`); memberships already cascade (`schema.sql:26`).
- F-06 is the only lifecycle risk.

**Conclusion:** compatible; verify deletion cascades in staging.

### 5.3 With `private.is_store_owner(uuid)`

- `20261116` does not redefine or replace it; it calls it in policies (`203, 212, 219, 239`) and uses the same `stores.owner_id = auth.uid()` semantics in the RPCs.
- The precondition block verifies the helper exists (`20261116:59-62`), which also implies `20261111` ran.
- `private.member_current_email()` follows the same `SECURITY DEFINER` + `search_path = ''` pattern (`20261116:172-182`).

**Conclusion:** compatible.

### 5.4 With the existing auth/membership model

- `UserRole` includes `owner`/`manager`/`cashier`/`staff`; the new columns do not change the role vocabulary.
- `isStoreOwner` still requires `user.role === 'owner'` and `store.owner_id === user.id` (`member-permissions.ts:63-71`), so a secondary `owner` label cannot manage the store.
- `canManageMembers` remains owner-only (`member-permissions.ts:73-78`).
- `memberRoleChangeDenial` / `memberRemovalDenial` block self-actions and `owner`-labelled rows (`member-permissions.ts:86-124`), which is the source of F-03.
- Existing purchases/inventory policies use `private.has_store_role` with `owner`/`manager`/`cashier` arrays (e.g., `20261115_purchases_module.sql:378-390`); removing `owner` from invitations does not affect the primary owner, whose authority comes from `is_store_owner`.

**Conclusion:** compatible, subject to F-03 and F-04.

---

## 6. Comparison with the production-hardened RLS migrations

| Control | `20261109_production_hardened_rls.sql` | `20261111_secure_rls_remediation.sql` | `20261116_member_management.sql` |
|---|---|---|---|
| Helper strategy | Recursive subqueries in policies (`56-61`, `84-92`) → infinite-recursion risk | `private.is_store_owner` / `is_store_member` / `has_store_role`, `SECURITY DEFINER`, `search_path=''` (`569-613`) | Reuses the private helpers; adds `private.member_current_email()` (`172-182`) |
| `store_members` SELECT | Owner or member via recursive subquery (`84-92`) | Owner or member via helper (`676-681`) | **Unchanged** — still member-wide; now includes email (F-04) |
| `store_members` INSERT | Owner via subquery (`95-99`) | Owner via helper (`683-687`) | Unchanged |
| `store_members` UPDATE | Owner via subquery (`102-109`) | Owner via helper (`689-696`) | Unchanged |
| `store_members` DELETE | Owner **or self** (`112-117`) | Owner **or self** (`698-703`) | Owner only (`234-239`) — but see F-01 |
| Policy cleanup | Drop by name (`38-52`) | Catalog-wide drop of all policies on the three tables (`505-518`) | Only drops `store_members_delete_policy` (`234-235`) — **F-01** |
| Table grants | Not addressed (defaults) | Revoke ALL from anon/authenticated; grant DML to authenticated; service_role full (`793-802`) | Invitations: revoke ALL; grant SELECT to authenticated; service_role full (`222-225`) |
| Invitations | None | None | New table + four RPCs (`139-225`, `322-613`) |
| Anonymous denial | RLS + defaults, no explicit grant hardening | Explicit revoke (`793-802`) | Explicit revoke on invitations (`222-224`); RPC grants authenticated-only (`595-613`) |

**Key comparison conclusions**

1. `20261116` correctly builds on `20261111` rather than reverting to the recursive `20261109` policies. No recursion is reintroduced.
2. `20261116` is stricter than both baselines on membership deletion, which is the intended security improvement.
3. `20261116` is weaker than `20261111` on **policy reconciliation**: `20261111` drops all policies on the three tables; `20261116` replaces one named policy. This is the root of F-01.
4. `20261116` does not weaken `stores` or `inventory_items`; the change surface is limited to `store_members` plus the new invitations table.

---

## 7. Threat model and out of scope

**Actors considered:** anonymous internet user; authenticated staff/manager/cashier; store owner; owner of a different store; a user with a valid session but no membership; a malicious/curious employee using PostgREST directly.

**Out of scope:** Supabase platform compromise; leaked `service_role` key; email provider compromise; device compromise; XSS/CSRF in the app; inventory/purchases RLS beyond the interaction with role labels; denial-of-service at the network layer.

**Trust assumptions:** Supabase Auth issues correct JWTs; `auth.uid()` reflects the JWT subject; RLS is enabled and the API exposes only the intended schemas; the migration is applied by a trusted operator.

---

## 8. Staging deployment prerequisites

**Do not apply this migration to production.** The following must be completed in a dedicated, non-production Supabase project.

### 8.1 Project and access

- [ ] Create/confirm a dedicated staging Supabase project with no production data.
- [ ] Record the project ref, Postgres version, GoTrue version, and PostgREST version.
- [ ] Confirm the exposed schemas are only `public` (and `graphql_public` if used); `private` must not be exposed.
- [ ] Confirm the staging client uses only the anon/publishable key; no `service_role` key in the browser bundle or environment.
- [ ] Take a baseline snapshot/backup before applying anything.
- [ ] Obtain explicit approval for staging changes; this review does not authorize production.

### 8.2 Apply order

For a **fresh** staging database:

1. `supabase/schema.sql`
2. `supabase/migrations/20261111_secure_rls_remediation.sql`
3. `supabase/migrations/20261116_member_management.sql`

For an **existing** staging clone:

1. Do **not** run `schema.sql` (it recreates baseline policies).
2. Confirm `20261111` is applied and the `private` helpers exist.
3. Apply `20261116`.
4. Record checksums/versions of each file.

Do not run root `RLS_MIGRATION.sql` after `20261116`; it contains the permissive delete policy at `RLS_MIGRATION.sql:698-703`.

### 8.3 Preflight checks (read-only; run in staging only)

> This review did not execute these queries. They are provided for the staging operator.

```sql
-- 1. Effective policies on store_members
SELECT policyname, cmd, roles, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public' AND tablename = 'store_members'
ORDER BY cmd, policyname;

-- 2. Any DELETE policy that still allows self-removal
SELECT policyname, qual
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename = 'store_members'
  AND cmd = 'DELETE';

-- 3. Table grants (anon must have none; authenticated DML only; no TRUNCATE)
SELECT grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('stores', 'store_members', 'store_invitations')
ORDER BY table_name, grantee, privilege_type;

-- 4. Function security and ACLs
SELECT n.nspname, p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       p.prosecdef, p.proconfig, p.proacl
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'private')
  AND p.proname IN (
    'invite_store_member_by_email', 'revoke_store_invitation',
    'my_store_invitations', 'accept_store_invitation',
    'member_current_email', 'guard_store_membership_update',
    'guard_store_membership_delete'
  )
ORDER BY n.nspname, p.proname;

-- 5. Duplicate pending invitations (run after the table exists)
SELECT store_id, lower(btrim(email)) AS email, count(*)
FROM public.store_invitations
WHERE status = 'pending'
GROUP BY 1, 2
HAVING count(*) > 1;

-- 6. Multiple owner-labelled rows per store
SELECT store_id,
       count(*) FILTER (WHERE role = 'owner') AS owner_rows,
       count(*) AS total_rows
FROM public.store_members
GROUP BY store_id
HAVING count(*) FILTER (WHERE role = 'owner') > 1;

-- 7. Primary owner missing a membership row
SELECT s.id AS store_id
FROM public.stores AS s
LEFT JOIN public.store_members AS m
  ON m.store_id = s.id AND m.user_id = s.owner_id
WHERE m.id IS NULL;

-- 8. Existing store_invitations shape (if the table already exists)
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'store_invitations'
ORDER BY ordinal_position;
```

### 8.4 Data preflight

- [ ] No duplicate `(store_id, lower(email))` pending invitations.
- [ ] No `store_members` row with an invalid/missing `store_id` or `user_id`.
- [ ] No `store_members` row with a role outside `owner`/`manager`/`cashier`/`staff`.
- [ ] No orphaned `store_members` rows (FK validation will fail otherwise).
- [ ] No pre-existing `store_invitations` table with an incompatible shape.
- [ ] No multiple `owner`-labelled rows per store (F-03); decide how to repair before applying.
- [ ] Every store has a primary owner membership row, or the app's ownership fallback is verified.

### 8.5 Post-apply checks

- [ ] `store_invitations` has RLS enabled; only SELECT granted to `authenticated`; `anon` has no privileges.
- [ ] All four RPCs are `SECURITY DEFINER`, `proconfig` contains `search_path=`, and `EXECUTE` is granted only to `authenticated`.
- [ ] `private.member_current_email` is not callable through PostgREST; `private` is not an exposed schema.
- [ ] `store_members` DELETE has exactly one policy and its `qual` is owner-only.
- [ ] No `authenticated` `TRUNCATE` privilege on `stores`, `store_members`, or `store_invitations`.
- [ ] `anon` direct table access is denied (401/403/empty as appropriate).
- [ ] The app's `/members` owner path and staff access-denied path both work.

### 8.6 Lock and timing

- [ ] Measure `ALTER TABLE ... ADD COLUMN` / `ADD CONSTRAINT` / `VALIDATE CONSTRAINT` lock time on a production-sized clone.
- [ ] Set a `lock_timeout` for the migration session and have a retry plan.
- [ ] Apply in a maintenance window; do not run during peak writes.
- [ ] Confirm the transaction (`BEGIN` at `42`, `COMMIT` at `615`) completes or rolls back cleanly.

---

## 9. Authenticated testing checklist

Use real Supabase Auth users with distinct, controlled mailboxes. Do not use production accounts or real customer emails.

### 9.1 Owner

- [ ] Sign in as the primary owner; `/members` loads the roster and pending invitations.
- [ ] Invite a manager: row created; email normalized; role `manager`; `expires_at` ≈ 7 days; one pending row.
- [ ] Re-invite the same email as cashier: same row reused; role updated; expiry extended; token rotated; still one pending row.
- [ ] Invite an existing member: rejected (`23505`).
- [ ] Invite the primary owner's email: rejected (`23505`).
- [ ] Invite an invalid email / invalid role: rejected (`22023`).
- [ ] Invite to a store the caller does not own: rejected (`42501`).
- [ ] List invitations: only the caller's store; no other store's invitations.
- [ ] Revoke a pending invitation: status `revoked`; invitee inbox no longer shows it; accept fails.
- [ ] Change a member's role (manager ↔ cashier ↔ staff): applied; target sees the new role after refresh/sign-in.
- [ ] Attempt to change the primary owner's role: blocked by the trigger and UI.
- [ ] Attempt to remove the primary owner: blocked by the trigger and UI.
- [ ] Remove a non-owner member: deleted; that user loses access on the next request.
- [ ] Attempt self-removal: blocked by UI; DB trigger blocks the primary owner's row.
- [ ] Attempt to invite/promote to `owner`: **current behavior is allowed** (F-03); expected after fix: rejected.
- [ ] Direct `store_invitations` INSERT/UPDATE/DELETE via PostgREST: denied (SELECT-only grant); writes must use RPCs.
- [ ] Cross-store: cannot read/revoke store B invitations; cannot update/delete store B members.
- [ ] Store deletion: delete the store; memberships and invitations cascade; no trigger exception (F-06).
- [ ] Owner account deletion via admin API: verify cascade behavior (F-06); do not run in production.
- [ ] Verify `auth.users` email confirmation is required for acceptance (F-02) or that the DB check rejects unconfirmed users.

### 9.2 Manager

- [ ] `/members` shows the access-denied view, not the roster.
- [ ] Direct `select * from store_members` via PostgREST: **currently returns the full roster** (F-04); expected after fix: only the caller's own row.
- [ ] Call `invite_store_member_by_email`: denied (`42501`).
- [ ] Call `revoke_store_invitation`: denied (`42501`).
- [ ] Direct `UPDATE store_members SET role = ...`: zero rows / denied.
- [ ] Direct `DELETE store_members`: zero rows / denied.
- [ ] Attempt self-removal: denied.
- [ ] Attempt to accept an invitation not addressed to the manager's email: `P0002` / denied.
- [ ] Existing manager functions (inventory/purchases) still work; role label `manager` still grants the documented access.
- [ ] Cross-store: no access to store B's roster, invitations, or member writes.

### 9.3 Cashier

- [ ] Same member-management denials as manager (invite, revoke, role change, removal).
- [ ] Roster read: **currently full roster** (F-04); expected after fix: own row only.
- [ ] Cannot remove self.
- [ ] Cannot accept an invitation addressed to another email.
- [ ] Can accept an invitation addressed to the cashier's own email; membership becomes active with the invited role.
- [ ] Cashier features (sales/purchases as documented) still work.
- [ ] Cross-store: no access to store B.

### 9.4 Staff

- [ ] Same member-management denials as manager/cashier.
- [ ] Cannot self-remove; UI shows the “ask the owner” message.
- [ ] Can accept an invitation addressed to the staff member's email; membership becomes active with the invited role.
- [ ] Accept twice: second call fails (status no longer `pending`).
- [ ] Accept after revoke: fails.
- [ ] Accept after expiry: fails.
- [ ] `my_store_invitations` returns only the caller's own pending/unexpired invitations.
- [ ] Cannot read another store's data or roster.
- [ ] Existing staff features still work.

### 9.5 Anonymous

- [ ] `select * from store_members` / `store_invitations`: denied (no table privileges; RLS not reached).
- [ ] All four RPCs: denied (401/permission denied).
- [ ] `private` functions: not reachable through PostgREST; `private` not in exposed schemas.
- [ ] `anon` has no `TRUNCATE` on any of the three tables.
- [ ] Auth endpoints still behave normally.

### 9.6 Cross-store isolation

- [ ] Owner A cannot invite to store B; owner B cannot invite to store A.
- [ ] Owner A cannot revoke store B's invitation even with its UUID.
- [ ] Owner A cannot update/delete store B's memberships.
- [ ] Invitee A (email A) cannot accept an invitation addressed to email B.
- [ ] Invitee A cannot see store B's invitations in `my_store_invitations`.
- [ ] RLS on `stores` and `inventory_items` remains unchanged; cross-store data is not exposed through the new objects.

### 9.7 Concurrency and replay

- [ ] Two simultaneous accepts of the same invitation: one succeeds, the other gets “not found/expired.”
- [ ] Accept vs revoke: one wins; the final state is consistent (accepted or revoked, not both).
- [ ] Two simultaneous invites for the same email: one pending row; both calls return a consistent role/expiry.
- [ ] Owner removes a member while that member accepts an invitation: document the observed outcome; ideally the invitation should not be marked accepted without a membership.
- [ ] Re-invite after acceptance: new invitation allowed (the old one is no longer pending).
- [ ] Re-invite after revocation: new invitation allowed.

### 9.8 Auth configuration

- [ ] Record whether “Confirm email” is enabled in staging.
- [ ] With confirmations **on**: an unconfirmed user cannot sign in or accept.
- [ ] With confirmations **off** (dedicated project only): prove F-02 by signing up with the invited address and accepting; then apply the fix and prove denial.
- [ ] Verify the email-change flow requires confirmation of the new address.
- [ ] Verify banned/deleted users cannot accept.
- [ ] Verify JWT expiry/refresh does not change the membership identity.

---

## 10. Rollback implications

| Scenario | What happens | Acceptable? | Required action |
|---|---|---|---|
| Migration fails mid-transaction | `BEGIN`/`COMMIT` rolls back; no partial objects | Yes | Fix the data/preflight issue and retry. Capture the error and lock time. |
| App rolled back, schema stays | Old “leave store” is blocked (intended); old UI ignores invitations; new columns harmless | Short-term only | Document the behavior; roll the app forward or add a scoped self-leave RPC if product requires it. |
| Schema rolled back, app stays | RPCs disappear; `/members` fails; invitation data may be dropped | No | Prefer a compensating migration; do not drop objects while the app depends on them. |
| Restore from a pre-migration backup | Invitation data since the backup is lost; the old permissive delete policy returns | No, unless re-migrated | After restore, re-apply the hardened policy (not `schema.sql` alone) and verify F-01. |
| Full rollback including policy | Recreates `OR user_id = auth.uid()` | **No** | Never restore the permissive policy. If a rollback must restore the old policy, treat it as a security exception with explicit approval and compensating monitoring. |

**Rollback prerequisites**

- [ ] Pre-migration backup/snapshot and a tested restore procedure.
- [ ] A compensating migration that drops the new RPCs/table only after the app is rolled back.
- [ ] Invitation data archived if the table is dropped.
- [ ] A policy-catalog check after any restore/reapply.
- [ ] A documented app/schema compatibility matrix.

---

## 11. Invitation delivery limitations

1. **No outbound message.** The migration and client do not send email. `inviteMember` returns the row; the recipient must already have an account and visit `/members` to see `my_store_invitations`.
2. **No account-creation path.** A recipient without an account cannot discover the invitation; they must sign up with the exact invited email and confirm it.
3. **No deep link or token URL.** The token is unused (F-05); there is no “click to accept” flow.
4. **No resend, reminder, bounce handling, or delivery audit.**
5. **No rate limiting.** An owner could create many invitations; the partial unique index limits duplicates per store/email, not volume.
6. **No email-change handling.** If the invitee changes their email before accepting, the invitation no longer matches; the owner must re-invite.
7. **Naming.** Calling this an “invitation” overstates the current behavior; it is closer to “pre-authorize an email.” Document this for support and product.

**Recommendation:** implement server-side email delivery with a generic `/members` link; if a token link is desired, implement F-05's hashed, single-use, expiring token and a generic landing page. Do not put store data or the raw token in a URL that can leak via referrer/logs.

---

## 12. Sign-off conditions

Production approval is **withheld** until:

1. **F-01** is fixed and a regression test proves that re-running `schema.sql`/`20261111` (or any baseline) cannot restore employee self-removal. This is the highest-priority blocker.
2. **F-02** is enforced in the database (`email_confirmed_at` check) **or** the project formally guarantees email confirmations are enabled, with a staging test that proves the denial and a documented configuration control. The database check is strongly preferred.
3. **F-03** is resolved: `owner` is not assignable, the DB prevents a second owner row, and the UI identifies the primary owner by `stores.owner_id` only.
4. **F-04** is decided: narrow SELECT to owner-or-self, or formally accept coworker email disclosure with a documented privacy rationale.
5. **F-06** is verified in staging (store deletion, owner account deletion, employee account deletion). If blocked, fix the trigger or the deletion sequence before production.
6. **F-07** preflight passes; no incompatible pre-existing `store_invitations` table.
7. **F-08** rollback/compensation is documented and rehearsed.
8. The Section 9 checklist is completed for Owner, Manager, Cashier, Staff, Anonymous, cross-store, concurrency, and auth configuration.
9. The production deployment has a backup, a maintenance window, a lock-timeout plan, and a named rollback owner.

If the team accepts any residual risk, record the finding ID, the rationale, the compensating control, the approver, and the expiry date in the deployment ticket.

---

## Appendix A — PGlite coverage vs. required staging evidence

| Area | PGlite coverage | Staging evidence required |
|---|---|---|
| Owner/non-owner RPC authorization | Yes (`tests/...:351-418`) | Real JWT + PostgREST |
| Cross-store isolation | Yes (`466-549`, `699-737`) | Real JWT + PostgREST |
| Invitation normalization/unique pending | Yes (`315-350`) | Real DB + catalog |
| Revoke/accept/replay | Yes (`466-591`) | Real GoTrue session + concurrency |
| Self-removal/primary-owner guards | Yes (`595-675`) | Real JWT + cascade |
| Grants/anon RPC denial | Partial (`282-311`) | Real `anon` key + table/RPC HTTP tests |
| `SECURITY DEFINER` search_path | Static (`219-225`) | Catalog `proconfig` + PostgREST behavior |
| Email confirmation | **No** (fixture lacks the column) | Confirmations on/off tests |
| Store deletion / account deletion cascades | **No** | Admin API + FK order test |
| Stale/differently-named policies | **No** | `pg_policies` after re-run |
| `private` schema exposure/USAGE | **No** | Dashboard + PostgREST probe |
| PostgREST schema cache/function list | **No** | HTTP/RPC probes |
| Concurrency | **No** | Parallel accept/revoke/invite tests |
| Rollback | **No** | Clone rehearsal |

---

## Appendix B — File and line index

| File | Key lines | Used for |
|---|---|---|
| `supabase/migrations/20261116_member_management.sql` | `42`, `47-64`, `69-80`, `82-85`, `89-134`, `139-160`, `172-187`, `195-225`, `234-239`, `244-278`, `280-314`, `322-436`, `441-484`, `492-520`, `529-589`, `595-613`, `615` | Primary audit target |
| `supabase/migrations/20261111_secure_rls_remediation.sql` | `505-518`, `569-613`, `624-626`, `676-703`, `793-802` | Baseline policies/grants; F-01 |
| `supabase/schema.sql` | `24-31`, `453-478`, `495-508`, `557-599`, `661-670`, `672` | Fresh-install policies; F-01, F-06 |
| `supabase/migrations/20261109_production_hardened_rls.sql` | `38-52`, `56-61`, `84-117` | Recursive/self-delete comparison |
| `RLS_MIGRATION.sql` (root, untracked) | `698-703` | Drift source; F-01 |
| `src/lib/member-service.ts` | `240-259`, `340-359`, `368-414`, `417-505`, `507-560` | Client call paths; F-03, F-04, F-09 |
| `src/lib/member-permissions.ts` | `63-78`, `86-124` | Owner/primary-owner UI rules; F-03 |
| `src/components/members/MemberManagement.tsx` | `59`, `114-120`, `174-192`, `665-670`, `741`, `1017` | Role options and primary-owner display; F-03 |
| `src/context/AuthContext.tsx` | `70-88`, `94-117` | Ownership precedence and own-row lookup |
| `tests/android/member-management-database.test.mjs` | `55-57`, `102-106`, `154-178`, `595-612`, `771-787` | Simulated coverage and gaps; F-15 |
| `.env.example` | `2` | No service-role key in client |

---

**End of review.** No SQL was executed and no production or staging Supabase project was contacted. The migration remains staged and unapplied. The only file added by this review is this report.
