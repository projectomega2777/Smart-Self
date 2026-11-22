# KiranaAssist — Target Architectural Specification

**Document Version:** 1.0.0  
**Date:** 2026-11-22  
**Role:** Principal Software Architect & Codebase Reconstruction Engineer  
**Status:** Approved Architecture Blueprint  

---

## 1. Architectural Principles

The target architecture is built around foundational software engineering principles designed to make KiranaAssist robust, secure, and easy to maintain by both engineers and AI coding agents:

1. **Simplicity over Unnecessary Abstraction:** Avoid deep inheritance hierarchies, superfluous wrapper classes, or multiple layers of indirection. Every abstraction must solve a verified problem.
2. **Clear Separation of Concerns:** Enforce unidirectional dependency flow across Presentation, Application, Domain, and Infrastructure layers.
3. **Single Source of Truth:** Unify duplicated components (Header, Bottom Navigation, Deal Pricing, OCR Payloads).
4. **Strong Type Safety:** Maintain strict TypeScript typing with zero compilation warnings (`tsc --noEmit`). Eliminate arbitrary `any` types.
5. **Predictable Data Flow:** Offline-first architecture where data is optimistically stored locally in IndexedDB/localStorage, queued with immutable idempotency keys and version checks (`quantity_version`), and synchronized reliably with Supabase PostgreSQL.
6. **Defense in Depth & Zero Trust Security:** Never trust client-side validation as a security boundary. PostgreSQL Row Level Security (RLS) and security-definer RPC functions in the `private` schema enforce tenant and role isolation.
7. **Minimal Dependencies:** Standardize on core dependencies (`next`, `react`, `@supabase/supabase-js`, `@capacitor/*`, `lucide-react`, `tailwindcss`).

---

## 2. Layered Architecture Model

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            PRESENTATION LAYER                               │
│  Pages (src/app/*)  •  ClientShell  •  UI System (src/components/*)        │
│  Navigation (DualModeHeader, Navigation)  •  Contexts (Auth, Inventory,...) │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │ calls
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                            APPLICATION LAYER                                │
│  Application Services (sales-service, grn-service, purchase-order-service,  │
│  invoice-payment-service, member-service, supplier-service)                 │
└───────────────────┬─────────────────────────────────────┬───────────────────┘
                    │ uses                                │ uses
                    ▼                                     ▼
┌──────────────────────────────────────┐  ┌───────────────────────────────────┐
│             DOMAIN LAYER             │  │       INFRASTRUCTURE LAYER        │
│  • Domain Entities & Types (types.ts)│  │  • Supabase Client (supabase.ts)  │
│  • Unit Engine (units.ts)            │  │  • Auth Session (auth-session.ts) │
│  • Quantity Engine (quantity.ts)     │  │  • Local Storage (storage.ts)     │
│  • Pricing Engine (pricing-engine.ts)│  │  • Mutation Queue (mutation-queue)│
│  • Business Rules & Permissions      │  │  • Sync Engine (sync-engine.ts)   │
│  • Stock Plan (stock-plan.ts)        │  │  • Native Bridge (capacitor)      │
│  • Voice & OCR Engines               │  │  • PostgreSQL DB (RLS, Triggers)  │
└──────────────────────────────────────┘  └───────────────────────────────────┘
```

---

## 3. Layer Specifications & Responsibilities

### 3.1 Presentation Layer (`src/app`, `src/components`)
- **Pages (`src/app/`):**
  - `/`: Main dashboard (KPI cards, sales charts, quick billing, recent activities) and master stock ledger.
  - `/inventory`: Dedicated desktop/mobile stock grid with category and expiry filters.
  - `/purchases`: Unified procurement portal (Suppliers, Purchase Orders, Goods Received Notes, Invoices, Debit Returns).
  - `/members`: Team roster, role assignment, and pending invitation management.
  - `/scan`: Barcode scanner, OCR camera capture, and manual item entry.
  - `/deal-generator`: WhatsApp deal card builder and promo generation.
  - `/settings`: Store profile, language toggle, theme selector, local data backup, sync queue inspector, and account security.
  - `/privacy` & `/account/delete`: Play Store compliant policy and self-service account deletion.
- **Chrome & Shell:**
  - `ClientShell.tsx`: Universal layout wrapper managing Android hardware back button and network listeners.
  - `DualModeHeader.tsx`: Canonical top header with store branch selector, real-time sync badge, and language switcher.
  - `Navigation.tsx`: Canonical bottom tab bar with haptics, badges, and bilingual labels.
- **UI Design System (`src/components/ui/`):**
  - Atomized components: `Button`, `Card`, `Badge`, `Input`, `Modal`, `ConfirmDialog`.

### 3.2 Application Layer (`src/lib/*-service.ts`)
Application services orchestrate workflows across domains and persistence:
- **`sales-service.ts`:**
  - Manages POS billing checkout.
  - Computes unit-aware stock deductions and applies volume price tiers or promo prices.
  - Calls `post_sale_atomic` RPC on Supabase with optimistic rollback and offline mutation queueing.
- **`grn-service.ts`:**
  - Processes supplier shipments and records Goods Received Notes.
  - Converts purchase units into stock units, separating damaged items and updating inventory atomically.
- **`purchase-order-service.ts`:**
  - Manages PO lifecycle (`draft` $\rightarrow$ `submitted` $\rightarrow$ `partially_received` $\rightarrow$ `completed`).
- **`invoice-payment-service.ts`:**
  - Tracks supplier invoices, payments, and outstanding balances.
- **`purchase-return-service.ts`:**
  - Manages debit notes and inventory stock reversals for returned stock.
- **`member-service.ts`:**
  - Calls security-definer RPCs (`invite_store_member`, `accept_store_invitation`, `revoke_store_invitation`).

### 3.3 Domain Layer (`src/lib/types.ts`, `src/lib/units.ts`, etc.)
Pure, testable business rules completely decoupled from React and network APIs:
- **`types.ts`:** Single source of truth for all domain entities (`Store`, `User`, `InventoryItem`, `SaleTransaction`, `PurchaseOrder`, `GoodsReceivedNote`, etc.).
- **`units.ts`:** Universal unit normalization, dimensional validity ($g \leftrightarrow kg$, $ml \leftrightarrow L$), conversion factors, and packaging net contents.
- **`quantity.ts`:** Deterministic integer-base arithmetic preventing floating-point drift.
- **`pricing-engine.ts`:** Multi-unit volume tiers, promotional validity windows, cost price floors, and role-authorized overrides.
- **`stock-plan.ts`:** Pure stock planning with immutable movement plans and version checking.
- **`member-permissions.ts`:** Domain validation for role changes, owner guards, and invitation status.

### 3.4 Infrastructure Layer (`src/lib/supabase.ts`, `src/lib/storage.ts`, etc.)
Handles external dependencies, hardware APIs, and data storage:
- **`supabase.ts`:** Singleton Supabase client initialized strictly with public anonymous keys and PKCE flow.
- **`auth-session.ts`:** Fail-closed session recovery distinguishing transient network drops from confirmed token expiration.
- **`storage.ts`:** Local-first data caching and persistence.
- **`mutation-queue.ts`:** Persistent offline FIFO queue with exponential backoff and permanent RLS error isolation.
- **`sync-engine.ts`:** BroadcastChannel and storage-event cross-tab synchronization.
- **`capacitor-bridge.ts`:** Native Android bridge for camera, haptics, status bar, and local notifications.
- **`supabase/migrations/`:** PostgreSQL schemas, tables, indexes, triggers, and Row Level Security policies.

---

## 4. Dependency Rules & Boundaries

1. **Presentation $\rightarrow$ Application / Domain:** UI components may invoke application services and read domain models. UI components must NEVER bypass services to execute direct ad-hoc Supabase mutations.
2. **Application $\rightarrow$ Domain / Infrastructure:** Services consume pure domain engines and orchestrate infrastructure clients.
3. **Domain $\rightarrow$ Independent:** Domain modules (`units.ts`, `quantity.ts`, `pricing-engine.ts`) must have ZERO dependencies on React, Next.js, or external network libraries.
4. **No Circular Dependencies:** Import paths must be strictly hierarchical.

---

## 5. Security & Tenant Isolation Model

```mermaid
graph TD
    User["Authenticated User (auth.uid())"] --> PostgREST["PostgREST / Supabase API"]
    PostgREST --> Schema["public schema"]
    
    subgraph Database Security Boundary
        Schema --> RLS{"Row Level Security Policies"}
        RLS --> HelperCheck["private.is_store_owner(store_id)<br/>OR private.is_store_member(store_id)"]
        HelperCheck --> Tables[("stores<br/>inventory_items<br/>sales<br/>purchase_orders")]
        Schema --> RPCs["Security Definer RPCs (private schema search_path)"]
        RPCs --> Tables
    end
```

- Client-side code operates strictly under the Supabase `anon` key.
- RLS policies use non-exposed helper functions located in the `private` schema.
- Data modifications across tenants (`store_id`) are denied at the database layer (SQLSTATE 42501).
- Triggers enforce immutability on historical sales, price tiers, and inventory stock conversions.
