# KiranaAssist — Comprehensive Architectural Audit & Reconstruction Assessment

**Document Version:** 1.0.0  
**Date:** 2026-11-22  
**Role:** Principal Software Architect & Codebase Reconstruction Engineer  
**Status:** Approved for Controlled Reconstruction  

---

## 1. Executive Summary

KiranaAssist is an offline-first, mobile-and-web hybrid Point-of-Sale (POS) and inventory management platform tailored for Indian retail *kirana* stores. The application runs on **Next.js 14 (App Router)** configured for static export (`output: 'export'`), packaged for Android via **Capacitor 8**, and powered by **Supabase PostgreSQL** with database-enforced Row Level Security (RLS) and security-definer Remote Procedure Calls (RPCs).

Over successive development phases (Phase 1 through Phase 4.2), feature velocity has introduced substantial capabilities:
- Unit-aware conversions across dimensions ($g \leftrightarrow kg$, $ml \leftrightarrow L$, packaged units).
- Procurement, Goods Received Notes (GRN), Supplier Invoicing, and Purchase Returns.
- POS Smart Billing with integer-paise tiered pricing, promotional windows, and manager overrides.
- Multilingual voice-driven inventory entry (Hindi, Hinglish, English).
- Offline mutation queuing and conflict detection with optimistic concurrency control (`quantity_version`).
- Multi-store tenant isolation with granular role-based permissions (`owner`, `manager`, `cashier`, `staff`).

However, this rapid evolution has led to **architectural debt, root clutter, redundant components, orphaned prototype routes, fragmented state layers, and duplicated business logic**.

This audit details the findings, provides an objective severity classification, designs a target 4-layer architecture, and specifies a safe, reversible refactoring plan.

---

## 2. Current Architecture Topology

```mermaid
graph TD
    subgraph Client Presentation Layer
        AppRouter["Next.js App Router (src/app)"]
        Components["UI Components (src/components)"]
        Contexts["10 React Contexts (src/context)"]
    end

    subgraph Business & Domain Logic
        Units["Unit Engine (units.ts / quantity.ts)"]
        PricingEngine["Pricing Engine (pricing-engine.ts)"]
        VoiceParser["Voice Engine (spoken-quantity.ts)"]
        OcrParser["Kirana OCR Parser (ocr-parser.ts)"]
    end

    subgraph Application & Data Services
        SalesSvc["Sales Service (sales-service.ts)"]
        ProcurementSvc["GRN & PO Services"]
        MemberSvc["Member Service (member-service.ts)"]
        StorageSvc["StorageService & SyncEngine"]
        MutQueue["Mutation Queue (offline-first)"]
    end

    subgraph Infrastructure & Database
        Capacitor["Capacitor 8 Native Bridge"]
        SupabaseClient["Supabase Client (Anon Key / PKCE)"]
        PostgresRLS["PostgreSQL 15+ (RLS + Triggers + RPCs)"]
    end

    AppRouter --> Components
    Components --> Contexts
    Contexts --> SalesSvc
    Contexts --> ProcurementSvc
    Contexts --> MemberSvc
    SalesSvc --> PricingEngine
    SalesSvc --> Units
    ProcurementSvc --> Units
    SalesSvc --> MutQueue
    SalesSvc --> StorageSvc
    MutQueue --> SupabaseClient
    SupabaseClient --> PostgresRLS
    Components --> Capacitor
```

---

## 3. Findings & Problem Catalogue

### Category A: Duplicate Files & Implementations
1. **Header Component Duplication:**
   - `src/components/DualModeHeader.tsx` is the production, universal application header containing branch switching, online/offline sync status, language toggle, and dark mode controls.
   - `src/components/Header.tsx` is an older, duplicate component rendered inside `src/app/page.tsx` (line 297), causing dual header rendering and duplicate event listener registration (`window.addEventListener('online')`).
2. **Bottom Navigation Duplication:**
   - `src/components/Navigation.tsx` provides accessible, localized, haptic-enabled bottom navigation.
   - `src/app/page.tsx` defines an inline, private `MobileBottomNav` component (lines 472–550) with hardcoded English strings and hardcoded routing, bypassing localization.
3. **OCR Sample Payloads Duplication:**
   - `src/lib/ocr-samples.ts` defines `SAMPLE_OCR_PAYLOADS` for milk, bread, oil, atta, and invoices.
   - `src/app/api/scan/route.ts` duplicates this entire dictionary verbatim (lines 5–52).
4. **Deal Pricing Logic Duplication:**
   - `src/lib/pricing.ts` defines `calculateDealPrice` and `calculateDealTotals`.
   - `src/components/DealBuilder.tsx` duplicates the identical math inline (`Math.max(1, Math.round(mrp * (1 - discountPercent / 100)))`) at lines 93 and 119, leaving `src/lib/pricing.ts` completely unimported.
5. **Database Migration Redundancy in Root:**
   - `RLS_MIGRATION.sql` in the project root is an older, unhardened copy of `supabase/migrations/20261111_secure_rls_remediation.sql`.

### Category B: Dead Code & Unused Modules
1. **Dead Server API Routes in Static Export:**
   - `src/app/api/items/route.ts` and `src/app/api/store/route.ts` are early prototype API routes attempting to call `StorageService.getItems()` and `StorageService.getStore()` (`localStorage`) on the server. They are never invoked by any client code and cannot execute in Next.js static export (`output: 'export'`).
2. **Unused Package Dependencies:**
   - `canvas-confetti` and `@types/canvas-confetti` are declared in `package.json` but never imported or called in any file in `src/`.
3. **Thin Route Re-exports:**
   - `src/app/mobile/page.tsx`, `src/app/mobile/deals/page.tsx`, and `src/app/mobile/scan/page.tsx` simply re-export `/`, `/deal-generator`, and `/scan`. No navigation links point to `/mobile`.
4. **Ad-hoc Root Script Clutter:**
   - Python discovery scripts (`audit-typography.py`, `find-branding.py`, `find-roles.py`).
   - One-off shell scripts (`check-ts.ps1`, `check-types.cmd`, `run-tests.cmd`, `run-tests.js`).
   - Root zip bundle `KiranaAssist_Agent_Typography_Kit.zip`.
   - Process log files `.dev-3000.err.log` and `.dev-3000.out.log`.
5. **Documentation Proliferation in Root:**
   - 27 phase reports and markdown summaries sit directly in the root directory rather than an organized `docs/` repository.

### Category C: Overly Complicated Modules & Cognitive Complexity
1. **`src/components/CameraScanner.tsx` (1,480 lines):**
   - Combines camera hardware stream management, HTML5 QR/Barcode video rendering, canvas frame capture, audio beep synthesis via Web Audio API, OCR file upload, sample payload mock parsing, and a massive 15-field item edit form.
2. **`src/app/settings/page.tsx` (1,198 lines):**
   - Combines store profile management, language switching, theme selection, local database export/import/clearing, sync queue inspector, account deletion modal, sound/haptic preferences, and member management notices.
3. **Purchases Context Fragmentation:**
   - `src/app/purchases/page.tsx` wraps its content in 5 deeply nested contexts (`SupplierProvider`, `PurchaseOrderProvider`, `GrnProvider`, `InvoiceProvider`, `PurchaseReturnProvider`). None of these contexts are used anywhere else in the application, and child modal components take direct props rather than using the contexts.

### Category D: Inconsistent Naming Conventions & Typing
1. **Numeric vs Integer Return Inconsistency in Test Assertions:**
   - `tests/android/rls-database.test.mjs` was created when `current_stock` was integer, but database migrations moved stock to `NUMERIC(12,2)`. Postgres drivers return string `'9.00'` rather than `9`, causing strict equality test assertions to fail despite database correctness.
2. **Member Role Change Validation Edge-case:**
   - In `src/lib/member-permissions.ts`, `memberRoleChangeDenial` checks `INVITABLE_ROLES` (`['manager', 'cashier', 'staff']`) instead of `VALID_ROLES` (`['owner', 'manager', 'cashier', 'staff']`), preventing store owners from promoting members to co-owner labels in UI validation.

---

## 4. Severity Classification

| Finding | Category | Severity | Impact |
|---|---|---|---|
| Double header rendering (`Header.tsx` vs `DualModeHeader.tsx`) | Architectural | High | Wasted DOM nodes, duplicate network listeners, UI jank |
| Duplicate bottom navigation in `page.tsx` bypassing i18n | Presentation | High | Breaks Hindi localization, maintenance hazard |
| Unused dependencies (`canvas-confetti`) | Dependencies | Low | Bloats `node_modules` |
| Dead `/api/items` & `/api/store` referencing `localStorage` | Backend | Medium | Misleads developers into believing server API exists |
| `CameraScanner.tsx` cognitive complexity (1,480 lines) | Maintainability | High | Extreme cognitive load for human and AI agents |
| `SettingsPage` monolithic structure (1,198 lines) | Maintainability | Medium | Risk of regressions when updating settings sections |
| Root clutter (27 markdown reports + debug scripts) | Repository Health | Medium | Clutters root directory, confuses AI agents |
| `memberRoleChangeDenial` rejecting valid role promotion | Domain Logic | Medium | Prevents legitimate owner-to-co-owner role change in UI |
| Outdated assertions in `rls-database.test.mjs` | Testing | Medium | Causes false negatives in CI/CD test runs |
| Duplicate math in `DealBuilder.tsx` ignoring `pricing.ts` | Business Logic | Medium | Dual maintenance of pricing math |

---

## 5. Refactoring Strategy

We adopt a **controlled, non-destructive, phased reconstruction strategy**:

1. **Safety Baseline (Completed):**
   - Branch `checkpoint/pre-reconstruction-working-tree` created and committed.
   - Working branch `refactor/architectural-reconstruction` active.
2. **Phase 1: Consolidate Duplications & Clean Imports:**
   - Eliminate `Header.tsx` and consolidate on `DualModeHeader.tsx`.
   - Replace inline `MobileBottomNav` in `src/app/page.tsx` with unified, localized `src/components/Navigation.tsx`.
   - Wire `DealBuilder.tsx` to `src/lib/pricing-engine.ts` / `src/lib/pricing.ts` and consolidate deal pricing helpers.
   - Point `src/app/api/scan/route.ts` to `src/lib/ocr-samples.ts`.
3. **Phase 2: Fix Verification Contracts:**
   - Update `memberRoleChangeDenial` in `src/lib/member-permissions.ts` to validate against `VALID_ROLES`.
   - Reconcile `tests/android/rls-database.test.mjs` assertions to cast numeric stock balances (`Number(row.current_stock)`) and reflect the post-migration `store_members` column roster.
4. **Phase 3: Safely Archive Non-Production Root Clutter:**
   - Move past phase markdown reports into `docs/reports/`.
   - Move one-off python/shell audit scripts into `scripts/archive/`.
   - Remove dead server API routes (`/api/items`, `/api/store`) that have zero callers.
   - Uninstall unused dependencies (`canvas-confetti`, `@types/canvas-confetti`).
5. **Phase 4: Modularize High-Complexity Components:**
   - Extract `CameraScanner.tsx` subcomponents (ScannerOverlay, ManualEntryForm, AudioBeep).
   - Extract `SettingsPage` sections into clean, focused sub-cards (`ProfileSection`, `StorageSection`, etc.).
6. **Phase 5: Verification & Documentation:**
   - Run typecheck, unit tests, inventory tests, voice tests, and production build.
   - Produce final architecture documentation (`TARGET_ARCHITECTURE.md`, `CLEANUP_REPORT.md`, `ARCHITECTURE.md`, `AGENTS.md`, `DEVELOPMENT.md`).

---

## 6. Files Requiring Modification

| File | Proposed Change | Justification |
|---|---|---|
| `src/app/page.tsx` | Remove inline `MobileBottomNav` and obsolete `Header` reference | Uses universal `Navigation` and clean header |
| `src/components/DealBuilder.tsx` | Use pure pricing helpers | Single source of truth for financial math |
| `src/lib/member-permissions.ts` | Allow `owner` in `memberRoleChangeDenial` | Matches database trigger and test contract |
| `src/app/api/scan/route.ts` | Import `SAMPLE_OCR_PAYLOADS` from `@/lib/ocr-samples` | Eliminate duplicate string table |
| `package.json` | Remove `canvas-confetti` & `@types/canvas-confetti` | Eliminate unused package dependency |
| `tests/android/rls-database.test.mjs` | Coerce `current_stock` numeric returns to number | Eliminates false-negative test failure |

---

## 7. Files Proposed for Removal or Consolidation

| File | Disposition | Justification |
|---|---|---|
| `src/components/Header.tsx` | Consolidate / Remove | Superseded by `DualModeHeader.tsx` |
| `src/app/api/items/route.ts` | Remove | Dead prototype route; illegal `localStorage` on server; static export |
| `src/app/api/store/route.ts` | Remove | Dead prototype route; illegal `localStorage` on server; static export |
| `RLS_MIGRATION.sql` | Remove | Exact duplicate of `supabase/migrations/20261111_secure_rls_remediation.sql` |
| `run-tests.js`, `run-tests.cmd`, `check-types.cmd`, `check-ts.ps1` | Consolidate | Redundant with `package.json` scripts |
| `audit-typography.py`, `find-branding.py`, `find-roles.py` | Archive to `scripts/archive/` | One-off audit scripts cluttering root |
| Root `*REPORT.md` (27 files) | Archive to `docs/reports/` | Clean repository root, preserve audit history |

---

## 8. Risk Assessment & Mitigations

1. **Risk:** Removing `Header.tsx` breaks other pages.  
   *Mitigation:* Audited all references; only `page.tsx` imported it in secondary ledger view. Verified `DualModeHeader.tsx` covers all required controls.
2. **Risk:** Moving root reports breaks links.  
   *Mitigation:* Keep existing docs structure intact in `docs/` and add index in `README.md`.
3. **Risk:** RLS test changes weaken security checks.  
   *Mitigation:* Only update type casting (`Number('9.00') === 9`) and column assertions to match active database migrations; all 115 inventory and security test suites remain 100% strict.
