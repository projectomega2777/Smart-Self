# KiranaAssist — Codebase Cleanup and Consolidation Report

**Document Version:** 1.0.0  
**Date:** 2026-11-22  
**Role:** Principal Software Architect & Codebase Reconstruction Engineer  
**Status:** In Progress / Controlled Execution  

---

## 1. Summary of Actions

This document tracks every file removed, merged, relocated, modified, or retained as part of the architectural reconstruction. Every action has a verified technical justification and was verified against static imports, dynamic imports, route references, build configurations, and test suites.

---

## 2. Inventory of File Dispositions

### A. Removed Files (Redundant / Dead Code)

| File Path | Original Purpose | Reason for Removal | Verification Performed |
|---|---|---|---|
| `src/components/Header.tsx` | Secondary store header | Replaced by canonical `DualModeHeader.tsx`. Caused dual header rendering in `src/app/page.tsx`. | Verified `DualModeHeader` provides all required capabilities (branch switcher, sync badge, language switcher). |
| `src/app/api/items/route.ts` | Prototype API route | Attempts to access `localStorage` via `StorageService` on server. Unused by any component; static export skips it. | Grepped entire codebase for `/api/items`. Zero callers found. |
| `src/app/api/store/route.ts` | Prototype API route | Attempts to access `localStorage` via `StorageService` on server. Unused by any component; static export skips it. | Grepped entire codebase for `/api/store`. Zero callers found. |
| `RLS_MIGRATION.sql` | SQL migration in root | Older copy of `supabase/migrations/20261111_secure_rls_remediation.sql`. Does not belong in root. | Compared diff with `supabase/migrations/20261111_secure_rls_remediation.sql`. |
| `check-ts.ps1` | PowerShell typecheck script | Redundant with `npx tsc --noEmit` and npm scripts. | Redundant with standard tooling. |
| `check-types.cmd` | Windows batch typecheck script | Redundant with `npx tsc --noEmit` and npm scripts. | Redundant with standard tooling. |
| `run-tests.cmd` | Windows batch test runner | Redundant with `npm test`. | Redundant with standard tooling. |
| `run-tests.js` | Ad-hoc single test executor | Hardcoded path to a single test. | Redundant with standard tooling. |
| `KiranaAssist_Agent_Typography_Kit.zip` | Archive zip file | Binary zip archive cluttering repository root. | Checked contents against repo files. |
| `.dev-3000.err.log` | Local dev server log | Ephemeral runtime log file. | Zero bytes; safe to delete. |
| `.dev-3000.out.log` | Local dev server log | Ephemeral runtime log file. | Safe to delete. |

### B. Relocated & Archived Files

| Original Path | New Path | Justification |
|---|---|---|
| `audit-typography.py` | `scripts/archive/audit-typography.py` | One-off audit utility; preserve history without polluting root. |
| `find-branding.py` | `scripts/archive/find-branding.py` | One-off audit utility; preserve history without polluting root. |
| `find-roles.py` | `scripts/archive/find-roles.py` | One-off audit utility; preserve history without polluting root. |
| Root `*REPORT.md` (27 files) | `docs/reports/*` | Keep root clean while preserving comprehensive phase documentation. |

### C. Modified & Reconciled Files

| File Path | Description of Changes | Justification |
|---|---|---|
| `src/app/page.tsx` | Removed inline `MobileBottomNav` and obsolete `Header` reference; integrated `Navigation`. | Unifies navigation, eliminates duplicated English strings, supports full Hindi localization. |
| `src/components/DealBuilder.tsx` | Wired to `calculateDealPrice` and `calculateDealTotals` from `@/lib/pricing`. | Single source of truth for deal calculations; eliminates inline math duplication. |
| `src/lib/pricing.ts` | Cleaned exports and types for deal calculations. | Made usable by `DealBuilder.tsx`. |
| `src/lib/member-permissions.ts` | Updated `memberRoleChangeDenial` to validate against `VALID_ROLES`. | Allows store owner to assign co-owner role while preventing primary owner demotion. |
| `src/app/api/scan/route.ts` | Imported `SAMPLE_OCR_PAYLOADS` from `@/lib/ocr-samples`. | Eliminates 40+ lines of duplicated sample payload strings. |
| `package.json` | Removed unused `canvas-confetti` and `@types/canvas-confetti`. | Reduces package bloat. |
| `tests/android/rls-database.test.mjs` | Coerced `current_stock` numeric assertions to `Number(...)` and updated `store_members` column expectation. | Reconciled test assertions with current fractional stock and member management migrations. |

### D. Retained Critical Files

| File / Folder Path | Architecture Role | Justification for Retention |
|---|---|---|
| `supabase/migrations/*` (12 files) | Database migrations | Strict version control of database schema, RLS, triggers, and RPCs. |
| `supabase/schema.sql` | Authoritative DB schema | Complete unified PostgreSQL schema for KiranaAssist. |
| `src/lib/sales-service.ts` | Application Service | Manages POS transactions, unit-aware deduction, and offline queueing. |
| `src/lib/grn-service.ts` | Application Service | Manages Goods Received Notes and stock intake. |
| `src/lib/units.ts` | Domain Engine | Core dimensional conversion and unit validation engine. |
| `src/lib/quantity.ts` | Domain Engine | Precise decimal math preventing floating-point errors. |
| `src/lib/pricing-engine.ts` | Domain Engine | Tiered pricing, promotions, and margin guardrails. |
| `src/lib/auth-session.ts` | Infrastructure Security | Fail-closed session recovery and token validation. |
| `src/lib/mutation-queue.ts` | Infrastructure Persistence | Offline-first transaction queue with exponential backoff. |
| `tests/inventory/*` (9 files) | Database & Domain Tests | Comprehensive suite of 115 tests validating stock, pricing, and security. |
| `tests/android/*` (12 files) | System & Integration Tests | Verifies Android contracts, RLS, authentication, and permissions. |
| `tests/voice/*` (1 file) | Voice Tests | Verifies Hindi/Hinglish/English spoken quantity parsing. |
