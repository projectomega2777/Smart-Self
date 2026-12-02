# KiranaAssist — Final Test Report

**Date:** 2026-12-02  
**Branch:** `main` (`7553319` + Post-Phase 4.5 Release Hardening)

---

## 1. Automated Verification Gates Executed on `main` (Post-Final Edit)

| Command | Scope / Engine | Exit Code | Pass / Total | Notes |
|---|---|---|---|---|
| `npx tsc --noEmit` | TypeScript 5 (`strict`) | `0` | **PASS** | Zero type errors |
| `npm run lint` | ESLint / Next.js | `0` | **PASS** | Zero errors; 1 intentional `@next/next/no-img-element` warning (`src/components/CameraScanner.tsx:904`) |
| `npm run test:voice` | Node unit tests | `0` | **13 / 13 PASS** | English, Hinglish, Hindi numbers, fractions, Devanagari, ambiguity rejection |
| `npm run test:rls` | PGlite v0.5.16 + unit | `0` | **37 / 37 PASS** | RLS, role matrix, private schema isolation, authorization error handling |
| `npm test` | PGlite + Android/PWA/unit | `0` | **138 / 138 PASS** | Adversarial security, auth, offline cache isolation, scanner, dashboard, member permissions |
| `npm run test:inventory` | PGlite v0.5.16 + unit | `0` | **256 / 256 PASS** | Includes `phase4.5-security-remediation.test.mjs`, `rls-private-schema-compatibility.test.mjs`, INR math, units, GRN, POS |
| `npm run build` | Next.js 14 Static Export | `0` | **PASS (20/20 routes)** | `ignoreDuringBuilds: false` and `ignoreBuildErrors: false` enforced during build |
| `git diff --check` | Git whitespace/conflict check | `0` | **PASS** | Clean |

---

## 2. Live PostgreSQL & Remote Staging Verification

| Check | Target | Status | Notes |
|---|---|---|---|
| `supabase/audit_rls_and_grants.sql` | Live PostgreSQL 19.0 (`127.0.0.1:5433/kirana_test`) | **7 / 7 PASS** (on `7553319`) | Verified 21 tables, 58 policies, 20 `SECURITY DEFINER` functions (`search_path=""`), 17 routines |
| `tests/staging/postgres-concurrency-integration.test.mjs` (Scenarios 1–11) | Live PostgreSQL 19.0 (`127.0.0.1:5433/kirana_test`) | **11 / 11 PASS** (on `7553319`) | Multi-PID TCP (`5740`, `20356`) sales, cancel, `pg_locks`, `REPEATABLE READ`, offline ticket replay |
| `tests/staging/postgres-concurrency-integration.test.mjs` (Scenarios 12–13) | Live PostgreSQL | **NOT RUN** | Newly added GRN & Purchase Return multi-PID TCP scenarios passed `node --check` and PGlite (`256/256`); await live `TEST_DATABASE_URL` run |
| `npm run test:rls:staging` | Remote Supabase Staging | **NOT RUN** | Smart Self staging project (`upnyfzqdrbshmewceuyj`) not connected in current `supabase_mcp` session |
