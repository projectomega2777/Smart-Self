# KiranaAssist — Universal Agent Instructions

**Target Audience:** Autonomous Coding Agents, AI Assistants, and LLM Engineering Tools  
**Repository:** KiranaAssist  
**Technology Stack:** Next.js 14 (App Router, Static Export), React 18, TypeScript 5, Tailwind CSS, Capacitor 8, Supabase PostgreSQL  

---

## 1. Architectural Guardrails & Golden Rules

1. **Simplicity Over Abstraction:** Do not invent unnecessary design patterns or wrapper classes. Every abstraction must solve a verified problem.
2. **Never Weaken Security Controls:**
   - Never expose the Supabase `service_role` key in client-side code or client bundles.
   - Never disable or bypass Row Level Security (RLS) to make an error disappear.
   - Never trust frontend checks as security boundaries; all mutations and tenant rules must be enforced by PostgreSQL RLS or security-definer RPCs in the `private` schema.
3. **Respect Established Boundaries:**
   - **Presentation Layer (`src/app/`, `src/components/`):** Consumes Application Services. Never executes ad-hoc database queries.
   - **Application Layer (`src/lib/*-service.ts`):** Orchestrates transactions, local cache, and offline queueing.
   - **Domain Layer (`src/lib/units.ts`, `quantity.ts`, `pricing-engine.ts`, `types.ts`):** Pure functions only. Zero React dependencies.
   - **Infrastructure Layer (`src/lib/supabase.ts`, `storage.ts`, `mutation-queue.ts`):** Persistence, network, and native device bridges.
4. **Offline-First Resilience:** All state modifications must update local cache before remote calls (`StorageService.setLocalItems(...)`). Mutations must be queued via `mutationQueue.enqueue(...)` if network or remote RPC fails.
5. **No Hallucinated Data or Fake Models:** When scanning barcodes or OCR text, never invent random product details if unknown. Preserve exact raw text or flag for manual verification.

---

## 2. Coding & Implementation Guidelines

- **TypeScript:** Strict type checking is enabled. No `any` types unless strictly interfacing with untyped 3rd-party libraries. Run `npx tsc --noEmit` before concluding work.
- **Localization:** Bilingual support (English & Hindi) is mandatory. When introducing UI text, update both `src/locales/en.ts` and `src/locales/hi.ts` with identical keys.
- **Brand & Theme Identity:** Preserve the established forest-green palette (`#14532D`, `emerald-700/800`). Ensure full dark-mode compatibility using Tailwind `dark:` variants.
- **Decimal Precision & Money:**
  - Quantities: Canonical base units ($g$, $ml$, $pcs$) stored with up to 3 decimal places.
  - Currency: Integer paise math or strictly rounded to 2 decimal places. Avoid raw floating-point accumulation.
- **Git Checkpoints:** Always create a Git checkpoint before executing major refactoring steps. Never overwrite uncommitted work.

---

## 3. Verification Protocol

Before declaring any task complete, you must run and verify:

1. **Type Checking:**
   ```bash
   npx tsc --noEmit
   ```
2. **Android & System Tests:**
   ```bash
   npm test
   ```
3. **Inventory & Database Verification Tests:**
   ```bash
   npm run test:inventory
   ```
4. **Voice & Spoken Parsing Tests:**
   ```bash
   npm run test:voice
   ```
5. **Production Static Build:**
   ```bash
   npm run build
   ```

*Rule: Never claim tests pass unless you observed the exit code `0` and verified the output.*
