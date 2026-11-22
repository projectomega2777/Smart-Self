# KiranaAssist — Member Management & Login UI Report

**Project:** KiranaAssist (Next.js 14 static export + Supabase + Capacitor)
**Supabase Project:** `https://upnyfzqdrbshmewceuyj.supabase.co`
**Date:** 2026-11-16
**Status:** Implemented and verified locally. Database migration is **staged and not applied**.
**Production impact:** None. No production schema, data, or deployment was modified.

---

## Executive Summary

Two changes were completed in the working tree:

1. **Forced-login defect fixed.** Authenticated users were occasionally redirected to `/auth?next=%2F` even though a valid Supabase session existed. The cause was a synthetic 6-second timeout in `AuthContext` that resolved as a null session and was treated as a sign-out. Session restoration now distinguishes a persisted token, a definitively expired session, and an indeterminate check. Indeterminate checks show a retryable recovery card; only confirmed expiry redirects with `?reason=expired`.
2. **Dedicated Owner Portal member management added.** `/members` now provides an owner-only roster with search and filters, email invitations, role changes, removal confirmation, pending-invitation management, and invitation acceptance. Authorization is enforced in PostgreSQL by RLS and owner-scoped `SECURITY DEFINER` RPCs; the client never decides access on its own.

The login screen was also redesigned with a forest-green brand panel, responsive mobile layout, Light/Dark themes, accessible form controls, validation, loading/error states, and English/Hindi copy. Member controls were removed from Settings.

**Verification:** `npm test` passes **123/123**, `npx tsc --noEmit` is clean, and a production export build completes all 22 routes. The member database behaviour is covered by a PGlite migration/RLS/RPC suite, and the UI was manually checked at 390 px and desktop widths in both themes using mocked local sessions only.

The only blocked item is live invitation/member testing against the Supabase project. That requires review and approval to apply the staged migration in staging and then production.

---

## 1. Scope and Completion Status

| Requirement | Status | Evidence |
|---|---|---|
| Improve `/auth` hierarchy and spacing | Done | Two-panel brand/form layout; mobile single-column layout |
| Forest-green brand, Light/Dark themes | Done | `#14532D` primary, `#F6F7F4` canvas, explicit dark variants |
| Responsive mobile and desktop | Done | Checked at 390 px and desktop; no horizontal overflow |
| Labels, validation, loading and error states | Done | Label/input associations, inline validation, `role="alert"`, submit spinner |
| Keep email/password and configured Google auth | Done | Existing `signInWithEmail` / `signInWithGoogle` flows retained |
| No demo credentials | Done | No credential hints or demo account paths on the page |
| Fix authenticated redirect to `/auth?next=%2F` | Done | Session recovery state machine in `AuthContext` and `AuthGate` |
| Owner Portal “Member Management” nav entry | Done | Sidebar entry gated to strict store owners; portal link |
| Dedicated `/members` route | Done | `src/app/members/page.tsx` |
| Member list with name, email, role, status | Done | Owner roster with badges and role selectors |
| Invite by email | Done | Invite modal + `invite_store_member_by_email` RPC |
| Roles Owner/Manager/Cashier/Staff | Done | Assignable role list and database constraint |
| Change roles and remove with confirmation | Done | Role selector + `ConfirmDialog` |
| Invitation/member status | Done | Pending, active, invited, accepted, revoked, expired states |
| Search and filter | Done | Text search plus role and status filters |
| Responsive and bilingual | Done | Mobile-first layout; 90 member keys in English and Hindi |
| Only Owners manage members | Done | RLS + RPC checks against `stores.owner_id`; UI gate is advisory only |
| Prevent employees removing their own membership | Done | Replaced permissive delete policy; added guard triggers |
| Preserve store isolation | Done | Tenant-scoped RLS, RPC store checks, cross-store tests |
| Never expose service-role credentials | Done | Anonymous/publishable key only; no service-role reference in client |
| Do not weaken existing policies | Done | Additive changes plus one deliberate delete-policy tightening |
| Remove member controls from Settings | Done | Settings now contains Account, Store, Preferences, Data, App Info only |
| Preserve Dashboard, Inventory, Purchases, sync, themes, auth persistence | Preserved | No layout or data-path redesign outside auth/members |
| TypeScript, tests, production build | Passed | 123/123 tests; clean `tsc`; 22-route export build |
| Report | Done | This document |
| No production changes without approval | Respected | Migration is staged; no remote writes |

---

## 2. Forced-Login Root Cause and Fix

### 2.1 Symptom

A signed-in user opening the app could be sent to:

```
/auth?next=%2F
```

The persisted Supabase session was still present, so signing in again was unnecessary and confusing. The redirect also occurred on slow connections or immediately after app resume.

### 2.2 Root Cause

The previous `AuthContext` wrapped `supabase.auth.getSession()` in a synthetic timeout:

```ts
// Previous behaviour (conceptual)
const timeout = new Promise<{ session: null }>((resolve) =>
  setTimeout(() => resolve({ session: null }), 6000)
);

const result = await Promise.race([supabase.auth.getSession(), timeout]);
await applySession(result.session); // null on timeout
```

A timeout therefore had the same shape as a successful check that returned no session. `applySession(null)` cleared the user, `AuthGate` observed `isAuthenticated === false`, and it redirected to `/auth`. The persisted token was never consulted, and no forced refresh was attempted.

This was a **lossy state model**, not a Supabase session bug. The session was usually valid; the application incorrectly interpreted “not answered yet” as “signed out.”

### 2.3 Session States

Session restoration now uses three outcomes:

| Outcome | Condition | UI behaviour |
|---|---|---|
| **Authenticated** | `getSession()` or `refreshSession()` returns a session | Apply the user and continue to the requested route |
| **Definitively expired** | Supabase returns a terminal auth error (invalid/revoked refresh token, session not found, etc.) | Clear the user and redirect to `/auth?...&reason=expired` |
| **Indeterminate** | Timeout, network failure, or aborted request while a token is still persisted | Do **not** redirect. Show a retryable session-recovery card; retry automatically when the browser comes online |
| **No session** | No token persisted and a clean empty result | Normal sign-in screen; no expiry notice |

### 2.4 Implementation

**New helper module:** `src/lib/auth-session.ts`

- `AUTH_SESSION_TIMEOUT_MS = 8000`.
- `hasPersistedSupabaseSession()` scans `localStorage` for `sb-<ref>-auth-token` and chunked variants, and requires a non-empty access token or refresh token. Empty tokens, `null`, `{}`, and unrelated storage keys are rejected.
- `withAuthTimeout()` **rejects** with `AuthSessionTimeoutError` on timeout. It never resolves with a fake null session.
- `isDefinitiveAuthFailure()` distinguishes terminal auth errors from transient network/timeouts.
- `shouldAttemptSessionRecovery()` requires both a persisted token and a non-definitive error.
- `safeInternalNextPath()` only allows same-origin application paths, rejects `//`, backslashes, control characters, and `/auth` loops.

**Auth provider:** `src/context/AuthContext.tsx`

1. Read `hasPersistedSupabaseSession()` before checking the session.
2. Call `getSession()` under `withAuthTimeout`.
3. If a session is returned, apply it and clear recovery/expiry notices.
4. If `getSession()` errors or returns empty while a token is persisted, force one `refreshSession()`.
5. If the refresh succeeds, apply the new session.
6. If the refresh is indeterminate, set `isSessionRecoveryRequired` and keep the user on the protected route with a retry card.
7. If the refresh is definitively expired, clear the session and mark `sessionExpired`.
8. If no token was persisted, take the normal unauthenticated path.

Additional safeguards:

- `hadAuthenticatedSessionRef` ensures the expiry notice is only shown for a session the app actually had.
- `manualSignOutRef` prevents a deliberate logout from showing “session expired.”
- `applySession()` uses a request-id counter so a slow profile lookup cannot overwrite a newer auth result.
- Profile enrichment failure falls back to a least-privilege `staff` display profile; it never restores a demo identity.
- The role shown in the UI is derived from `stores.owner_id` first, then the user's `store_members` row, then `staff`. It is informational only; RLS remains authoritative.
- The recovery state retries on the browser `online` event, not on a redirect loop.

**Route guard:** `src/components/AuthGate.tsx`

- Public routes: `/auth`, `/privacy`, `/account/delete`.
- If `isSessionRecoveryRequired`, render `AuthTimeoutRecovery` with **Retry** and **Go to sign in** actions. No redirect.
- If unauthenticated and not loading, redirect to `/auth?next=<path>` and append `reason=expired` only when expiry was confirmed.
- If Supabase is not configured, show a configuration card instead of redirecting.

**Safe post-login destination:** `/auth` reads `next` through `safeInternalNextPath()` and only auto-redirects when the path is not `/`. A user who lands on `/auth?next=%2F` while still authenticated sees the account view rather than the login form.

### 2.5 Regression Contract

`tests/android/auth-session.test.mjs` covers:

- Token-key recognition without matching unrelated `localStorage` keys.
- A persisted session surviving slow or failed validation.
- Only confirmed expiry being treated as definitive.
- Persisted token plus transient error requesting recovery.
- Timeout helper distinguishing resolution from timeout.
- Post-login redirects remaining inside the application.

---

## 3. Login UI Redesign

### 3.1 Layout

- **Desktop (`lg+`):** two-column layout with a forest-green brand panel and the form on a warm off-white canvas.
- **Mobile/tablet:** single-column form with compact brand lockup, back link, and language toggle.
- The brand panel includes the KiranaAssist lockup, Hindi descriptor, feature highlights (secure access, team management, multi-branch), and a footer note.
- The auth page intentionally renders **without** the global header and bottom navigation. The page owns its branding and controls, which removes duplicate chrome and narrow-phone overflow.

### 3.2 Form and States

- Email and password fields have visible labels, icons, `autoComplete`, `inputMode`, and a password visibility toggle.
- Client-side validation covers missing email, invalid email, and missing password before any network call.
- Submitting shows a spinner and “Signing in…” while disabling the action.
- Errors render in a `role="alert"` block linked through `aria-describedby`; editing a field clears the previous error.
- An unconfigured Supabase project shows a configuration notice and disables submit/Google actions.
- The Google button uses the existing configured OAuth flow and keeps its official multicolour mark.
- No demo credentials, fake OTP path, or hardcoded account is present.

### 3.3 Authenticated Account View

When a valid session exists, `/auth` no longer shows the login form. It renders:

- User identity, role badge, email/phone, and auth provider.
- A “Continue to app” action using the safe `next` path.
- Branch/store switcher.
- Collapsible store-profile editor (name, branch, address, UPI).
- Logout action.

This means an authenticated user who reaches `/auth` can proceed without re-entering credentials.

### 3.4 Themes, Responsiveness, and Language

- Light theme uses forest green `#14532D`, emerald accents, and `#F6F7F4` canvas.
- Dark theme uses slate-950/900 surfaces with emerald accents; fields, alerts, and cards all have dark variants.
- Touch targets are at least 40–50 px on primary controls.
- English/Hindi toggle is available on the auth screen itself.
- Global header language controls are hidden below the `sm` breakpoint to avoid mobile overflow; the auth page keeps its own compact toggle.

### 3.5 Localization

- New auth keys cover titles, subtitles, labels, validation, provider states, recovery, expiry, and account-view actions.
- New `members` dictionary contains **90 keys in both** `src/locales/en.ts` and `src/locales/hi.ts`.
- Locale parity is enforced by `tests/android/member-management.test.mjs`.

---

## 4. Member Management

### 4.1 Route and Navigation

- Route: `src/app/members/page.tsx`.
- Client shell treats `/members` as a portal layout: `DualModeHeader` plus `AuthGate`, no bottom mobile navigation.
- Sidebar entry: **Member Management** with `ownerOnly: true` and `storeOwnerOnly: true`.
- Portal quick link added alongside the existing owner controls.
- Direct URL access is still checked by the page: non-owners receive an access-denied view, and unauthenticated users are redirected by `AuthGate` to `/auth?next=%2Fmembers`.

### 4.2 Owner Experience

The owner sees:

- **Team roster** with avatar initial, display name, email, role badge/selector, and active/invited status.
- **Search** across name, email, phone, role, and status.
- **Role filter** (All, Owner, Manager, Cashier, Staff).
- **Status filter** (All, Active, Invited).
- **Member count** badge and refresh action.
- **Invite** modal with email validation and role selection (default Cashier).
- **Role changes** through an inline selector; the primary owner and the current user cannot be changed.
- **Remove** action with a confirmation dialog; the primary owner and the current user cannot be removed.
- **Pending invitations** list with email, intended role, expiry date, status, and cancel action.
- **Loading skeletons**, empty states, no-match states, and a retryable error panel.
- A dedicated **setup-required** state when the database reports missing tables/functions.

### 4.3 Non-Owner and Invitation States

- Authenticated non-owner: “Owner access required” card explaining that only the primary owner manages members. Employees are told they cannot remove their own membership.
- Unauthenticated: sign-in prompt; routing is handled by `AuthGate`.
- Any authenticated user with a pending invitation sees **Your invitations** with store name, role, inviter name, expiry, and an **Accept invitation** action.
- Invitation acceptance adds the invited `(store_id, auth.uid())` membership and does **not** demote an existing membership in another store.

### 4.4 Client Permission Rules

`src/lib/member-permissions.ts`:

- `isStoreOwner()` requires `role === 'owner'` **and** a matching `store.owner_id` when present.
- `canManageMembers()` is exactly the owner check.
- `resolveMemberStoreId()` uses the active store UUID, falls back to the signed-in account's `store_id`, and otherwise returns `null` (no fake roster).
- `memberRoleChangeDenial()` rejects non-owners, invalid roles, the primary owner, and self-changes.
- `memberRemovalDenial()` rejects non-owners, the primary owner, and self-removal.
- `normalizeMemberRole()` defaults unknown values to least-privilege `staff`.
- `filterMembers()` is case-insensitive across name/email/phone/role/status.
- `invitationDisplayStatus()` converts an expired pending invitation to `expired`.

These checks decide what the UI may offer. They are deliberately not the authorization boundary.

### 4.5 Backend Security Model

The authoritative rule is:

```sql
public.stores.owner_id = auth.uid()
```

A `store_members.role = 'owner'` label does **not** grant member-management authority. This matches the existing `private.is_store_owner(uuid)` helper.

**Invitation reads**

- Owners can read invitations for their store.
- An invitee can read an invitation addressed to their own authenticated email.
- All other rows are hidden by RLS.

**Invitation writes**

- Clients have `SELECT` only on `store_invitations`.
- Create, revoke, and accept go through owner/identity-checked RPCs.
- No client `INSERT`, `UPDATE`, or `DELETE` grant exists for the table.

**RPCs** (all `SECURITY DEFINER`, `SET search_path = ''`, authenticated-only):

| RPC | Rule |
|---|---|
| `invite_store_member_by_email(store, email, role)` | Caller must own the store; validates email/role; rejects owner email and existing members; reuses a pending invitation and extends expiry |
| `revoke_store_invitation(invitation_id)` | Caller must own the invitation's store |
| `my_store_invitations()` | Email is derived from `auth.users` for `auth.uid()`; caller cannot request another account's invitations |
| `accept_store_invitation(invitation_id)` | Locks the invitation, verifies the caller's email, inserts only the invited membership, marks accepted; never moves tenants or demotes an existing membership |

**Membership integrity**

- `store_members` deletion is now allowed **only** for the primary store owner. The previous policy also allowed `user_id = auth.uid()`, which let employees remove themselves.
- A `BEFORE UPDATE` trigger rejects changes to `store_id` or `user_id`, and rejects role/status changes to the primary owner's membership.
- A `BEFORE DELETE` trigger rejects deletion of the primary owner's membership.
- Email values are normalized to lowercase/trimmed form.

**Privilege hygiene**

- `anon` has no table or RPC access.
- `authenticated` receives only the intended `SELECT` and RPC execution.
- `service_role` retains its trusted server-side access; no service-role key is used in client code.
- The public schema contains none of the helper functions; helpers remain in the non-exposed `private` schema.

### 4.6 Fail-Closed Client Behaviour

`src/lib/member-service.ts` is remote-first:

- No `localStorage` member roster.
- No offline mutation queue for invitations, role changes, or removals.
- No hardcoded profiles or fake members.
- `updateMemberRole()` and `removeMember()` request `.select()` after the mutation so an RLS-filtered no-op (zero rows) is surfaced as `forbidden`, not success.
- Errors map to stable codes: `not_configured`, `not_authenticated`, `forbidden`, `store_unresolved`, `migration_required`, `conflict`, `invalid`, `network`, `unknown`.
- Missing tables/functions map to `migration_required`; the UI shows a setup-required panel instead of pretending member management works.
- Local demo stores with non-UUID IDs fall back to the account's cloud store UUID; if neither is usable, the UI reports `store_unresolved` instead of inventing data.

### 4.7 Settings Cleanup

- Removed the member-management panel and its imports from `src/app/settings/page.tsx`.
- Deleted the former `src/components/settings/MemberManagement.tsx`.
- Settings still contains:
  - Account
  - Store profile
  - Application preferences (theme, language, notifications, etc.)
  - Data & synchronization
  - App info & support
- No member control, invitation control, or role selector remains in Settings.

---

## 5. Staged Database Migration

**File:** `supabase/migrations/20261116_member_management.sql`
**Status:** **STAGED — NOT APPLIED.**
**Size:** 615 lines, wrapped in `BEGIN; ... COMMIT;`.

### 5.1 Prerequisites

The migration checks and aborts unless these exist:

1. `public.store_members`
2. `public.stores`
3. `private.is_store_owner(uuid)`

Apply order:

1. `supabase/schema.sql`
2. `supabase/migrations/20261111_secure_rls_remediation.sql`
3. `supabase/migrations/20261116_member_management.sql`

### 5.2 What It Adds

- `store_members.email`, `display_name`, `status` (`active` / `invited`) with validation.
- Backfill of member email/display name from `auth.users` when available.
- `public.store_invitations` with owner/invitee RLS, normalized email, unique pending email per store, expiry, acceptance metadata, and status constraints.
- `private.member_current_email()`, a non-exposed helper that reads the authenticated caller's email from `auth.users`.
- Owner-only invitation RPCs and invitee-only inbox/accept RPCs.
- Deliberate replacement of `store_members_delete_policy`.
- Membership guard triggers for immutable tenant/user identity and primary-owner protection.
- Least-privilege grants.

### 5.3 Safety Properties

- Additive except for:
  - the deliberate `store_members` DELETE policy replacement, and
  - the new membership guard triggers.
- Does not modify `stores.owner_id`, transfer ownership, or rewrite existing memberships.
- Columns, indexes, policies, triggers, and functions are re-runnable (`IF NOT EXISTS`, drop-and-recreate, `CREATE OR REPLACE`).
- Uses `SECURITY DEFINER` only where necessary, with empty `search_path`.
- No service-role credential is created or referenced.

### 5.4 Apply Checklist (Requires Approval)

> Do not run against production until this checklist is approved and completed in staging.

1. Take a verified database backup/snapshot.
2. Confirm the three prerequisites above exist.
3. Apply the migration in a **non-production** Supabase project.
4. Run the member database tests and manual owner/non-owner/invite flows.
5. Verify RLS manually:
   - Owner can list/invite/revoke.
   - Invitee can see only their own invitation.
   - Employee cannot self-remove, self-promote, or manage others.
   - Cross-store reads/updates/deletes return zero rows or are denied.
6. Review query plans and the `store_members` delete policy in the SQL editor.
7. Obtain written approval for production.
8. Apply to production during a low-traffic window.
9. Verify owner roster, invitation acceptance, and Settings immediately after deployment.
10. Keep the pre-migration snapshot until the new flows are confirmed.

**Rollback:** the transaction is atomic for application, but the migration is not self-reversing. Restore the pre-migration snapshot if a production rollback is required. The delete-policy replacement and triggers must not be manually dropped without a reviewed replacement, because doing so would restore employee self-removal.

---

## 6. Preserved Behaviour

The following were intentionally left intact:

- Dashboard layout and high-fidelity sidebar/top navigation.
- Inventory and Quick Add Stock flows.
- Purchases module and its RLS-backed data paths.
- Offline mutation queue for inventory/purchase operations.
- Theme persistence and dark-mode styling.
- Supabase session persistence (`persistSession`, `autoRefreshToken`, PKCE).
- Store/branch switching and local-first store context.
- Existing records and existing RLS policies outside the member-specific tightening.

`/auth` and `/members` are the only route-level layout changes: `/auth` is standalone, and `/members` uses the portal shell.

---

## 7. Verification Evidence

### 7.1 Automated Tests

Command:

```bash
npm test
```

Result:

```
tests 123
pass 123
fail 0
cancelled 0
skipped 0
duration_ms 21567
```

Targeted coverage added/updated for this work:

| Suite | Tests | Coverage |
|---|---:|---|
| `tests/android/member-management-database.test.mjs` | 22 | Full PGlite migration, grants, RLS, invitations, acceptance, revocation, self-removal denial, role changes, owner immutability, cross-tenant denial, re-runnability |
| `tests/android/member-permissions.test.mjs` | 8 | UUID resolution, owner gating, role normalization, self/owner denial, search/filter, expiry display |
| `tests/android/member-management.test.mjs` | 6 | Route/nav wiring, Settings cleanup, UI controls, remote-first service, session recovery contract, English/Hindi parity |
| `tests/android/auth-session.test.mjs` | 6 | Persisted token, definitive expiry, transient recovery, timeout semantics, safe redirect |
| **Direct total** | **42** | |

The remaining 81 tests cover authentication remediation, RLS, dashboard regression, financial calculations, scanner accuracy, and the existing Android suite. All pass together.

Notable database assertions:

- Migration installs columns, constraints, policies, and triggers.
- Table grants and RPC execution are least-privilege.
- Invitations are normalized and repeated pending invites reuse the row.
- Non-owners, other tenants, and unauthenticated callers are denied.
- Invalid email, invalid role, existing member, and owner email are rejected.
- Only the owner or addressed invitee can read an invitation.
- `my_store_invitations()` derives the caller email from `auth.users`.
- Acceptance is restricted to the addressed email and invited store.
- Accepting a second store does not demote an existing membership.
- Employees cannot revoke invitations or remove their own membership.
- The primary owner membership is immutable and undeletable.
- `store_id` and `user_id` are immutable at the database layer.
- Cross-tenant updates and deletes affect zero rows.
- Employees cannot self-promote or insert members directly.
- Invitation table writes require the owner RPCs.
- The trusted `service_role` retains cross-tenant access.
- The staged migration remains re-runnable after data exists.

### 7.2 TypeScript and Production Build

```bash
npx tsc --noEmit
```

Result: no errors.

```bash
npm run build
```

Result: compiled successfully and generated all 22 static routes, including:

| Route | Size | First Load JS |
|---|---:|---:|
| `/auth` | 6.43 kB | 209 kB |
| `/members` | 12.1 kB | 215 kB |
| `/settings` | 9.5 kB | 212 kB |
| `/portal` | 2.88 kB | 228 kB |
| `/purchases` | 37.7 kB | 251 kB |

The project config sets `typescript.ignoreBuildErrors` and `eslint.ignoreDuringBuilds`, so the build is not the type gate. `npx tsc --noEmit` was run separately and is clean.

### 7.3 Manual Browser Checks

Verified locally with mocked Supabase sessions and route interception only. No production account or row was touched.

| Scenario | 390 px | Desktop | Light | Dark |
|---|---|---|---|---|
| `/auth` signed-out form | Pass | Pass | Pass | Pass |
| `/auth` valid-session account view | Pass | Pass | Pass | Pass |
| `/members` owner roster | Pass | Pass | Pass | Pass |
| Invite modal and validation | Pass | Pass | Pass | Pass |
| Removal confirmation dialog | Pass | Pass | Pass | Pass |
| `/members` non-owner access-denied view | Pass | Pass | Pass | Pass |
| Unauthenticated `/members` → `/auth?next=%2Fmembers` | Pass | Pass | Pass | Pass |
| Narrow-phone horizontal overflow | None observed | N/A | Pass | Pass |

The browser pass also confirmed that authenticated users are no longer displaced to `/auth` by a slow/indeterminate session check, and that the auth page renders without the global header/bottom navigation.

### 7.4 Security Checks

- Client bundle search found no service-role key or privileged credential.
- Invitation writes are RPC-only; the client has no table write grant.
- Owner authority is derived from `stores.owner_id`, not from a client role or membership label.
- RLS-denied mutations are detected as zero-row results and surfaced as errors.
- Role and removal checks block the primary owner and the acting user.
- Cross-store denial is covered at both the static UI level and database level.
- No member/invitation data is persisted to `localStorage` or an offline queue.

---

## 8. Known Limitations and Blocked Items

1. **The migration is not applied.** Until it is applied, `/members` will show the “Member management setup required” panel for owner accounts because `store_invitations` and the RPCs do not exist in the remote project.
2. **Live staging/production invitation testing remains blocked** pending review and approval. The automated database tests use PGlite with a reconstructed schema; they do not prove the remote project's extensions, grants, or auth triggers are identical.
3. **No outbound invitation email is sent.** An invitation is an in-app row addressed to an email. The recipient sees it in **Your invitations** on `/members` after signing in with that email. If product requirements include an email link/provider (Resend, SendGrid, Supabase Auth email hooks), that is a separate integration and was not added.
4. **Remote schema inspection was unavailable.** `.env.local` points to the live project, but no live schema introspection or migration was performed. Apply order and preconditions must be verified in the Supabase SQL editor first.
5. **Local demo stores have non-UUID IDs.** Member actions fall back to the account's cloud store UUID; if neither is a UUID, the UI reports `store_unresolved` rather than showing local fake members.
6. **Browser checks used mocked sessions.** They verify layout and client state transitions, not real JWT/RLS outcomes. Real-session verification belongs to the staging test after migration approval.
7. **No production deployment was performed.** The working tree contains the implementation; release is a separate, approval-gated action.

---

## 9. Files Changed

### New

| File | Purpose |
|---|---|
| `src/app/members/page.tsx` | Dedicated `/members` route |
| `src/components/members/MemberManagement.tsx` | Owner roster, invitations, acceptance, access-denied UI |
| `src/components/AuthGate.tsx` | Session gate with recovery and confirmed-expiry redirect |
| `src/lib/auth-session.ts` | Persisted-session detection, timeout, expiry classification, safe redirect |
| `src/lib/member-permissions.ts` | Owner/action/filter rules and UUID/store resolution |
| `src/lib/member-service.ts` | Remote-first member/invitation API and error mapping |
| `supabase/migrations/20261116_member_management.sql` | Staged invitations, RLS, RPCs, triggers |
| `tests/android/member-management-database.test.mjs` | PGlite migration/RLS/RPC coverage |
| `tests/android/member-management.test.mjs` | Route, UI, Settings, locale, session contracts |
| `tests/android/member-permissions.test.mjs` | Pure permission/filter tests |
| `tests/android/auth-session.test.mjs` | Session restoration/redirect tests |
| `MEMBER_MANAGEMENT_AND_LOGIN_UI_REPORT.md` | This report |

### Modified

| File | Change |
|---|---|
| `src/app/auth/page.tsx` | Redesigned login and authenticated account view |
| `src/context/AuthContext.tsx` | Recovery state machine, persisted-session handling, authoritative role lookup |
| `src/components/ClientShell.tsx` | Standalone `/auth`; portal layout for `/members` |
| `src/components/DualModeHeader.tsx` | `/members` portal detection; mobile language-control overflow fix |
| `src/components/dashboard/Sidebar.tsx` | Owner-only Member Management entry |
| `src/app/settings/page.tsx` | Removed member controls |
| `src/lib/types.ts` | `StoreMember` metadata and `StoreInvitation` types |
| `src/locales/en.ts` | Auth/member strings |
| `src/locales/hi.ts` | Auth/member strings |

### Removed

| File | Reason |
|---|---|
| `src/components/settings/MemberManagement.tsx` | Replaced by the dedicated `/members` section |

> The working tree also contains pre-existing uncommitted work from earlier engagements (dashboard, purchases, RLS, scanner, Android, and other reports). Nothing in that work was reverted or overwritten by this task.

---

## 10. Approval Required and Next Steps

1. **Review this report and the migration diff.**
2. **Confirm prerequisites** in the target Supabase project:
   - `public.store_members`
   - `public.stores`
   - `private.is_store_owner(uuid)`
3. **Apply the migration to staging only** after approval.
4. **Run the live staging matrix:**
   - Owner invite → recipient sees inbox → accept → membership appears.
   - Owner changes role → refresh → role persists.
   - Owner removes a non-owner member → roster updates; removed user loses access.
   - Employee attempts `/members` and direct RPC/table calls → denied.
   - Employee attempts self-removal → denied.
   - Owner attempts to remove/demote themselves or the primary owner → denied.
   - Cross-store member/invitation access → denied.
   - Login after closing/reopening the browser and after a slow network → session restored, no forced `/auth` redirect.
   - Expired/revoked refresh token → single redirect with `reason=expired`.
5. **Obtain production approval**, then apply the same migration during a low-traffic window with a verified backup.
6. **Deploy the frontend** (static export/Capacitor build) only after the migration is confirmed.
7. If outbound invitation email is required, approve and configure an email provider separately.

**Current recommendation:** ship the login/session fix and member UI to a staging build now, but do not expose member management in production until the staged migration is reviewed and applied. Until then the feature fails closed with a setup-required message rather than showing or mutating fabricated membership data.
