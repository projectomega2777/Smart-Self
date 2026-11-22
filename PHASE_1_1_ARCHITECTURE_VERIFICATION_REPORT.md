# KiranaAssist — Phase 1.1 Architecture Verification & Corrections Report

**Date:** 2026-11-19  
**Status:** Verification & Corrections Complete — Pending User Approval for Phase 2  
**Scope:** Inventory stock balance precision, dimensional base-unit consistency, transaction snapshot immutability, tenant isolation, and idempotency.

---

## 1. Root Causes and Affected Files

### Root Cause 1: Authoritative Stock Precision & Scale Limitations
In the initial Phase 1 foundation, `current_stock` remained the sole persistent inventory balance column on `inventory_items` and was constrained to `NUMERIC(12,2)`. While `NUMERIC(18,3)` was added to transaction snapshots, persistent inventory could not store legal fractional movements below 0.01 stock units (e.g. $1\text{ g} = 0.001\text{ kg}$ or $1\text{ ml} = 0.001\text{ L}$) without truncation error.

### Root Cause 2: Canonical Base-Unit Phrasing & Package Definitions
Phrasing in the Phase 1 report suggested that unconfigured items default to `base_unit = unit`, creating confusion with universal units like `kg` and `L` whose canonical base units are `g` and `ml`. Additionally, common packaging units such as `bottle` were missing from canonical options, and trigger execution on unrelated item updates (e.g. changing `selling_price` or `name`) lacked explicit guards to prevent recalculating custom configured factors.

### Affected Files
| File | Changes Made |
|---|---|
| [src/lib/units.ts](file:///d:/piyush%20workspace/src/lib/units.ts) | Added `bottle` to `PACKAGE_UNITS`, verified dimensional conversions, and reinforced exact integer arithmetic up to 3 decimals. |
| [src/lib/stock-plan.ts](file:///d:/piyush%20workspace/src/lib/stock-plan.ts) | Adopted authoritative `current_stock_base` as primary balance; set default stock precision to 3 decimals (`NUMERIC(18,3)`), enabling 1 g movements on kg items. |
| [src/lib/types.ts](file:///d:/piyush%20workspace/src/lib/types.ts) | Added `current_stock_base?: number` to `InventoryItem`. |
| [src/lib/storage.ts](file:///d:/piyush%20workspace/src/lib/storage.ts) | Preserved `current_stock_base` in local item caching and offline sanitization. |
| [src/lib/categories.ts](file:///d:/piyush%20workspace/src/lib/categories.ts) | Added `bottle` to `UNIT_OPTIONS` and `bottle`/`bottles` to `UNIT_ALIASES`. |
| [src/locales/en.ts](file:///d:/piyush%20workspace/src/locales/en.ts) | Added English locale entry: `bottle: 'Bottle'`. |
| [src/locales/hi.ts](file:///d:/piyush%20workspace/src/locales/hi.ts) | Added Hindi locale entry: `bottle: 'बोतल'`. |
| [supabase/migrations/20261119_unit_aware_foundation.sql](file:///d:/piyush%20workspace/supabase/migrations/20261119_unit_aware_foundation.sql) | Added `current_stock_base NUMERIC(18,3)` column; widened `current_stock` to `NUMERIC(18,3)`; updated trigger to synchronize authoritative base and stock-unit quantities; preserved configured factors on unrelated updates; added `bottle` support; added `prevent_snapshot_modification()` trigger. |
| [tests/inventory/units.test.mjs](file:///d:/piyush%20workspace/tests/inventory/units.test.mjs) | Added tests for `kg <-> g`, `L <-> ml`, `pcs` identity, package conversions with/without net content, 1 g stock planning, and unrelated item update preservation. |
| [tests/inventory/phase1-1-db-verification.test.mjs](file:///d:/piyush%20workspace/tests/inventory/phase1-1-db-verification.test.mjs) | Full PostgreSQL/PGlite integration test suite verifying migration backfill, triggers, NOT VALID constraints, tenant isolation, idempotency, and snapshot immutability. |

---

## 2. Final Authoritative Stock Model

1. **Authoritative Column:** `inventory_items.current_stock_base NUMERIC(18,3)` is the single persistent source of truth for stock quantities. It is stored exclusively in the canonical base unit (`g`, `ml`, `pcs`).
2. **Derived Stock-Unit Balance:** `inventory_items.current_stock NUMERIC(18,3)` is widened from `(12,2)` to `(18,3)` to ensure that converted quantities (e.g. $0.001\text{ kg}$) are represented without loss. It is derived as:
   $$\text{current\_stock} = \text{ROUND}\left(\frac{\text{current\_stock\_base}}{\text{stock\_unit\_factor}}, 3\right)$$
3. **Bidirectional Trigger Synchronization:**
   - **Modern Unit-Aware Writes:** Writing `current_stock_base` automatically re-derives `current_stock`.
   - **Legacy Client Writes:** Writing `current_stock` (without updating `current_stock_base`) automatically re-derives `current_stock_base = ROUND(current_stock * stock_unit_factor, 3)`.
   - **Conversion Factor Updates:** Updating `stock_unit_factor` preserves the authoritative base balance and updates `current_stock`.

---

## 3. Final Base-Unit Convention

A single, strict dimensional model is enforced:

| Dimension | Canonical Base Unit | Fixed Units & Factors | Packaging Units (Require Explicit `pack_size_base`) |
|---|---|---|---|
| **Mass** | `g` (gram) | `g` (1), `kg` (1000) | `pack`, `box`, `bag`, `pouch`, `cup`, `bottle` with `base_unit = 'g'` |
| **Volume** | `ml` (millilitre) | `ml` (1), `L` (1000) | `pack`, `box`, `bag`, `pouch`, `cup`, `bottle` with `base_unit = 'ml'` |
| **Count** | `pcs` (pieces) | `pcs` (1) | `pack`, `box`, `bag`, `pouch`, `cup`, `bottle` with `base_unit = 'pcs'` |

### Strict Resolution Rules
- **No Inferred Net Content:** Package content is **never** parsed or guessed from product names or titles (e.g. "Basmati Rice 5kg" with unit `pack` is not automatically converted; `pack_size_base: 5000` and `base_unit: 'g'` must be configured explicitly).
- **Unsized Packages as Discrete Counts:** A packaging unit without `pack_size_base` defaults to `base_unit = 'pcs'` and `factor = 1`. Any attempt to convert an unsized package to loose pieces (`pcs`) or to mass/volume units is rejected with `UnitConversionError` / `UnitDimensionError`.
- **Preservation on Unrelated Updates:** Updating non-unit fields (`name`, `selling_price`, `cost_price`, `min_stock_threshold`) leaves configured conversion factors completely untouched.

---

## 4. Migration and Backfill Strategy

1. **Additive Columns:**
   ```sql
   ALTER TABLE public.inventory_items
       ADD COLUMN IF NOT EXISTS current_stock_base NUMERIC(18, 3),
       ADD COLUMN IF NOT EXISTS base_unit TEXT,
       ADD COLUMN IF NOT EXISTS stock_unit_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
       ...;
   ALTER TABLE public.inventory_items
       ALTER COLUMN current_stock TYPE NUMERIC(18, 3);
   ```
2. **Lossless Backfill:**
   ```sql
   UPDATE public.inventory_items
   SET current_stock_base = ROUND((COALESCE(current_stock, 0) * stock_unit_factor)::numeric, 3)
   WHERE current_stock_base IS NULL;
   ```
   Because existing `current_stock` rows contained numbers with at most 2 decimal places, multiplying by integer factors ($1000$ or $1$) produces an exact number with $0$ to $2$ decimal places, perfectly preserved in `NUMERIC(18,3)`.
3. **Transaction Snapshots:**
   Historical records in `purchase_order_items`, `grn_items`, `purchase_return_items`, and `stock_movements` remain untouched with `NULL` snapshot columns, preserving their original logged values.

---

## 5. Data-Preservation Analysis

- **Zero Stock Discrepancies:** Pre-migration balances are unchanged. For example:
  - An item with `current_stock = 12.5` and `unit = 'kg'` becomes `current_stock_base = 12500.000` g and `current_stock = 12.500` kg.
  - An item with `current_stock = 45` and `unit = 'pcs'` becomes `current_stock_base = 45.000` pcs and `current_stock = 45.000` pcs.
- **Precision Guarantee:** Arithmetic conversions use integer scaling ($10^3$ for base quantities, $10^6$ for factors) with absolute epsilon checks ($10^{-5}$) to eliminate floating-point drift.
- **Zero Loss on Widening:** Upgrading `current_stock` to `NUMERIC(18,3)` is completely non-destructive.

---

## 6. Security and Concurrency Analysis

1. **Cross-Store Tenant Isolation:** Trigger function `enforce_child_store_matches_parent()` validates that child records (`purchase_order_items`, `grn_items`, `purchase_return_items`, `stock_movements`) cannot reference parent entities or inventory items belonging to another store. Violations immediately throw error code `42501` (Security Violation).
2. **Snapshot Immutability:** Trigger function `prevent_snapshot_modification()` intercepts all `UPDATE` statements on transaction line tables. If an existing snapshot column (`quantity_base`, `unit_factor`, `base_unit`, `stock_unit_factor`) is modified, the update is rejected with error code `42501`.
3. **Concurrent Duplicate Idempotency-Key Handling:** `stock_movements.id` is the primary key and serves as the idempotency key. Duplicate network retries or concurrent double-submissions with the same key are caught by the primary key unique constraint (`23505`) and aborted.
4. **Optimistic Locking:** `quantity_version` increments monotonically with each stock mutation, allowing offline replay and online updates to detect stale state.
5. **Search Path Hardening:** All migration trigger functions specify `SET search_path = ''` to prevent search-path injection.

---

## 7. Tests and Results

| Suite | Scope | Total Tests | Passed | Failed |
|---|---|---:|---:|---:|
| **Database Verification** (`tests/inventory/phase1-1-db-verification.test.mjs`) | Backfill, triggers, constraints, cross-store check, idempotency, snapshot immutability | 7 | 7 | 0 |
| **Inventory & Units** (`tests/inventory/units.test.mjs` + others) | Dimensional conversion, pack size precedence, 3-decimal stock planning, oversell rejection | 34 | 34 | 0 |
| **Voice Entry Engine** (`tests/voice/*.test.mjs`) | Hindi numbers, Devanagari numerals, compound words, units | 13 | 13 | 0 |
| **TypeScript Typecheck** (`npx tsc --noEmit`) | Strict type validation across all modules | Clean | Pass | 0 |
| **Production Build** (`npm run build`) | Static page generation and route compilation | 22 pages | Pass | 0 |

### Key Test Validations Executed:
- `kg -> g` ($2.5\text{ kg} = 2500\text{ g}$; $0.001\text{ kg} = 1\text{ g}$).
- `g -> kg` ($500\text{ g} = 0.5\text{ kg}$; $1\text{ g} = 0.001\text{ kg}$; $125\text{ g} = 0.125\text{ kg}$).
- `L -> ml` ($1.5\text{ L} = 1500\text{ ml}$; $0.001\text{ L} = 1\text{ ml}$).
- `ml -> L` ($250\text{ ml} = 0.25\text{ L}$; $1\text{ ml} = 0.001\text{ L}$; $750\text{ ml} = 0.75\text{ L}$).
- `pcs -> pcs` identity conversion.
- Packaging units with explicit net content (`bottle` of 750 ml $\leftrightarrow$ 750 ml).
- Packaging units without net content refusing loose conversions.
- 1 g sale deduction against a kg-stocked item ($10\text{ kg} \rightarrow 9.999\text{ kg}$, base $10000\text{ g} \rightarrow 9999\text{ g}$).
- Unrelated item updates preserving custom conversion factors in SQL and TypeScript.
- NOT VALID constraint rejections on invalid units, mismatching base units, and negative stock.
- Cross-store injection rejection with code `42501`.
- Snapshot column mutation rejection with code `42501`.

---

## 8. Remaining Risks

1. **Hosted Supabase Deployment:** As required, no migration has been executed against hosted Supabase. Client storage calls in `storage.ts` continue writing baseline columns only, avoiding PostgREST `PGRST204` errors until the migration is officially applied.
2. **Phase 2 Scope Boundary:** The POS cart and procurement intake interfaces remain on the stock unit until Phase 2 and Phase 3 connect the pure conversion engines to user workflows.

---

## Confirmation and Stop

Phase 1.1 architecture verification and corrections are complete and fully validated. No migrations have been applied to hosted Supabase, and work has stopped at this milestone.

**Approval Request:** Please review this report and grant approval to begin **Phase 2 (Procurement & GRN Unit-Aware Intake Flow)**.
