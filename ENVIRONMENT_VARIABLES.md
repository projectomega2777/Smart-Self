# Environment Variables Guide — KiranaAssist

This document catalogs every environment variable used by **KiranaAssist** across client builds, server-side routes, Capacitor Android builds, and verification/staging test suites.

---

## Security Rules (Mandatory)

1. **Never put secrets in `NEXT_PUBLIC_*` variables.** Next.js inlines all `NEXT_PUBLIC_*` values into the static client bundle (`out/_next/static/chunks/*.js`) and the Capacitor Android APK (`android/app/src/main/assets/public/`).
2. **Never expose `SUPABASE_SERVICE_ROLE_KEY` in client code, `.env.example`, or `.env.local`.** Automated checks in `tests/android/security-rls.test.mjs` and `tests/android/adversarial-security-assurance.test.mjs` fail if `service_role` or `SUPABASE_SERVICE_ROLE_KEY` appears in client files or `.env*` assignments.
3. **Never prefix `GOOGLE_CLOUD_VISION_API_KEY` with `NEXT_PUBLIC_`.** The deprecated `NEXT_PUBLIC_GOOGLE_CLOUD_VISION_API_KEY` entry was removed from `.env.example`. `tests/android/android-suite.test.mjs` enforces that `NEXT_PUBLIC_GOOGLE_CLOUD_VISION_API_KEY` is never set in `.env.local` and that the key never appears in `out/_next/static/chunks/`.
4. **Never commit `.env*.local` files.** `.gitignore` excludes `.env*.local`. Only `.env.example` (with placeholder/empty values) is tracked in Git.

---

## 1. Client-Public Variables (`NEXT_PUBLIC_*`)

These variables are embedded into the Next.js static export (`output: 'export'`) and Android APK at build time. Only values safe for public client distribution (protected by Supabase Row Level Security) belong here.

| Variable | Required | Used In | Description |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes (for cloud sync/auth) | `src/lib/supabase.ts`, `src/context/AuthContext.tsx`, `src/app/auth/callback/page.tsx` | Your Supabase project URL (e.g., `https://<project-ref>.supabase.co`). If unset or left as the `your-supabase-project` placeholder, `isSupabaseConfigured` evaluates to `false` and the app runs in local/unconfigured mode. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes (for cloud sync/auth) | `src/lib/supabase.ts` | Public Supabase `anon` / publishable key. All data access is enforced by PostgreSQL RLS and `private.*` security-definer helpers. |
| `NEXT_PUBLIC_DEFAULT_STORE_ID` | Optional | `.env.example` | Optional/legacy default store UUID placeholder for environment setup. Not directly referenced in `src/` runtime code. |

---

## 2. Server-Only Variables (Never `NEXT_PUBLIC_*`)

These variables are read only on the server (or in Node.js scripts) and are **excluded** from static client bundles and Android APKs.

| Variable | Required | Used In | Description |
| --- | --- | --- | --- |
| `GOOGLE_CLOUD_VISION_API_KEY` | Optional | `src/app/api/scan/route.ts` | Server-side Google Cloud Vision REST API key for image OCR. Note: In static export / Capacitor APK builds (`output: 'export'`), Next.js API routes are not bundled; offline heuristic OCR (`parseKiranaOcrText`) is used instead. |

---

## 3. Build & Runtime Tooling Variables

| Variable | Required | Used In | Description |
| --- | --- | --- | --- |
| `BUILD_TARGET` | Optional | `package.json` (`build:android`) | Set to `android` via `cross-env` when running `npm run build:android` before `npx cap sync android`. |
| `NODE_ENV` | Automatic | `src/components/PwaInstallPrompt.tsx`, `src/lib/mutation-queue.ts` | Standard Node/Next.js environment mode (`development`, `production`, `test`). |
| `NODE_TEST_CONTEXT` | Automatic (Node test runner) | `src/lib/mutation-queue.ts` | Automatically set by `node --test` to identify test-runner execution. |

---

## 4. Staging & Integration Test Variables (Non-Production Only)

These variables are used exclusively by optional staging/live-PostgreSQL test scripts (`npm run test:rls:staging`, `npm run test:pg:concurrency`, and optional live-PG checks in `tests/inventory/cancellation-concurrency.test.mjs`). **They are not required for unit/PGlite CI checks and must never point to production.**

| Variable | Used In | Description |
| --- | --- | --- |
| `TEST_DATABASE_URL` | `tests/staging/postgres-concurrency-integration.test.mjs`, `tests/inventory/cancellation-concurrency.test.mjs` | PostgreSQL connection string for a dedicated local or staging test database. If unset, `test:pg:concurrency` exits with code `2` (`BLOCKED / NOT VERIFIED`). |
| `DATABASE_URL` | `tests/staging/postgres-concurrency-integration.test.mjs`, `tests/inventory/cancellation-concurrency.test.mjs` | Fallback PostgreSQL connection string if `TEST_DATABASE_URL` is unset. |
| `ALLOW_NON_PROD_CONFIRM` | `tests/staging/postgres-concurrency-integration.test.mjs` | Safety guard: must be `'true'` if `DB_URL` matches `/prod\|production\|supabase\.co.*postgres/i`, otherwise the script refuses to run. |
| `STAGING_SUPABASE_URL` | `tests/staging/rls-staging.mjs` | URL of a throwaway Supabase staging project with RLS migrations applied. |
| `STAGING_SUPABASE_ANON_KEY` | `tests/staging/rls-staging.mjs` | Public `anon` key of the staging Supabase project. |
| `RLS_USER_A_EMAIL` / `RLS_USER_A_PASSWORD` | `tests/staging/rls-staging.mjs` | Confirmed test user A credentials (Store A owner) for live PostgREST RLS verification. |
| `RLS_USER_B_EMAIL` / `RLS_USER_B_PASSWORD` | `tests/staging/rls-staging.mjs` | Confirmed test user B credentials (Store B owner) for cross-tenant isolation verification. |
| `RLS_STAFF_EMAIL` / `RLS_STAFF_PASSWORD` | `tests/staging/rls-staging.mjs` | Optional confirmed staff user credentials for role-based RLS verification. |

---

## Setup Instructions

1. Copy `.env.example` to `.env.local`:
   ```bash
   cp .env.example .env.local
   ```
2. Fill in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from your Supabase project's **Settings → API** page.
3. In Supabase **Authentication → URL Configuration**, add `<your-origin>/auth/callback` to Redirect URLs.
4. Only set `GOOGLE_CLOUD_VISION_API_KEY` if deploying a Node.js server runtime that serves `/api/scan`.
