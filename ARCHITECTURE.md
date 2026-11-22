# KiranaAssist — System Architecture Reference

**Version:** 1.2.0  
**Status:** Production-Grade / Hardened  
**Target:** Web, PWA, and Android (via Capacitor 8)  

---

## 1. System Overview

KiranaAssist is an offline-first retail operations and Point-of-Sale (POS) application architected specifically for small Indian retail (*kirana*) grocers. It combines real-time bilingual interfaces (Hindi & English), physical hardware camera and barcode scanning, and multi-unit inventory accounting with database-enforced Row Level Security (RLS) on Supabase PostgreSQL.

### Core Capabilities
- **Unit-Aware Multi-Dimensional Inventory:** Lossless tracking in canonical base units ($g$, $ml$, $pcs$) with automated conversions ($kg \leftrightarrow g$, $L \leftrightarrow ml$) and configurable packaging units.
- **Smart POS & Tiered Pricing:** Exact integer-paise calculations supporting volume tiers, promotional date windows, cost-price floor guards, and manager overrides.
- **End-to-End Procurement:** Supplier directory, Purchase Orders (PO), Goods Received Notes (GRN) with damaged-stock isolation, and Debit Returns.
- **Offline Mutation Queue:** Resilient local storage with FIFO mutation queueing, exponential backoff, and SQLSTATE-aware permanent rejection isolation (e.g., 42501, 23514).
- **Strict Multi-Tenant Isolation:** Zero-trust security where tenant boundaries (`store_id`) and role restrictions (`owner`, `manager`, `cashier`, `staff`) are enforced directly by PostgreSQL RLS policies and security-definer RPCs in the `private` schema.

---

## 2. Layered Architecture & Module Boundaries

KiranaAssist strictly adheres to a **4-layer architectural boundary**:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            PRESENTATION LAYER                               │
│  src/app/* (Pages & Routes)  •  src/components/* (UI & Dashboard)           │
│  src/components/ui/* (Primitives)  •  src/context/* (State Providers)       │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │ calls
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                            APPLICATION LAYER                                │
│  src/lib/sales-service.ts          src/lib/grn-service.ts                   │
│  src/lib/purchase-order-service.ts src/lib/purchase-return-service.ts       │
│  src/lib/invoice-payment-service.ts src/lib/member-service.ts                │
│  src/lib/supplier-service.ts                                                │
└───────────────────┬─────────────────────────────────────┬───────────────────┘
                    │ uses                                │ uses
                    ▼                                     ▼
┌──────────────────────────────────────┐  ┌───────────────────────────────────┐
│             DOMAIN LAYER             │  │       INFRASTRUCTURE LAYER        │
│  src/lib/types.ts (Single Source)    │  │  src/lib/supabase.ts (Client)     │
│  src/lib/units.ts (Conversion)       │  │  src/lib/auth-session.ts (Auth)   │
│  src/lib/quantity.ts (Arithmetic)    │  │  src/lib/storage.ts (Offline)     │
│  src/lib/pricing-engine.ts (Pricing) │  │  src/lib/mutation-queue.ts (Sync) │
│  src/lib/stock-plan.ts (Planning)    │  │  src/lib/sync-engine.ts (Channel) │
│  src/lib/member-permissions.ts       │  │  src/lib/capacitor-bridge.ts (APK)│
│  src/lib/ocr-parser.ts               │  │  supabase/migrations/* (Postgres) │
│  src/lib/voice/spoken-quantity.ts    │  │                                   │
└──────────────────────────────────────┘  └───────────────────────────────────┘
```

---

## 3. Directory Responsibilities

| Directory | Responsibility | Key Rules |
|---|---|---|
| `src/app/` | Next.js App Router pages and static routes | Client components (`'use client'`); static export targets. Never execute raw SQL or bypass application services. |
| `src/components/` | Reusable React UI components | Focused presentation components. Subdivided into `dashboard/`, `inventory/`, `purchases/`, `portal/`, `ui/`, `voice/`. |
| `src/components/ui/` | Design system primitives | Atomized components: `Button`, `Card`, `Badge`, `Input`, `Modal`, `ConfirmDialog`. |
| `src/context/` | React state providers | Scoped state containers (`AuthContext`, `InventoryContext`, `LanguageContext`, `ThemeContext`, `ToastContext`). |
| `src/lib/` | Application services, domain engines, and infrastructure clients | Application services orchestrate data flow. Domain modules are pure functions with 0 React dependencies. |
| `src/locales/` | Bilingual translation dictionaries | Strict key parity between `en.ts` and `hi.ts`. |
| `supabase/migrations/` | Version-controlled PostgreSQL migrations | Canonical DDL: tables, indexes, triggers, and Row Level Security policies. |
| `tests/android/` | System, RLS, and security verification suites | Node test runner suites verifying Android/Capacitor contracts, auth lifecycle, and database policies. |
| `tests/inventory/` | In-depth database and domain tests | 115 tests validating stock calculations, GRN receipts, POS smart billing, and tiered pricing. |
| `tests/voice/` | Voice recognition and linguistic tests | Tests English, Hindi, Hinglish, and compound number parsing. |

---

## 4. End-to-End Data Flow

```mermaid
sequenceDiagram
    autonumber
    actor Cashier
    participant UI as POS UI (BillingModal)
    participant Service as SalesService (sales-service.ts)
    participant Engine as PricingEngine & Units
    participant Cache as StorageService (Local Cache)
    participant Queue as MutationQueue (Offline)
    participant Supabase as PostgreSQL (Supabase RPC)

    Cashier->>UI: Enter item quantity & unit (e.g. 500 g)
    UI->>Service: createSale(input)
    Service->>Engine: resolveItemUnits() & calculatePricing()
    Engine-->>Service: Immutable UnitSnapshot & PricingLineResult
    Service->>Cache: Persist optimistic stock deduction in local cache
    
    alt Online & Supabase Configured
        Service->>Supabase: rpc('post_sale_atomic', payload)
        alt Success
            Supabase-->>Service: 200 OK (Committed atomically)
        else Network Timeout / Transient Error
            Service->>Queue: Enqueue mutation with idempotency_key
        end
    else Offline Mode
        Service->>Queue: Enqueue mutation with idempotency_key
    end

    Service-->>UI: Sale completed successfully
```

---

## 5. Security Architecture & RLS Enforcement

### 5.1 Defense in Depth
1. **Client Isolation:** The frontend operates exclusively using the public `NEXT_PUBLIC_SUPABASE_ANON_KEY`. The `service_role` secret is strictly excluded from client builds.
2. **Fail-Closed Session Recovery:** `auth-session.ts` distinguishes temporary network outages from confirmed session expiry, preventing accidental logout during transient drops.
3. **Private Schema Helpers:** All security helper functions (`is_store_owner`, `is_store_member`) reside in the `private` schema with fixed `search_path = ''`, preventing PostgREST RPC exposure.
4. **Permanent Rejection Handling:** Offline mutation queue recognizes SQLSTATE `42501` (permission denied) and `23514` (check constraint violation) and terminates retries immediately to prevent retry storms.

### 5.2 Roles & Capabilities Matrix

| Role | Read Store Inventory | Mutate Stock (POS/GRN) | Delete Inventory | Manage Members | Manage Store Settings |
|---|---|---|---|---|---|
| **Owner** | Yes | Yes | Yes | Yes | Yes |
| **Manager** | Yes | Yes | Yes | No | No |
| **Cashier** | Yes | Yes | No | No | No |
| **Staff** | Yes | Yes | No | No | No |
| **Unauthenticated** | No | No | No | No | No |
