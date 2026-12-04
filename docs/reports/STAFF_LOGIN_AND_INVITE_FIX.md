# Staff Login & Invitation Flow Fix

## Root Causes (Confirmed)

1. **Invitations do not create auth accounts** — `public.store_invitations` is just a row. `MemberService.inviteMember()` → `invite_store_member_by_email` RPC only inserts an invitation. The invitee must create their own Supabase auth account. The owner was never told this, so staff got `Invalid login credentials`.

2. **Email confirmation is ON** — `GET /auth/v1/settings` returns `"mailer_autoconfirm": false`. `signUpWithEmail` therefore returns `needsEmailConfirmation: true`, and the user cannot sign in until they click a confirmation email. The app had no resend-confirmation control, and default Supabase SMTP is unreliable/rate-limited.

3. **Every signup forced into store creation** — `src/app/auth/page.tsx` routed every successful signup to `/onboarding`; `AuthContext.completeOnboarding` inserted a `stores` row with `owner_id = user.id`. An invited employee became the owner of a brand-new empty store instead of joining the inviting store.

4. **Invite acceptance unreachable** — `src/components/portal/PortalSidebar.tsx` marked the `members` nav item `ownerOnly: true` and `storeOwnerOnly: true`, so non-owners never saw the only page where "Your invitations" + Accept exists. (`/members` itself already renders the non-owner invitation inbox.)

5. **Cached-profile identity leak** — `AuthContext.restoreSession()` applied `StorageService.getCachedAuthUser()` whenever any persisted Supabase token + a cached profile existed, without proving the token belonged to that cached user. On a shared device this immediately rendered the previous account's identity and skipped the login form.

6. **Unresolved store indistinguishable from a staff store** — `mapSupabaseUser` fell back to `currentStoreIdRef.current` (local demo store id) when no owned store and no membership resolved, so `hasResolvedStore` could not be inferred from `user.store_id`.

---

## Code Changes Summary

### A. `src/lib/auth-session.ts`
- Added `readPersistedSessionUserId(storage?)` — scans localStorage for `sb-<ref>-auth-token` and chunk keys `.0`, `.1`, … reassembles chunked value, decodes JWT payload, returns `sub` (user id) or `null`. Pure, synchronous, no network, no signature verification (UI hint only; RLS remains authoritative).

### B. `src/context/AuthContext.tsx`
- `restoreSession`: optimistic path now **only** when persisted token exists AND cached profile exists AND `readPersistedSessionUserId() === cachedProfile.id`. If a persisted token exists but ids differ (or sub cannot be read), calls `StorageService.clearSessionCaches()` + `mutationQueue.clearQueue()` and continues with normal network path. Never applies a cached profile that is not provably the persisted token's user.
- `loadAuthoritativeProfile` returns `{ role, storeId?, hasStore: boolean }`. `hasStore` is true only for an owned `stores` row or a `store_members` row.
- `mapSupabaseUser` carries `hasStore` through; keeps `store_id` exactly as before for backward compatibility.
- Added `hasResolvedStore: boolean` to `AuthContextType` and state. `applySession` sets it from mapped profile (false on sign-out, false on enrichment-failure fallback). `refreshSession` re-derives it via `applySession`.
- Changed signatures:
  - `signInWithEmail(email, password): Promise<{ hasResolvedStore: boolean }>`
  - `signUpWithEmail(...): Promise<{ needsEmailConfirmation: boolean; hasResolvedStore: boolean }>`
  Both return the mapped profile's flag. `applySession` returns `{ user, hasResolvedStore }` so callers can use it.
- Added `resendConfirmationEmail(email): Promise<void>` using `supabase.auth.resend({ type: 'signup', email })`, mapping failures through `toAuthErrorMessage`.
- In `applySession`'s account-switch branch, clears caches **before** setting the new active user. Keeps `isOfflineSession` false once a live session is applied.

### C. New page `src/app/join/page.tsx`
- Protected client page compatible with static export.
- `useAuth()`: while `isLoading` shows spinner. If `!isAuthenticated` → `router.replace('/auth?next=%2Fjoin')`.
- Loads `MemberService.getMyInvitations()` on mount. Handles loading / network error / empty.
- Empty state: explains no invitation pending, shows signed-in email, "Create a new store" → `/onboarding`, "Back to app" → `/`.
- Non-empty: for each invitation renders store name, role (localized via `t('members.<role>')`), inviter, expiry date, Accept button.
- Accept → `MemberService.acceptInvitation(invitation.id)` → success toast → `await refreshSession()` → `router.replace('/')`.
- Errors localized via `getMemberErrorKey` / existing member error keys.
- Never renders member directory or owner controls. Forest-green/blue palette, full dark-mode, min 44px touch targets, bilingual copy.

### D. `src/app/auth/page.tsx`
- Deleted unconditional `/onboarding` redirect after signup. After signup with session → `router.replace('/join')`.
- When `needsEmailConfirmation`, keeps notice and adds **Resend confirmation email** button calling `resendConfirmationEmail(normalizedEmail)` with inline success/error feedback.
- After sign-in: `result.hasResolvedStore ? router.replace(nextPath) : router.replace('/join')`.
- Reads `?email=` and prefills email field when valid; keeps `next` handling.
- In signed-in card adds explicit "Sign in with a different account" action calling `logout()` and switching page to sign-in mode.
- In sign-in mode adds secondary entry point: "Joined a team? Sign up / accept your invitation" → `/join`. Copy localized.

### E. `src/app/auth/callback/page.tsx`
- After successful code exchange, checks `MemberService.getMyInvitations()`: if any pending invitation exists → `/join`, otherwise existing safe `next` path. Does not block login on failed invitation lookup.

### F. `src/app/onboarding/page.tsx`
- If `user` already has `hasResolvedStore` → `router.replace('/')`.
- If signed-in user has pending invitations → shows prominent banner with store name(s) and "Join {store}" button to `/join`, above the create-store form.
- Store creation remains explicit choice. Does not auto-create a store for an invited user.

### G. `src/components/portal/PortalSidebar.tsx`
- Added nav item "Join a store" (`href: '/join'`) visible to non-store-owners, plus a small badge/marker when `useAuth().hasResolvedStore === false`.
- Added account block action: shows signed-in email and "Sign in as another account" control calling `logout()` then `router.push('/auth')`.
- Kept `/members` owner-only exactly as before.

### H. `src/components/members/MemberManagement.tsx`
- Owner invitation rows: added "Share invite" button copying ready message to clipboard containing store name, invitee email, invite link `${origin}/auth?email=<encoded>&next=%2Fjoin` (built with `URLSearchParams`), and invitation id. Shows toast on copy.
- In invite modal, added explicit copy: an invitation does not create a login; the person must sign up with this exact email, confirm it, then open the join link.
- Ensured non-owner "Your invitations" inbox renders and Accept button works even when `currentStore` is unresolved or user has no store yet. Shows signed-in email in that inbox and states invitation must match it.
- Did not change existing security checks (`canManageMembers`, `isStoreOwner`, role-change/removal denials).

### I. `src/lib/member-service.ts`
- `acceptInvitation(invitationId?)` now accepts optional id: when omitted, calls RPC with `{ p_invitation_id: null }` (server accepts oldest valid invitation for caller's email). Kept `isUuid` validation when id provided.

### J. Localization
- Added every new key to **both** `src/locales/en.ts` and `src/locales/hi.ts` with identical key sets. Hindi is real Hindi (Devanagari). Covered: join page, resend confirmation, switch account, invite sharing message, invite-modal explanation, auth-page join prompt, sidebar join item.

---

## Required Supabase Project Step (Manual, Dashboard-Only)

Either **turn OFF "Confirm email"** (Auth → Providers → Email) **or configure custom SMTP** so confirmation emails deliver.

### SQL to confirm existing unconfirmed staff users (run manually in Supabase SQL Editor — never by client code)

```sql
UPDATE auth.users
SET email_confirmed_at = now()
WHERE email_confirmed_at IS NULL
  AND email = 'staff@example.com';
```

> **Warning:** This must never be run by client code. It requires `service_role` privileges and should only be executed by a project administrator in the Supabase dashboard SQL editor for specific known users.

---

## New Staff Login / Join Flow (5-line summary)

1. **Owner invites** staff via Member Management → "Invite member" → enters email + role → invitation row created.
2. **Owner shares** the generated deep link (`/auth?email=staff@ex.com&next=/join`) via "Share invite" button (copies store name, email, link, invitation ID).
3. **Staff signs up** with that exact email → receives confirmation email → clicks link → lands on `/auth` with email prefilled.
4. **Staff signs in** (or completes email confirmation via "Resend" button if needed) → app detects pending invitation → redirects to `/join`.
5. **Staff accepts** invitation on `/join` → `refreshSession()` picks up new `store_members` row → `hasResolvedStore=true` → redirected to main app (`/`).