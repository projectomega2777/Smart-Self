# KiranaAssist — Authentication Security Remediation Report

**Date:** 2026-11-14
**Scope:** Supabase Auth integration, session lifecycle, login/logout, OAuth callback, protected routes, role display, local user persistence, auth-related UI and tests
**Status:** Code remediation complete and locally verified. **Valid-account login, logout/refresh with a real account, four-role UI switching, successful Google OAuth and live staging RLS were not verified** because passwords, an enabled Google provider and a schema-ready staging project were not available. No database schema or RLS policy was changed.

---

## 1. Executive summary

KiranaAssist previously presented a fully authenticated owner session to every visitor without contacting Supabase. The application initialised React state with `DEMO_USER` ("Ramesh Sharma"), re-created that user from `localStorage` whenever no user was stored, fabricated a Google user with `usr-${Date.now()}`, and accepted a hard-coded phone OTP (`482910` / `123456`). It never called `signInWithPassword`, `signInWithOAuth`, `getSession`, `onAuthStateChange` or `signOut`. Logging out immediately re-created the demo session.

This remediation replaces that entire path with genuine Supabase Auth:

- Email/password now calls `supabase.auth.signInWithPassword()` and only accepts a real Supabase session.
- Google now calls `supabase.auth.signInWithOAuth({ provider: 'google' })` with PKCE and an `/auth/callback` redirect. A preflight check shows a friendly error when the provider is disabled instead of redirecting to raw Supabase JSON.
- Sessions are restored with `getSession()`, observed with `onAuthStateChange()`, refreshed automatically, and cleared with `signOut()`.
- Protected pages redirect unauthenticated visitors to `/auth?next=...` through a client-side `AuthGate`.
- The displayed role is derived from the authenticated user's `store_members` row, then `stores.owner_id`, then the least-privilege `staff` default. It is never read from client-controlled metadata.
- All demo users, fake sessions, fake JWTs, hard-coded OTPs, local user persistence and fake Google/phone login paths were removed.

No RLS policy, schema, migration or database privilege was weakened or disabled. The Supabase anon/publishable key remains the only key in the client. No service-role key was added.

**Critical environment finding:** the currently configured project (`https://cilhuetliroujvqnyyuz.supabase.co`) has **no `stores`, `store_members` or `inventory_items` tables** (all return PostgREST `PGRST205` / HTTP 404). Google is also disabled on that project. It therefore cannot be used for four-role RLS testing as-is. The dedicated staging project must have the schema/migration applied, the four users created/confirmed, store memberships inserted, and the Google provider enabled if OAuth is in scope.

---

## 2. Root cause

### F-1 — Critical: every visitor was initialised as the demo owner

`src/context/AuthContext.tsx` contained:

```ts
const [user, setUser] = useState<User | null>(DEMO_USER);
```

The first render therefore treated an anonymous visitor as an authenticated owner. `isAuthenticated` was effectively always true, and protected UI rendered immediately.

### F-2 — Critical: logout re-created the demo user

`src/lib/storage.ts` contained `StorageService.getUser()`:

```ts
static getUser(): User | null {
  if (!isClient) return DEMO_USER;
  const stored = localStorage.getItem(STORAGE_KEYS.USER);
  if (stored) return JSON.parse(stored);
  this.setUser(DEMO_USER);
  return DEMO_USER;
}
```

When `logout()` removed the user from `localStorage`, the next `getUser()` call wrote `DEMO_USER` back. Logout was not a logout; it was a demo-session reset.

### F-3 — Critical: Google login fabricated a user

`loginWithGoogle()` never called Supabase. It created a local object with an id such as `usr-${Date.now()}`, defaulted the name to "Ramesh Sharma", and marked the provider as Google. Arbitrary text in the email field could therefore "sign in".

### F-4 — Critical: phone login accepted a hard-coded OTP

`loginWithPhone()` accepted `482910` or `123456` and fabricated an owner user. No SMS, no Supabase phone provider and no server verification were involved.

### F-5 — Critical: no real session existed

There was no `signInWithPassword`, `signInWithOAuth`, `getSession`, `onAuthStateChange`, `signOut` or Supabase JWT usage anywhere in `src/`. Cloud requests used the anon key without a user session. After the prior RLS hardening, those requests would be denied; the UI hid that fact by falling back to local sample data.

### F-6 — High: broken settings calls masked the problem

`src/app/settings/page.tsx` called `StorageService.setUser(null)` and `StorageService.clearMutationQueue()`. `clearMutationQueue` did not exist, and `setUser` was part of the demo persistence layer. The logout/delete-account path could throw before clearing state.

### F-7 — Medium: role vocabulary did not match the database

`src/lib/types.ts` used `role: 'owner' | 'manager' | 'shopkeeper'` and `auth_provider: 'google' | 'phone' | 'demo'`. The database and RLS model use `owner`, `manager`, `cashier` and `staff`. The old type could not represent the four-role staging accounts.

### Root-cause chain

1. Demo user in initial state → every visitor appears authenticated.
2. Demo user re-seeded on read → logout cannot persist.
3. Fake Google/phone flows → no real credentials are ever checked.
4. No Supabase session → no JWT for `auth.uid()`; RLS cannot authorize cloud access.
5. Local fallback data → the application appears to work while cloud access is denied.

The fix had to remove the demo identity and make Supabase Auth the single source of truth, not add another fallback.

---

## 3. What was inspected

| Area | Files / evidence |
| --- | --- |
| Auth context | `src/context/AuthContext.tsx` |
| Login UI | `src/app/auth/page.tsx` |
| OAuth callback | `src/app/auth/callback/page.tsx` (created) |
| Route guard | `src/components/AuthGate.tsx` (created), `src/components/ClientShell.tsx` |
| Supabase client | `src/lib/supabase.ts` |
| Local storage | `src/lib/storage.ts` |
| Types | `src/lib/types.ts` |
| Sample data | `src/lib/sample-data.ts` |
| Settings / logout | `src/app/settings/page.tsx` |
| Header / store switcher | `src/components/DualModeHeader.tsx` |
| Portal / inventory | `src/app/portal/page.tsx`, `src/context/InventoryContext.tsx` |
| Offline queue | `src/lib/mutation-queue.ts`, `src/lib/authorization-errors.ts` |
| Sync | `src/lib/sync-engine.ts` |
| API routes | `src/app/api/items/route.ts`, `src/app/api/scan/route.ts`, `src/app/api/store/route.ts` |
| Layout / build | `src/app/layout.tsx`, `next.config.mjs`, `tsconfig.json`, `package.json` |
| Localization | `src/locales/en.ts`, `src/locales/hi.ts` |
| Environment | `.env.example`, `.env.local` metadata (no key printed) |
| Database / RLS | `supabase/schema.sql`, `supabase/migrations/20261109_production_hardened_rls.sql`, `supabase/migrations/20261111_secure_rls_remediation.sql`, `RLS_MIGRATION.sql` |
| Existing tests | `tests/android/*.test.mjs`, `tests/staging/rls-staging.mjs` |
| Prior reports | `RLS_SECURITY_REMEDIATION_REPORT.md`, `RLS_TEST_REPORT.md`, `RLS_FINAL_REVIEW.md`, `NEXT_STEPS.md` |

The app uses Next.js static export (`output: 'export'`). There is no middleware and no server-side session layer. Route protection is therefore client-side UX only; PostgreSQL RLS remains the authorization boundary.

---

## 4. Files modified, created and removed

### 4.1 Modified

| File | Change |
| --- | --- |
| `src/context/AuthContext.tsx` | Rewritten around real Supabase Auth: email/password, Google OAuth, `getSession`, `onAuthStateChange`, `signOut`, loading state, race-safe session application, DB-derived role, no demo fallback. |
| `src/app/auth/page.tsx` | Replaced fake Google/OTP UI with Email & Password + Google tabs; email regex validation; password visibility toggle; meaningful errors; loading states; `noValidate`; store switcher/profile editor gated behind authentication. |
| `src/app/settings/page.tsx` | Removed broken `StorageService.setUser` / `clearMutationQueue` calls; logout is awaited; provider label handles Email & Password. |
| `src/components/ClientShell.tsx` | Wraps portal and mobile content in `AuthGate`. |
| `src/lib/supabase.ts` | Added `detectSessionInUrl: true`, `flowType: 'pkce'`, and `isGoogleOAuthEnabled()` preflight against `/auth/v1/settings`. |
| `src/lib/storage.ts` | Removed `DEMO_USER`, `STORAGE_KEYS.USER`, `getUser()` and `setUser()`. Store/inventory local storage remains. |
| `src/lib/types.ts` | Added `UserRole = 'owner' \| 'manager' \| 'cashier' \| 'staff'` and `AuthProvider = 'google' \| 'email' \| 'phone'`; removed `shopkeeper` and `demo`. |
| `src/lib/sample-data.ts` | Removed the `DEMO_USER` export and unused `User` import. Sample store/branch/inventory data remains for offline UI. |
| `src/locales/en.ts` | Added auth keys (email login, password, show/hide, validation, loading, provider-not-configured, etc.) and updated the subtitle. |
| `src/locales/hi.ts` | Added matching Hindi auth keys; parity preserved. |
| `.env.example` | Documented anon/publishable key only, no service-role key, and the `/auth/callback` redirect requirement. |

### 4.2 Created

| File | Purpose |
| --- | --- |
| `src/app/auth/callback/page.tsx` | OAuth callback handler: reads provider errors, waits for `getSession()`, subscribes to `onAuthStateChange`, redirects to a validated `next` path, fails closed with no session. |
| `src/components/AuthGate.tsx` | Client-side guard: public routes `/auth`, `/privacy`, `/account/delete`; redirects unauthenticated protected routes to `/auth?next=...`; shows a configuration-required screen when Supabase env is missing. |
| `tests/android/auth-remediation.test.mjs` | Six static regression tests for real Supabase calls, demo removal, validation/toggle, route guard, session lifecycle/PKCE/role derivation, and absence of service-role references. |
| `AUTHENTICATION_SECURITY_REMEDIATION_REPORT.md` | This report. |

### 4.3 Removed

- `DEMO_USER` export and every import of it.
- `STORAGE_KEYS.USER` (`kirana_assist_user`) and `StorageService.getUser()` / `setUser()`.
- `loginWithGoogle()` and `loginWithPhone()` fake auth methods.
- Hard-coded OTPs `482910` / `123456` and the OTP UI.
- Fabricated Google identity (`usr-${Date.now()}`) and default "Ramesh Sharma" auth identity.
- `shopkeeper` role and `demo` auth provider values.
- Broken `StorageService.setUser(null)` / `StorageService.clearMutationQueue()` calls in Settings.

No source file was deleted. No database object was dropped or changed.

### 4.4 Explicitly not modified

- `supabase/schema.sql`
- `supabase/migrations/20261109_production_hardened_rls.sql`
- `supabase/migrations/20261111_secure_rls_remediation.sql`
- `RLS_MIGRATION.sql`
- RLS policies, helper functions, grants, triggers or table definitions
- `package.json` dependencies (no new npm package was added)
- Business calculations, billing, deal generation, OCR/scanner logic, inventory CRUD semantics

---

## 5. Implementation details

### 5.1 Supabase client

`src/lib/supabase.ts` now creates the client with:

```ts
auth: {
  persistSession: true,
  autoRefreshToken: true,
  detectSessionInUrl: true,
  flowType: 'pkce',
}
```

`isGoogleOAuthEnabled()` reads the project's public `/auth/v1/settings` endpoint and returns `true`, `false` or `null` (unknown/offline). This is a UX preflight only; it never authenticates a user. If the provider is disabled, the UI shows a clear message instead of sending the browser to Supabase's raw JSON error page.

The client still uses only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. No service-role key exists in client code.

### 5.2 Email/password authentication

`AuthContext.signInWithEmail(email, password)`:

1. Refuses to run when Supabase is not configured.
2. Trims the email and rejects empty email/password.
3. Calls `supabase.auth.signInWithPassword({ email, password })`.
4. Rejects any response without `data.session` or `data.user`.
5. Maps Supabase errors to meaningful messages:
   - invalid credentials → "Invalid email or password."
   - email not confirmed → confirmation message
   - rate limit → wait message
   - provider disabled → administrator message
   - network failure → connection message
   - signup disabled → contact-owner message
6. Applies the returned session to app state.

The login page also validates the email format before calling Supabase and uses `noValidate` so the custom message is shown. `type="email"`, `autoComplete="email"` and `autoComplete="current-password"` are set.

### 5.3 Google OAuth

`AuthContext.signInWithGoogle(nextPath)`:

1. Requires Supabase configuration and a browser environment.
2. Validates `nextPath` (`/`-prefixed, not `//`).
3. Builds `redirectTo = ${window.location.origin}/auth/callback?next=...`.
4. Runs the provider preflight; if Google is disabled, throws the friendly message.
5. Calls `supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } })`.

`/auth/callback`:

- Reads `error` / `error_description` and displays a failure card.
- Calls `getSession()`; with `detectSessionInUrl` and PKCE the client exchanges the authorization code.
- Subscribes to `onAuthStateChange` as a second path to detect the new session.
- Redirects only to a validated `next` path (not `/auth`, not `//`).
- Shows "Sign-in failed" when no session is returned. It never substitutes a demo session.

Observed request construction (before the provider-disabled preflight was added):

```text
https://<project>.supabase.co/auth/v1/authorize
  ?provider=google
  &redirect_to=http%3A%2F%2Flocalhost%3A3001%2Fauth%2Fcallback%3Fnext%3D%252F
  &code_challenge=<pkce-challenge>
  &code_challenge_method=s256
```

On the configured project, `external.google` is `false`, so the final UI blocks the redirect with: "Google sign-in is not enabled for this Supabase project. Ask the project administrator to enable the Google provider."

### 5.4 Session restoration, refresh and expiry

`AuthProvider` mounts with `user = null` and `isLoading = true`, then:

1. Calls `supabase.auth.getSession()` to restore a persisted session.
2. Subscribes to `supabase.auth.onAuthStateChange()` for sign-in, sign-out and token-refresh events.
3. Applies the session through a request-id guard so an older async profile lookup cannot overwrite a newer sign-in/sign-out.
4. Shows a loading state while the session/profile is resolved.
5. On no session, clears the user and lets `AuthGate` redirect.

Expiry handling:

- `autoRefreshToken: true` refreshes access tokens before expiry.
- A failed refresh / revoked refresh token causes Supabase to emit `SIGNED_OUT`; `applySession(null)` clears the user.
- `logout()` also clears local state even if the network call fails.
- The `EXPIRED/INVALID SESSION: authenticated role with no subject is denied` RLS test verifies the database side locally.

This logic was not exercised against a live expiring staging session because no staging password was available.

### 5.5 Logout

`logout()`:

1. Calls `supabase.auth.signOut()`.
2. If that fails (for example offline), attempts `supabase.auth.signOut({ scope: 'local' })` so a stale local token cannot keep the UI signed in.
3. Clears the in-memory user, request id and loading state regardless.
4. `onAuthStateChange` also delivers `SIGNED_OUT`, which re-clears state.

Both the auth page and Settings await logout. Settings no longer calls removed storage APIs.

### 5.6 Protected routes

`AuthGate` is used by `ClientShell` around both the portal and the mobile content.

- Public: `/auth`, `/auth/callback` (via `/auth/` prefix), `/privacy`, `/account/delete`.
- All other routes: if the session check is still loading, show a spinner; if unauthenticated, redirect to `/auth?next=<encoded path>`; if authenticated, render.
- If Supabase env is missing, show a configuration-required screen instead of a fake login.
- The guard is UX only. A determined user can alter client JavaScript; RLS is the actual data boundary.

### 5.7 Role display without trusting the client

`loadAuthoritativeProfile()`:

1. Queries `store_members` for the authenticated user's own row (`store_id`, `role`), ordered by `created_at`.
2. Accepts only `owner`, `manager`, `cashier` or `staff`.
3. If no membership is visible, queries `stores` where `owner_id = auth.uid()`.
4. If that also fails, returns `staff` (least privilege).
5. Never reads a role from `user_metadata`, `app_metadata.role`, a URL parameter or local storage.

The role is informational for the UI. Every Supabase request still carries the user's JWT and is authorized by RLS using `auth.uid()`. If the staging schema is missing, the role safely falls back to `staff`; it does not grant elevated access.

### 5.8 UI and behavior preservation

- The existing visual language, spacing, cards, tabs, branch switcher and profile editor were preserved.
- The auth method tabs are now **Email & Password** and **Google**; the fake phone OTP tab was removed because the provider is disabled and the flow was not real.
- Password visibility uses `Eye` / `EyeOff` with accessible labels.
- Errors use `role="alert"`.
- Store switcher and store profile editor render only when authenticated.
- `switchStore()` still changes the local display store and `user.store_id` for display; it does not mint claims or change authorization.
- Local sample stores and inventory remain for offline UI. No demo user or session remains.

### 5.9 Localization

English and Hindi dictionaries gained matching auth keys. The existing parity test (`11. Localization Engine: English & Hindi Dictionary Parity and Interpolation`) passes.

---

## 6. Security improvements

| Control | Before | After |
| --- | --- | --- |
| Identity source | Hard-coded `DEMO_USER` | Supabase Auth session only |
| Email/password | Not supported | `signInWithPassword()` |
| Google | Fabricated local user | `signInWithOAuth()` with PKCE |
| Phone | Hard-coded OTP | Removed (provider disabled) |
| Session persistence | `kirana_assist_user` demo object | Supabase-managed session; no local user object |
| Logout | Re-created demo user | `signOut()` + local-scope fallback + state clear |
| Session restore | None | `getSession()` + `onAuthStateChange()` |
| Route protection | None | `AuthGate` redirect with `next` |
| Role source | Demo/local object | `store_members` → `stores.owner_id` → `staff` |
| Client role trust | N/A (all demo) | Never trusted; RLS is the boundary |
| Service-role key | None | None added; static test enforces |
| Open redirect | N/A | `next` must be `/`-prefixed and not `//` |
| OAuth provider errors | Raw Supabase JSON | Friendly in-app error / callback card |
| Missing config | Demo login | Fail-closed configuration screen |
| RLS | Hardened | Unchanged and not weakened |

Additional properties:

- Generic "Invalid email or password." avoids distinguishing wrong password from unknown email.
- The app never creates a session from arbitrary text.
- No fake JWT, no mock session, no silent demo fallback.
- No dev demo mode exists. If one is ever added, it must be a separate build/flag, disabled by default, and must not create or imply a Supabase session.
- The anon/publishable key is the only Supabase key in the client. RLS is the authorization boundary.
- No database schema/RLS changes were made, so the prior RLS remediation remains intact.

---

## 7. Verification evidence

### 7.1 Static checks and build

| Command | Result |
| --- | --- |
| `npx tsc --noEmit` | **No new errors.** One pre-existing error remains: `src/components/CameraScanner.tsx(458,13)` — `Type '"generic"' is not assignable to ...`. Exit code 1 because of that pre-existing error. |
| `npm run lint` | **No new lint errors.** One pre-existing error remains: `src/app/account/delete/page.tsx:108:150` (`react/no-unescaped-entities`). Two pre-existing warnings: `CameraScanner.tsx:161` and `DealBuilder.tsx:56` (`react-hooks/exhaustive-deps`). Exit code 1 because of the pre-existing error. |
| `npm run build` | **Passed.** Compiled successfully; 19/19 static pages generated. `/auth` = 4.41 kB, `/auth/callback` = 1.82 kB. |
| `npm test` | **74/74 passed, 0 failed, 0 skipped** (18.0 s). Includes all 12 Android/security/financial/scanner suites plus 6 auth regression tests and the RLS tests. |
| `npm run test:rls` | **37/37 passed** in the standalone run performed during this remediation. The same RLS assertions are included in the final `npm test` run and passed there too. |
| `npm run test:rls:staging` | **SKIPPED (exit 1, no request made).** Missing `STAGING_SUPABASE_URL`, `STAGING_SUPABASE_ANON_KEY`, `RLS_USER_A_EMAIL`, `RLS_USER_A_PASSWORD`, `RLS_USER_B_EMAIL`, `RLS_USER_B_PASSWORD`. |

The pre-existing TypeScript and ESLint failures are unrelated to authentication and were not introduced by this change set. They are reported rather than hidden.

### 7.2 Browser verification (unauthenticated paths)

Dev servers: `http://localhost:3002` (auth validation and OAuth failure paths) and `http://localhost:3003` (final protected-route matrix), both on a clean `.next` after the earlier 3001 build/dev cache collision.

| Test | Observed result |
| --- | --- |
| `/` while signed out | Redirected to `/auth?next=%2F`. |
| `/settings` while signed out | Redirected to `/auth?next=%2Fsettings`. |
| `/portal` while signed out | Redirected to `/auth?next=%2Fportal`. |
| `/mobile` while signed out | Redirected to `/auth?next=%2Fmobile`. |
| `/mobile/deals` while signed out | Redirected to `/auth?next=%2Fmobile%2Fdeals`. |
| `/scan` while signed out | Redirected to `/auth?next=%2Fscan`. |
| `/privacy` | Public, HTTP 200, policy content rendered. |
| `/account/delete` | Public, HTTP 200, deletion-request content rendered. |
| Empty email + Sign In | `Enter your email address.` |
| Valid email + empty password | `Enter your password.` |
| `not-an-email` + password | `Enter a valid email address.` |
| Password visibility | `password` → `text` after Show; back to `password` after Hide. |
| Wrong password for owner email | Real `POST https://cilhuetliroujvqnyyuz.supabase.co/auth/v1/token?grant_type=password` returned **HTTP 400**; UI showed `Invalid email or password.` |
| localStorage after failed login | Only `kirana_assist_items` and `kirana_assist_stores`; **no `kirana_assist_user`**. |
| Google while provider disabled | Stayed on `/auth`; showed `Google sign-in is not enabled for this Supabase project. Ask the project administrator to enable the Google provider.` No authorize redirect was made in the final preflight run. |
| `/auth/callback` with no code | `Sign-in failed` / `Sign-in could not be completed. No Supabase session was returned. Please try again.` No demo session. |
| `/auth/callback?error=access_denied&error_description=User%20denied%20access` | `Sign-in failed` / `User denied access`. |

The final Google test observed no `/auth/v1/authorize` request because the preflight correctly blocked it. An earlier run before the preflight captured the correctly constructed authorize URL with `provider=google`, the `/auth/callback` redirect and PKCE S256; the final code still uses the same `signInWithOAuth` call once the provider is enabled.

### 7.3 Live Supabase project settings (public endpoint, no secrets printed)

For the project in `.env.local` (`https://cilhuetliroujvqnyyuz.supabase.co`):

| Setting | Value |
| --- | --- |
| `external.email` | `true` |
| `external.google` | **`false`** |
| `external.phone` | `false` |
| `disable_signup` | `false` |
| `mailer_autoconfirm` | `false` |

Application table probe with the anon key:

| Table | Result |
| --- | --- |
| `public.stores` | HTTP 404, `PGRST205`, "Could not find the table 'public.stores' in the schema cache" |
| `public.store_members` | HTTP 404, `PGRST205`, "Could not find the table 'public.store_members' in the schema cache" |
| `public.inventory_items` | HTTP 404, `PGRST205`, "Could not find the table 'public.inventory_items' in the schema cache" |

Consequences:

- The configured project is **not schema-ready** for the application or for four-role RLS testing.
- `loadAuthoritativeProfile()` is designed to fall back to `staff` when both `store_members` and `stores` are unavailable. This fallback was not observed with a valid login because no staging password was available.
- `StorageService.getItems()` falls back to local sample data; this is a pre-existing data-layer behavior, not an auth bypass.
- The project may not be the dedicated staging project. Confirm the project ref before applying anything.

### 7.4 Not verified (explicitly)

The following were **not** verified and must not be reported as working:

- Valid email/password login for any of the four staging accounts (passwords were not supplied; no password is stored in the repository or this report).
- Logout, refresh, session restoration and expired-session redirect using a real authenticated session.
- Four-role UI role display (owner/manager/cashier/staff) against a schema-ready project.
- Successful Google OAuth (provider disabled on the configured project).
- Live staging RLS (`npm run test:rls:staging` skipped; no staging request was made).
- Protected-route denial after a server-side expired token (missing-session denial was verified; expiry logic is implemented but not live-tested).
- Account deletion (see limitations).

---

## 8. Required Supabase Dashboard configuration

Do this in the **dedicated staging project**, not production.

### 8.1 Email provider

**Authentication → Providers → Email**

- Enable Email provider.
- For staging, either confirm the four users manually in **Authentication → Users** or temporarily disable "Confirm email" for the staging project. Do not weaken production confirmation.
- Keep a sensible minimum password length and rate limits.
- `mailer_autoconfirm` is currently `false` on the checked project; unconfirmed users will see "Your email address has not been confirmed..." until confirmed.

### 8.2 Google provider (only if Google login is in scope)

**Authentication → Providers → Google**

1. Enable Google.
2. Enter the Google OAuth Client ID and Client Secret.
3. In Google Cloud Console, add the authorized redirect URI:
   ```text
   https://<staging-project-ref>.supabase.co/auth/v1/callback
   ```
4. In Supabase **Authentication → URL Configuration**, add the app callback URLs below.

### 8.3 URL configuration

Set **Site URL** to the staging app origin, and add these **Redirect URLs**:

```text
http://localhost:3000/auth/callback
http://localhost:3001/auth/callback
http://localhost:3002/auth/callback
https://<staging-domain>/auth/callback
https://<production-domain>/auth/callback
https://localhost/auth/callback
```

The last entry is for the Capacitor Android build, whose WebView origin is `https://localhost` with the configured `androidScheme: 'https'`. Add only the origins you actually use.

The app builds `redirectTo` as `<origin>/auth/callback?next=<path>`. Supabase must allow the `/auth/callback` path for each origin.

### 8.4 API / schema exposure

- Keep `public` exposed for PostgREST.
- **Do not add `private` to the exposed schema list.** The RLS helper functions live in `private` and are intentionally not RPC endpoints.
- Do not disable RLS.
- Do not add permissive `USING (true)` policies to make the UI work.

### 8.5 Staging data setup

After applying the migration:

1. Create/confirm the four users listed in section 10.
2. Insert a store owned by the owner UUID.
3. Insert `store_members` rows for the manager, cashier and staff UUIDs with the matching roles.
4. Ensure the owner also has an owner membership row, or rely on `stores.owner_id` (the app checks both).
5. Verify `private.is_store_owner` / `private.is_store_member` resolve for each user.
6. Run the catalog checks in `NEXT_STEPS.md` (12 policies, all `TO authenticated`, RLS enabled, no legacy public policies, `TRUNCATE` revoked).

### 8.6 Do not do these things

- Do not use a service-role key in the client.
- Do not put passwords in source, `.env.example`, logs, screenshots or Git.
- Do not commit `.env.local`.
- Do not apply the RLS migration to production as part of this auth task.
- Do not re-apply `20261109_production_hardened_rls.sql` after the secure migration.

---

## 9. Environment variables

### 9.1 Application (`.env.local`, ignored by Git)

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<staging-project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<staging-anon-or-publishable-key>
```

Rules:

- Use the **anon/publishable** key only.
- Never use `service_role` in the client.
- `NEXT_PUBLIC_*` values are inlined at build time for the static export; set them before `npm run build`.
- `.env*.local` is already ignored by `.gitignore`.

The current `.env.local` points at `https://cilhuetliroujvqnyyuz.supabase.co`, which has no application tables and Google disabled. Confirm whether that is the intended staging project; if not, replace the URL/key with the dedicated staging project's values.

### 9.2 Staging RLS harness (`tests/staging/rls-staging.mjs`)

```bash
STAGING_SUPABASE_URL=https://<staging-project-ref>.supabase.co
STAGING_SUPABASE_ANON_KEY=<staging-anon-key>
RLS_USER_A_EMAIL=<user-a-email>
RLS_USER_A_PASSWORD=<user-a-password>
RLS_USER_B_EMAIL=<user-b-email>
RLS_USER_B_PASSWORD=<user-b-password>
# Optional:
RLS_STAFF_EMAIL=<staff-email>
RLS_STAFF_PASSWORD=<staff-password>
```

Use throwaway staging passwords. Do not reuse production passwords. Do not save these values in the repository.

### 9.3 Current account identifiers (no passwords supplied)

| Role | Email | Auth user UUID |
| --- | --- | --- |
| Owner | `pandeypiyush2777@gmail.com` | `bd6a97ad-b1d4-4ca3-b030-091cc06faef0` |
| Manager | `backup02977@gmail.com` | `296b04fd-8197-43d2-a045-c9a5dbbf2072` |
| Cashier | `projectomega2777@gmail.com` | `f22e8ff6-0ff0-4435-92e3-d036c4a912a0` |
| Staff | `nicris07system@gmail.com` | `f9e5b6d8-0e7b-4bd6-8110-2165ec36ad2a` |

No passwords were provided, so valid-account testing is blocked. Set staging-only passwords in the Supabase Dashboard and keep them out of Git.

---

## 10. Exact manual test instructions

### 10.1 Preconditions

1. Use a dedicated throwaway staging project, not production.
2. Apply `RLS_MIGRATION.sql` (or `supabase/migrations/20261111_secure_rls_remediation.sql`) once; run it a second time to prove idempotency.
3. Confirm the three application tables exist and RLS is enabled.
4. Create/confirm the four users above in **Authentication → Users**.
5. Create a store owned by the owner UUID and `store_members` rows for manager/cashier/staff.
6. Ensure `private` is not in the exposed schemas.
7. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` to the staging project; restart the dev server.
8. Use a private window or clear site data between accounts. Supabase stores the session under an `sb-<project-ref>-auth-token` key; `kirana_assist_user` should never appear.
9. Do not use real customer data.

### 10.2 Unauthenticated and validation tests

1. Open `/` in a private window.
   - Expected: redirect to `/auth?next=%2F`.
2. Open `/portal`.
   - Expected: redirect to `/auth?next=%2Fportal`.
3. Open `/settings`.
   - Expected: redirect to `/auth?next=%2Fsettings`.
4. Open `/privacy` and `/account/delete`.
   - Expected: both render publicly.
5. On `/auth`, click **Sign In** with both fields empty.
   - Expected: "Enter your email address."
6. Enter a valid email and leave the password empty.
   - Expected: "Enter your password."
7. Enter `not-an-email` and any password.
   - Expected: "Enter a valid email address."
8. Toggle the password eye.
   - Expected: the field changes between masked and visible; the accessible label changes.
9. Enter the owner email with a deliberately wrong password.
   - Expected: "Invalid email or password." The Network tab shows `POST /auth/v1/token?grant_type=password` with HTTP 400.
   - Expected: no `kirana_assist_user` in localStorage.

### 10.3 Owner account

1. Sign in with `pandeypiyush2777@gmail.com` and its staging password.
   - Expected: redirect to `/` (or the `next` route).
   - Expected: the auth card shows the owner email and an **owner** badge when the `stores.owner_id` or `store_members` row is visible.
2. Refresh the page.
   - Expected: the session is restored; no login form flash; the user remains signed in.
3. Open `/portal`, `/settings`, `/mobile`, `/mobile/deals`, `/scan`.
   - Expected: authenticated pages render; no redirect to `/auth`.
4. Open `/auth` directly while signed in.
   - Expected: the signed-in profile card and store switcher render; the login form is not shown.
5. Click **Log Out**.
   - Expected: signed out; redirect to `/auth`; protected routes redirect again; refresh remains signed out.
6. Inspect localStorage.
   - Expected: no `kirana_assist_user`; the Supabase auth token is removed or invalidated.

### 10.4 Manager, Cashier and Staff accounts

Repeat 10.3 for each account, using a separate private window or after a full logout:

| Account | Email | Expected role badge | Expected UI behavior |
| --- | --- | --- | --- |
| Manager | `backup02977@gmail.com` | `manager` | Can use the app; RLS permits manager inventory operations including delete in the member store. |
| Cashier | `projectomega2777@gmail.com` | `cashier` | Can use the app; RLS permits read/write inventory but not delete in the member store. |
| Staff | `nicris07system@gmail.com` | `staff` | Can use the app; RLS permits read/write inventory but not delete or member management. |

Important:

- The role badge is display-only. The real test is whether the user's JWT can perform the operation against Supabase. Do not treat a badge as an authorization grant.
- If every account shows `staff`, the `store_members` rows are missing or not visible. Fix the staging data; do not add a client-side role override.
- If login succeeds but the inventory list is empty or shows local sample items, that is the pre-existing local-store-ID vs database-UUID mapping issue (section 11). It is not evidence that RLS passed or failed. Use the staging harness for RLS.

### 10.5 Session restoration and expiry

1. Sign in, then refresh the browser.
   - Expected: session restored from Supabase persistence.
2. Close the tab and reopen the app in the same browser profile.
   - Expected: session restored.
3. In DevTools, remove the Supabase auth token key (or wait for the access token to expire with an invalid refresh token).
   - Expected: the app clears the user, `AuthGate` redirects to `/auth`, and no demo user appears.
4. Sign in again, then use **Log Out**.
   - Expected: protected routes deny access immediately; refresh stays signed out.
5. Optional network test: go offline, click Log Out.
   - Expected: local session is cleared via the local-scope fallback; the UI signs out even if the server call fails.

### 10.6 Google OAuth (only after enabling the provider)

1. Enable Google in Supabase and add the redirect URLs from section 8.
2. Sign out and open `/auth` → **Google** → **Sign in with Google**.
   - Expected: redirect to Google consent.
3. Complete consent.
   - Expected: redirect to `/auth/callback?next=...`, then to the validated `next` path with a real Supabase session.
4. Cancel consent.
   - Expected: `/auth/callback` shows "Sign-in failed" with the provider error; no demo session.
5. Temporarily disable the provider and retry.
   - Expected: the app shows the friendly "not enabled" message and stays on `/auth`; it does not send the browser to raw Supabase JSON.

### 10.7 Live staging RLS harness

Only after the staging project has the schema, users and passwords:

```bash
# PowerShell example
$env:STAGING_SUPABASE_URL="https://<staging-ref>.supabase.co"
$env:STAGING_SUPABASE_ANON_KEY="<staging-anon-key>"
$env:RLS_USER_A_EMAIL="<user-a-email>"
$env:RLS_USER_A_PASSWORD="<user-a-password>"
$env:RLS_USER_B_EMAIL="<user-b-email>"
$env:RLS_USER_B_PASSWORD="<user-b-password>"
npm run test:rls:staging
```

Expected: exit code 0 and all executed assertions pass. If it prints `SKIP: missing staging configuration`, nothing was tested. Do not claim live RLS success until this command exits 0.

### 10.8 Protected-route denial summary

| Route | Signed out | Signed in |
| --- | --- | --- |
| `/` | redirect `/auth?next=%2F` | renders |
| `/portal` | redirect `/auth?next=%2Fportal` | renders |
| `/settings` | redirect `/auth?next=%2Fsettings` | renders |
| `/mobile` | redirect `/auth?next=%2Fmobile` | renders |
| `/mobile/deals` | redirect `/auth?next=%2Fmobile%2Fdeals` | renders |
| `/scan` | redirect `/auth?next=%2Fscan` | renders |
| `/auth` | renders login | renders profile/switcher |
| `/auth/callback` | callback card | callback card |
| `/privacy` | renders | renders |
| `/account/delete` | renders | renders |

All protected routes in the table were browser-verified for denial while signed out on the final `localhost:3003` run, and each preserved its exact `next` path.

---

## 11. Known limitations and remaining risks

1. **Valid-account testing is blocked.** No staging passwords were supplied. Valid login, logout, refresh, session restoration, expiry and four-role switching are implemented and statically tested but not live-verified.
2. **Google OAuth success is unverified.** `external.google` is `false` on the configured project. Only the failure path and the preflight were verified.
3. **Live staging RLS is unverified.** `npm run test:rls:staging` skipped with no request. The local embedded-PostgreSQL RLS suite passes, but that is not a live Supabase/PostgREST verification.
4. **The configured project has no application tables.** `stores`, `store_members` and `inventory_items` all return 404. The app falls back to local sample data, and the role code is designed to default to `staff` when the lookups fail. Apply the schema/migration to the dedicated staging project before testing.
5. **The configured project may not be the staging project.** `.env.local` points at `cilhuetliroujvqnyyuz.supabase.co`; confirm or replace it.
6. **The client-side guard is not a security boundary.** `AuthGate` improves UX and prevents accidental access, but a user can modify client code. RLS is the authorization boundary; do not remove or weaken it.
7. **Role display is informational.** The app derives it from `store_members`/`stores` for display only. It does not grant permissions. If the database is missing or the query is denied, the role falls back to `staff`.
8. **Local store IDs vs database UUIDs.** The local sample store IDs (`store-branch-1`, etc.) are not database UUIDs. `StorageService.getItems()` returns RLS-visible rows, then `InventoryContext` filters by the local `currentStore.id`; this pre-existing mapping issue can make the UI show local sample data or an empty list even when the database contains rows. It is outside the auth change set and must not be "fixed" by weakening RLS. Use the staging harness for RLS verification.
9. **Server API routes are session-less.** `src/app/api/items/route.ts` and `src/app/api/store/route.ts` call `StorageService` without a user JWT. They are not part of the auth flow and will be denied by strict RLS. The static-export app uses the client-side Supabase session for authenticated data. Do not rely on these routes for authenticated access.
10. **Account deletion is not implemented server-side.** The Settings "delete account" confirmation still signs the user out; it does not delete the Supabase Auth user or database rows. Real deletion requires a server-side admin/Edge Function with a service-role secret that never reaches the client. This was not changed as part of auth remediation.
11. **No password-reset or signup UI.** The app only signs in existing users. Supabase's email confirmation/recovery flows can be added later; the current login shows a clear "email not confirmed" message.
12. **No MFA.** Supabase MFA is not configured.
13. **Session storage is browser-local.** Supabase persists the session in localStorage by default. Protect the app from XSS and keep dependencies patched. No service-role key is present in the client.
14. **Pre-existing quality-gate failures remain.** `CameraScanner.tsx(458,13)` TypeScript error, `account/delete/page.tsx:108` ESLint error, and two hook warnings are unrelated to auth and were not introduced by this change set.
15. **The local sample store name "Ramesh Sharma" remains in sample data.** It is local store data, not an authenticated identity. No `DEMO_USER`, demo email or demo session remains.

---

## 12. Rollback

No database changes were made, so there is no SQL rollback.

If the auth change set must be reverted:

1. Revert the modified files listed in section 4.1 and remove the created files in section 4.2.
2. Do **not** restore the demo authentication path. If real auth cannot be deployed, keep the app fail-closed or keep it out of production.
3. If Google is misconfigured, disable the Google provider in Supabase; the app will show the friendly "not enabled" message.
4. If the app is pointed at the wrong project, correct `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` and rebuild. Do not add a service-role key to the client.

---

## 13. Readiness decision

**Auth code:** ready for staging review and live credential testing.
**Four-role RLS testing:** **not ready** until the dedicated staging project has:

1. The secure schema/migration applied.
2. The four users created/confirmed with staging passwords.
3. A store owned by the owner UUID and `store_members` rows for manager/cashier/staff.
4. Google enabled (if Google login is in scope) and the callback URLs allow-listed.
5. `STAGING_SUPABASE_URL`, `STAGING_SUPABASE_ANON_KEY` and test passwords supplied to the harness.

**Do not claim** that valid login, logout/refresh, four-role UI, Google OAuth or live RLS passed until the manual tests in section 10 and `npm run test:rls:staging` actually pass.

---

## Appendix A — Auth regression test coverage

`tests/android/auth-remediation.test.mjs` contains six tests:

1. **Real Supabase authentication is wired** — `signInWithPassword`, `signInWithOAuth`, `provider: 'google'`, `/auth/callback`, `getSession`, `onAuthStateChange`, `signOut`.
2. **Demo login and hardcoded demo identities are removed** — no `DEMO_USER`, demo email, `DEMO_OTP`, `loginWithGoogle` or `loginWithPhone` in auth/storage/sample/type sources; no `usr-${Date.now()}` fabrication.
3. **Email validation, password visibility and errors** — email regex, `showPassword`, `type={showPassword ? 'text' : 'password'}`, `Eye`/`EyeOff`, `authError`, `role="alert"`.
4. **Protected routes are guarded client-side** — `AuthGate` exists, `ClientShell` wraps content, redirects with `/auth?next=`.
5. **Session lifecycle, expiry handling and role derivation are fail-closed** — `persistSession`, `autoRefreshToken`, `detectSessionInUrl`, PKCE, loading state, `setUser(null)`, local-scope sign-out, `role: profile.role`, `role: 'staff'`, no `user_metadata.role`; callback uses `getSession`/`onAuthStateChange` and fails closed.
6. **No service-role key or demo fallback in auth sources** — no `service_role` / `SERVICE_ROLE` in auth, callback, client or gate sources.

## Appendix B — Commands run

```bash
npx tsc --noEmit
npm run lint
npm run build
npm test
npm run test:rls
npm run test:rls:staging
```

Browser checks were performed against local dev servers at `http://localhost:3002` (auth validation and OAuth failure paths) and `http://localhost:3003` (protected-route denial matrix) after clearing the corrupted `.next` cache. The production build was re-run after the auth changes and passed; only this report changed afterwards.

## Appendix C — Four-account verification matrix

| Account | Valid login | Logout | Refresh restore | Role badge | Protected routes | RLS harness |
| --- | --- | --- | --- | --- | --- | --- |
| Owner `pandeypiyush2777@gmail.com` | **Not run** (no password) | **Not run** | **Not run** | **Not run** (schema absent) | Denial verified when signed out | **Not run** |
| Manager `backup02977@gmail.com` | **Not run** (no password) | **Not run** | **Not run** | **Not run** (schema absent) | Denial verified when signed out | **Not run** |
| Cashier `projectomega2777@gmail.com` | **Not run** (no password) | **Not run** | **Not run** | **Not run** (schema absent) | Denial verified when signed out | **Not run** |
| Staff `nicris07system@gmail.com` | **Not run** (no password) | **Not run** | **Not run** | **Not run** (schema absent) | Denial verified when signed out | **Not run** |

The table is intentionally explicit: absence of a live test is not a pass.

## Appendix D — Staging-only store/membership template

Run this **only in the dedicated staging project**, after the four auth users exist and after the secure migration has been applied. It inserts test data; it does not change schema or RLS. Do not run it in production.

```sql
-- Fixed store id makes this template re-runnable.
insert into public.stores (id, owner_id, name, owner_name, phone, address)
values (
  '00000000-0000-4000-8000-000000000001',
  'bd6a97ad-b1d4-4ca3-b030-091cc06faef0',
  'KiranaAssist Staging Store',
  'Staging Owner',
  '+910000000000',
  'Staging only — no real customer data'
)
on conflict (id) do update
set owner_id = excluded.owner_id,
    name = excluded.name,
    owner_name = excluded.owner_name,
    phone = excluded.phone,
    address = excluded.address;

insert into public.store_members (store_id, user_id, role)
values
  ('00000000-0000-4000-8000-000000000001', 'bd6a97ad-b1d4-4ca3-b030-091cc06faef0', 'owner'),
  ('00000000-0000-4000-8000-000000000001', '296b04fd-8197-43d2-a045-c9a5dbbf2072', 'manager'),
  ('00000000-0000-4000-8000-000000000001', 'f22e8ff6-0ff0-4435-92e3-d036c4a912a0', 'cashier'),
  ('00000000-0000-4000-8000-000000000001', 'f9e5b6d8-0e7b-4bd6-8110-2165ec36ad2a', 'staff')
on conflict (store_id, user_id) do update
set role = excluded.role;
```

Verify the memberships before testing:

```sql
select m.user_id, m.role, s.name
from public.store_members m
join public.stores s on s.id = m.store_id
where m.store_id = '00000000-0000-4000-8000-000000000001'
order by m.role;
```

Expected: four rows (`owner`, `manager`, `cashier`, `staff`) for the four UUIDs above. If the rows exist but a signed-in user still sees `staff`, check the `store_members_select_policy` and the `private.is_store_member` helper; do not add a client-side role override.
