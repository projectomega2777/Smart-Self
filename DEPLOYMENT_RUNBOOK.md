# KiranaAssist — Deployment Runbook

**Target Stack:** Next.js 14 Static Export (`out/`) on Vercel (or Capacitor 8 Android) + Supabase PostgreSQL 17  
**References:** `DATABASE_MIGRATION_GUIDE.md`, `ROLLBACK_GUIDE.md`, `ENVIRONMENT_VARIABLES.md`

---

## 1. Pre-Deployment Checklist

1. Confirm CI workflow (`.github/workflows/ci.yml`) is green on the exact commit SHA to be deployed.
2. Confirm Supabase project backup is recent and restorable.
3. Verify environment variables in the target hosting provider (see `ENVIRONMENT_VARIABLES.md`):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `GOOGLE_CLOUD_VISION_API_KEY` (server-only, if `/api/scan` is hosted on a Node runtime)
4. Verify Supabase Auth **URL Configuration** includes `<origin>/auth/callback`.

---

## 2. Database Migration Rollout (Staging First, Then Production)

1. Follow `DATABASE_MIGRATION_GUIDE.md` to apply pending migrations in exact lexicographical order via Supabase MCP `apply_migration` (recommended over `supabase db push` when duplicate 8-digit prefixes `20261119`, `20261120`, `20261122` exist on an untracked baseline).
2. Run `supabase/audit_rls_and_grants.sql` (read-only) and verify all **7 `ASSERTION PASS`** notices.
3. On **staging only**, run `npm run test:rls:staging` and `TEST_DATABASE_URL=... node tests/staging/postgres-concurrency-integration.test.mjs`.

---

## 3. Application Deployment & Post-Deployment Smoke Test

1. Deploy static export / Vercel build for the verified commit.
2. Verify HTTPS reachability, `/auth` sign-in, `/auth/callback`, store switching, `/inventory`, `/purchases`, POS billing, and offline queue sync.
3. Confirm no unexpected `42501` / `500` errors in Supabase and hosting logs.
4. If any critical failure occurs, stop rollout and execute `ROLLBACK_GUIDE.md`.
