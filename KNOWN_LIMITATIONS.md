# KiranaAssist — Known Limitations

**Date:** 2026-12-02

1. **Remote Supabase Staging Verification Pending:** `npm run test:rls:staging` has not been executed because Smart Self staging credentials (`upnyfzqdrbshmewceuyj`) are not connected in the current `supabase_mcp` session.
2. **Live Multi-PID GRN / Purchase Return Concurrency (Scenarios 12–13):** Verified `13/13 PASS` on local live PostgreSQL 19.0 (`127.0.0.1:5433/kirana_test`, Session PIDs `9328`, `7136`); remote Supabase staging re-run remains pending staging access.
3. **Static Export API Route Limitation:** `next.config.mjs` uses `output: 'export'` for Capacitor/static hosting; `/api/scan` requires a Node.js server runtime for Cloud Vision OCR, while static/APK builds automatically use the offline heuristic OCR parser (`parseKiranaOcrText`).
4. **AuthContext React Hook Mount Tests:** `AuthContext.tsx` session/store-switch logic is verified by code inspection and `MutationQueue`/`StorageService` unit tests rather than a React DOM mount test.
5. **Pre-Existing ESLint Image Warning:** `src/components/CameraScanner.tsx:904` retains `@next/next/no-img-element` warning (intentional for static export `unoptimized: true`).
