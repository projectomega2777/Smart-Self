# UNIT_AWARE_INVENTORY_AUDIT.md

**Status:** Audit only — no code, schema, or production data was modified.
**Scope:** Inventory, purchasing, POS billing, stock ledger, dashboard reporting, Supabase RLS, offline sync.
**Baseline:** `NUMERIC(12,2)` fractional stock + `src/lib/quantity.ts` decimal-safe helpers (Phase 2 complete).
**Target capability:** buy in one unit, stock in one unit, sell in another, and deduct an exactly converted quantity — e.g. buy 25 kg rice / sell 500 g / deduct 0.5 kg; buy 20 L oil / sell 250 ml / deduct 0.25 L; buy 100 packets / sell 2 packets.

---

## Executive summary

The application currently has **one unit string per inventory item** and **no conversion metadata anywhere**. Every stock mutation — manual add, GRN, purchase return, POS sale — treats the number entered by the user as if it were already in that single inventory unit.

That happens to work while every product is bought, stocked, and sold in the same unit. It breaks as soon as a shop buys rice by the 25 kg bag and sells it by the gram, or buys oil by the litre and sells by the millilitre. The break is silent: quantities are added and subtracted without error, but the resulting stock balance is numerically wrong.

The good news:

- Existing products **can** support a base unit + conversion factor **without rewriting any row**.
- The fractional-stock work already centralized arithmetic in `src/lib/quantity.ts`, which is the right insertion point for conversion.
- The purchases schema already stores line-level `unit` and `NUMERIC` quantities, so it can carry snapshots with additive columns.
- Every new column can default to an identity conversion, so a rollback leaves current behaviour untouched.

The main risks:

1. **POS deducts in the stock unit with no validation.** Selling 500 g of a kg-stocked item would either be impossible or deduct 500 kg depending on how the UI is wired. Today's UI only allows whole stock units.
2. **GRN and purchase returns ignore the PO line unit.** A PO line in `g` is added to a kg-stocked item as if the number were kilograms.
3. **Historical rows have no unit snapshot.** Recomputing them from today's item configuration would produce false history.
4. **`NUMERIC(12,2)` in the stock unit cannot represent every legal sale.** 0.5 kg and 0.25 L are fine, but 1 g of a kg-stocked item is 0.001 kg, which rounds to 0.00. Base-unit storage (or a wider scale) is required for full generality.
5. **Stock arithmetic is client-side read-modify-write.** Two terminals can lose updates, and there is no SQL function or trigger enforcing atomicity.

**Recommendation:** a phased, additive migration. Phase 1 adds identity conversion metadata and conversion helpers with **zero behaviour change**. Phase 2 makes POS unit-aware. Phase 3 converts purchasing. Phase 4 adds pack sizes, multi-price units, and unit-aware reporting. Phase 5 moves atomic stock mutation server-side.

No implementation should begin until the decisions in §11 are confirmed.

---

## 1. Existing architecture

### 1.1 Inventory data model

`src/lib/types.ts:84-101`

```ts
export interface InventoryItem {
  id: string;
  store_id: string;
  name: string;
  category: string;
  barcode?: string;
  current_stock: number;
  min_stock_threshold: number;
  unit: UnitType | string;   // the only unit concept in the model
  cost_price: number;
  selling_price: number;
  expiry_date: string;
  batch_number?: string;
  ...
}
```

- `unit` is a free-form `string` at runtime. `UnitType` is a union (`src/lib/types.ts:1`) but is not enforced by TypeScript at the database or service boundary.
- `cost_price` and `selling_price` have **no unit qualifier**. By convention they are per `unit`.
- `min_stock_threshold` is an `INTEGER` in Postgres (`supabase/schema.sql:41`) even though `current_stock` is now `NUMERIC(12,2)`.

### 1.2 Canonical unit list and normalization

`src/lib/categories.ts:23-34` defines the single source of truth:

```
pack, pcs, kg, g, L, ml, cup, box, bag, pouch
```

`src/lib/categories.ts:156-166` normalizes input:

```ts
export function normalizeUnit(value?: string | null): string {
  ...
  if (trimmed.toLowerCase() === 'ltr' || trimmed.toLowerCase() === 'litre') return 'L';
  if (trimmed.toLowerCase() === 'gm') return 'g';
  return 'pcs';   // silent fallback for anything unrecognized
}
```

Two consequences:

- The alias handling (`ltr`, `litre`, `gm`) is useful for voice/OCR input.
- The fallback to `pcs` is **lossy**. An unrecognized unit (e.g. `"dozen"`, `"litres"`, a typo) becomes a piece count with no warning. This is a data-integrity risk independent of multi-unit support.

`PurchaseOrderFormModal.tsx:55` contains a **duplicate** hardcoded list that is not imported from `categories.ts`; it has already drifted in ordering and is a second place to update.

### 1.3 Where stock lives and how it changes

There is **no database function or trigger** that adjusts stock. A search for `adjust_stock`, `current_stock =`, `current_stock +`, `current_stock -` in `supabase/` returns nothing. All arithmetic is client-side JavaScript.

The single mutation path is:

```
StorageService.adjustStock(itemId, delta)        src/lib/storage.ts:362-375
  -> applyStockDelta(item.current_stock, delta)  src/lib/quantity.ts:46-52
  -> StorageService.updateItem(updated)          src/lib/storage.ts:298-357
     -> localStorage write + BroadcastChannel
     -> Supabase UPDATE of the full row          src/lib/storage.ts:25-37
     -> on failure, mutationQueue.enqueue(...)
```

`updateItem` sends the whole row (`toDatabaseRow`), including `current_stock`. This is a **full-row last-write-wins update**, not a delta.

Callers of `adjustStock`:

| Caller | File / line | Delta source |
|---|---|---|
| POS billing | `src/components/dashboard/BillingModal.tsx:101` | `-li.quantity` |
| GRN receipt | `src/lib/grn-service.ts:286` | `healthyQuantity(received, damaged)` |
| Purchase return | `src/lib/purchase-return-service.ts:132` | `-item.quantity` |
| Inventory UI quick +/- | `src/context/InventoryContext.tsx` (`adjustStock` wrapper) | ±1 |
| Quick Add Stock | `src/components/inventory/QuickAddStockModal.tsx:203-216` | direct `onUpdateItem` with new absolute stock |

### 1.4 Purchases module

Schema: `supabase/migrations/20261115_purchases_module.sql`

- `purchase_order_items` has `quantity NUMERIC(10,2)`, **`unit TEXT NOT NULL DEFAULT 'pcs'`**, `unit_price`, `received_qty` (lines 79-92). This is the only purchase line that carries a unit.
- `grn_items` has `received_qty`, `damaged_qty`, **no unit** (lines 111-121).
- `purchase_return_items` has `quantity`, `unit_price`, **no unit** (lines 178-190).
- `stock_movements` has `quantity NUMERIC(10,2)`, **no unit, no factor, no base quantity** (lines 195-211).

Service flow:

- `PurchaseOrderFormModal.tsx:183-206` seeds a PO line from inventory and copies `inv.unit`.
- The same modal lets the user change the line unit independently (`:489-496`) without changing the linked inventory item. `unit_price` is per that line unit.
- `GoodsReceivedModal.tsx:78-86` reads the PO line and carries `unit: poItem.unit || 'pcs'` for display only.
- `GrnService.recordGoodsReceived` (`src/lib/grn-service.ts:195-326`) computes `healthyQty = received - damaged` and calls `adjustStock(itemId, healthyQty)` at `:286`, **with no conversion to the inventory item's unit**. The movement row built at `:291-303` has no unit either.
- `PurchaseReturnService.createReturn` (`src/lib/purchase-return-service.ts:126-145`) calls `adjustStock(itemId, -item.quantity)` at `:132` and writes a movement with `quantity: -item.quantity` at `:140`, **with no conversion and no unit**.
- `PurchaseReturnFormModal.tsx:89-99` prefills every return line at `quantity: 1`, regardless of the PO line unit or the inventory unit.

This is the **central unit-mismatch defect**: a PO line of `10 g` linked to a kg-stocked item adds **10 kg** on receipt. A return of `10 g` deducts **10 kg**.

### 1.5 POS billing

`src/components/dashboard/BillingModal.tsx`

- State is `quantity: number` initialized to `1` (`:42`).
- `addLineItem` (`:57-88`) accepts any positive number and merges duplicate item lines.
- The quantity input (`:205-211`) is integer-only:

```tsx
min={1}
max={selectedItem ? selectedItem.current_stock : 999}
onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
```

  `parseInt` truncates `0.5` to `0`, then `Math.max(1, 0)` makes it `1`. Fractional POS quantities are therefore impossible today.
- The +/- buttons clamp at `Math.max(1, quantity - 1)` (`:200`).
- `completeSale` (`:95-135`) deducts `-li.quantity` from the **stock unit** with no unit on the line, no conversion, and **no pre-check that stock is sufficient**. `applyStockDelta` clamps at zero (`src/lib/quantity.ts:51`), so an oversell silently zeroes stock while the sale still records the full quantity and amount.
- `StorageService.recordSale` (`src/lib/storage.ts:490-...`) writes to `localStorage` only. There is **no `sales` or `sale_items` table in Supabase** (confirmed by search across `supabase/`).
- `SaleTransaction` (`src/lib/types.ts:192-206`) has `quantity`, `unit_price`, `total` — **no `unit`, no snapshot of the stock unit or factor**.

### 1.6 Reporting and dashboard

- `src/components/dashboard/KpiCards.tsx:63-65` sums every item's `current_stock` with `sumQuantities` and labels it "Units In Stock" (`:135-136`). This deliberately adds kg + ml + pcs into one number. With multi-unit sales it becomes even less meaningful, but it is already dimensionally invalid.
- `src/components/portal/ExecutiveMetricsRow.tsx:31-38` computes `wholesale = cost * stock` and `retail = selling * stock`. This is only correct if `cost_price` and `selling_price` are per the same unit as `current_stock`. Once purchase unit or sale unit differs, valuation must convert to a common base first.
- `src/lib/utils.ts:42-46` compares `current_stock <= min_stock_threshold`. Both must be in the same unit; `min_stock_threshold` is integer-typed, so a kg item cannot have a 0.5 kg reorder point.
- Purchase order suggestions use `Math.max(1, min_stock_threshold * 2 - current_stock)` in `PurchaseOrderFormModal.tsx:189` and `SupplierPoGeneratorModal.tsx:83`. With fractional stock this can suggest a fractional quantity, but the same modal's manual quantity field uses `parseFloat` (fine) while `SupplierPoGeneratorModal.tsx:325` uses `parseInt(...) || 1` (integer-only), and `SupplierPoGeneratorModal.tsx:104` clamps with `Math.max(1, newQty)`.

### 1.7 Offline / local-first layer

- `StorageService` reads from Supabase when configured, falls back to `localStorage`, and writes locally first (`src/lib/storage.ts:298-357`).
- `mutation-queue.ts` persists failed writes with an idempotency key and exponential backoff. Its duplicate guard is **same table + same itemId + same type within 2 seconds** (`:95-98`). The header claims conflict detection via `updated_at` (`:11`), but no version/`updated_at` comparison is implemented; it is last-write-wins replay.
- `sync-engine.ts` broadcasts `ITEM_UPDATED` payloads containing the entire item over `BroadcastChannel`, with a `storage` event fallback.
- Local caches use unversioned JSON keys (`kirana_assist_items`, `kirana_assist_sales`, `kirana_assist_grns`, `kirana_assist_stock_movements`). Any new field must be optional on read so old cached rows still load.
- Offline sales are **device-local only** and are not queued for Supabase at all.

### 1.8 OCR / barcode / voice input

- `src/components/CameraScanner.tsx:565-575` explicitly treats OCR `quantity` as the **printed pack size**, not shelf stock; scanner creates the item with `current_stock: 0` (`:590`) and stores `unit` from OCR.
- `:310-313` sets shelf stock to `1` for OCR/label scans and uses the payload's `current_stock` for structured QR.
- `src/lib/barcode-lookup.ts:156-159` reads `unit` (default `pack`) and `current_stock || stock || quantity` from a JSON QR payload, but has **no pack-size or conversion field**.
- `src/lib/ocr-parser.ts:10-20` has known examples like `Amul Butter 100g` stored as unit `pack`, with the `100g` only in the name. There is no structured net content.

---

## 2. Current limitations

### 2.1 Limitation register

| # | Limitation | Evidence | Impact |
|---|---|---|---|
| L1 | One unit per item, used for purchasing, stock, and sales | `types.ts:92`; `schema.sql:42` | Cannot buy kg and sell g |
| L2 | No conversion factor or base unit | no such column anywhere | Any cross-unit number is silently misinterpreted |
| L3 | PO line unit is independent and not validated against the item | `PurchaseOrderFormModal.tsx:489-496` | Receipt adds the line number as stock units |
| L4 | GRN ignores PO line unit | `grn-service.ts:281-303` | 10 g received becomes 10 kg |
| L5 | Purchase return ignores unit | `purchase-return-service.ts:132` | 10 g returned deducts 10 kg |
| L6 | POS is integer-only and stock-unit-only | `BillingModal.tsx:208-210` | Cannot sell 500 g or 250 ml |
| L7 | POS has no insufficient-stock rejection | `BillingModal.tsx:95-135`; `quantity.ts:51` | Oversell silently clamps stock to 0, sale still records |
| L8 | Sales lines have no unit/factor snapshot | `types.ts:197-203` | Historical sales cannot be reinterpreted or audited |
| L9 | No `sales` table in Supabase | search of `supabase/` | Reporting is per-device; no server-side reconciliation |
| L10 | Ledger movements have no unit/factor/base quantity | `types.ts:417-429`; migration `:195-211` | Ledger cannot explain a balance after a unit change |
| L11 | Stock arithmetic is client-side read-modify-write | `storage.ts:298-375` | Lost updates across terminals; no atomic conversion |
| L12 | Full-row update on every stock change | `storage.ts:25-37`, `:327-333` | Concurrent edits overwrite each other |
| L13 | `NUMERIC(12,2)` stock unit cannot express 1 g of a kg item | `schema.sql:40` | Small-unit sales lose precision or round to zero |
| L14 | `min_stock_threshold` is `INTEGER` | `schema.sql:41` | No 0.5 kg reorder point; threshold comparisons need unit care |
| L15 | No DB `CHECK` on `unit` | `schema.sql:42` | Arbitrary strings reach the DB; `normalizeUnit` hides them as `pcs` |
| L16 | `normalizeUnit` silently maps unknown units to `pcs` | `categories.ts:165` | Data corruption without user feedback |
| L17 | Dashboard sums mixed dimensions | `KpiCards.tsx:63-65` | "Units In Stock" is not a physical quantity |
| L18 | Valuation assumes price unit == stock unit | `ExecutiveMetricsRow.tsx:31-38` | Wrong inventory value after multi-unit pricing |
| L19 | Pack products have no structured net content | `ocr-parser.ts:10-20`; `CameraScanner.tsx:565-575` | Cannot sell grams from a 100 g pack reliably |
| L20 | Duplicate unit list in PO modal | `PurchaseOrderFormModal.tsx:55` | Drift and inconsistent validation |
| L21 | Return form prefills quantity `1` regardless of unit | `PurchaseReturnFormModal.tsx:89-99` | Wrong default for kg/g/L/ml lines |
| L22 | Supplier PO generator is integer-only | `SupplierPoGeneratorModal.tsx:83,104,325` | Cannot order 2.5 kg through that path |
| L23 | Mutation queue is last-write-wins, not delta-based | `mutation-queue.ts:95-98` | Replayed absolute rows can clobber newer stock |
| L24 | Offline sales never sync | `storage.ts:490-...` | No server-side sales audit trail |

### 2.2 Complete scan of integer/rounding/hardcoded-unit sites

**Quantity-affecting `parseInt` / `Math.round` / clamps**

| File | Line | Code | Verdict |
|---|---|---|---|
| `src/components/dashboard/BillingModal.tsx` | 200 | `Math.max(1, quantity - 1)` | Blocks fractional POS; must become unit-aware |
| `src/components/dashboard/BillingModal.tsx` | 208-210 | `parseInt(e.target.value) \|\| 1`, `Math.max(1, ...)` | Truncates decimals; must be removed |
| `src/components/purchases/PurchaseOrderFormModal.tsx` | 189 | `Math.max(1, min*2 - current_stock)` | Integer floor on a fractional suggestion; should honor min increment |
| `src/components/portal/SupplierPoGeneratorModal.tsx` | 83 | `Math.max(1, ...)` | Same |
| `src/components/portal/SupplierPoGeneratorModal.tsx` | 104 | `Math.max(1, newQty)` | Integer floor |
| `src/components/portal/SupplierPoGeneratorModal.tsx` | 325 | `parseInt(e.target.value) \|\| 1` | Cannot order fractional |
| `src/components/DealBuilder.tsx` | 93, 119 | `Math.max(1, Math.round(price * ...))` | Price rounding, not quantity; adjacent risk if deals are unit-priced |
| `src/lib/ocr-parser.ts` | 38-45 | `parseInt` date components | Date only; safe |
| `src/lib/ocr-parser.ts` | 188 | `Math.round(confidence*100)/100` | Confidence only; safe |
| `src/lib/utils.ts` | 29 | `Math.ceil(diffTime / ...)` | Days only; safe |
| `src/lib/uuid.ts` | 21 | `Math.floor(Math.random()*256)` | ID generation; safe |
| `src/lib/quantity.ts` | 25, 50 | `Math.round(num * 100)` | Intentional 2-dp precision, not silent rounding — but it *is* the precision ceiling that causes L13 |
| `src/components/voice/VoiceMicButton.tsx` | 391 | `Math.round(confidence*100)` | UI only; safe |

**Hardcoded unit assumptions**

| Location | Assumption |
|---|---|
| `src/lib/storage.ts:25-37,55-56` | `unit: normalizeUnit(item.unit)` — one unit written to the row |
| `src/lib/storage.ts:367` | `applyStockDelta(item.current_stock, delta)` — delta is already in stock units |
| `src/lib/categories.ts:165` | Unknown → `pcs` |
| `src/components/purchases/PurchaseOrderFormModal.tsx:55` | Duplicated list, defaults to `pcs` |
| `src/components/purchases/PurchaseOrderFormModal.tsx:199` | `unit: inv.unit \|\| 'pcs'` |
| `src/components/purchases/GoodsReceivedModal.tsx:86` | `unit: poItem.unit \|\| 'pcs'` |
| `src/lib/grn-service.ts:281-303` | Received quantity applied directly to stock |
| `src/lib/purchase-return-service.ts:132,140` | Return quantity applied directly to stock |
| `src/lib/barcode-lookup.ts:156` | `unit = parsed.unit \|\| 'pack'` |
| `src/lib/barcode-lookup.ts:159` | `current_stock = Number(...quantity...)` with no unit |
| `src/components/CameraScanner.tsx:327` | Default `editUnit = 'pack'` |
| `src/components/CameraScanner.tsx:590-591` | OCR unit stored as the product unit |
| `src/lib/ocr-parser.ts:10-20` | Pack size lives only in the product name |
| `src/components/dashboard/KpiCards.tsx:63` | Sums all units together |
| `src/components/portal/ExecutiveMetricsRow.tsx:35-38` | Price × stock with no unit conversion |
| `src/lib/utils.ts:45-46` | Threshold comparison in stock units |

**Conclusion:** the integer roundings are few and localized. The harder problem is the **implicit assumption that the number entered equals stock units**, which appears in every mutation path.

---

## 3. Recommended database model

### 3.1 Design principles

1. **Base unit per dimension** is the canonical arithmetic unit:
   - mass → `g`
   - volume → `ml`
   - count → `pcs`
2. **Stock unit stays what it is today.** `inventory_items.unit` remains the human-facing stock unit for backward compatibility. A new `base_unit` + `stock_unit_factor` describes how to convert it.
3. **Every transaction line snapshots its own unit and factor.** Historical rows are never reinterpreted from current item configuration.
4. **All factors are positive `NUMERIC(18,6)`.** Use decimal string math in TypeScript, not binary floats.
5. **Identity defaults everywhere.** `factor = 1`, `base_unit = unit`, `sale_unit = unit`, `purchase_unit = unit` reproduce today's behaviour exactly.
6. **Additive and idempotent.** No column drops, no data rewrites, no balance changes in the first phase.

### 3.2 Proposed `inventory_items` additions (Phase 1)

```sql
-- PROPOSED — NOT APPLIED
ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS base_unit TEXT,
  ADD COLUMN IF NOT EXISTS stock_unit_factor NUMERIC(18,6) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS purchase_unit TEXT,
  ADD COLUMN IF NOT EXISTS purchase_unit_factor NUMERIC(18,6) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS sale_unit TEXT,
  ADD COLUMN IF NOT EXISTS sale_unit_factor NUMERIC(18,6) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS pack_size_base NUMERIC(18,3),
  ADD COLUMN IF NOT EXISTS quantity_version INTEGER NOT NULL DEFAULT 1;
```

Backfill (identity):

```sql
-- PROPOSED — NOT APPLIED
UPDATE public.inventory_items
SET base_unit = CASE
      WHEN unit IN ('kg','g') THEN 'g'
      WHEN unit IN ('L','ml') THEN 'ml'
      ELSE 'pcs'
    END,
    stock_unit_factor = CASE
      WHEN unit = 'kg' THEN 1000
      WHEN unit = 'L'  THEN 1000
      ELSE 1
    END,
    purchase_unit = unit,
    purchase_unit_factor = CASE
      WHEN unit = 'kg' THEN 1000
      WHEN unit = 'L'  THEN 1000
      ELSE 1
    END,
    sale_unit = unit,
    sale_unit_factor = CASE
      WHEN unit = 'kg' THEN 1000
      WHEN unit = 'L'  THEN 1000
      ELSE 1
    END
WHERE base_unit IS NULL;
```

`pack_size_base` is nullable and only set for packaged goods with a known net content (e.g. 1 pack = 100 g → `100`). It is **not** inferred from the name at migration time.

Optional `inventory_item_units` table for products sold in more than one unit at different prices (Phase 4):

```sql
-- PROPOSED — NOT APPLIED
CREATE TABLE IF NOT EXISTS public.inventory_item_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  inventory_item_id UUID NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  unit TEXT NOT NULL,
  factor_to_base NUMERIC(18,6) NOT NULL CHECK (factor_to_base > 0),
  selling_price NUMERIC(12,2) NOT NULL CHECK (selling_price >= 0),
  is_default_sale BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  UNIQUE (inventory_item_id, unit)
);
```

Example: rice stocked in `kg` (`stock_unit_factor=1000`, base `g`) can have rows for `kg` (factor 1000, ₹60) and `g` (factor 1, ₹0.08). Oil stocked in `L` can have `L` and `ml`. Packets stay `pcs` with identity factors.

### 3.3 Proposed ledger and line additions

```sql
-- PROPOSED — NOT APPLIED
ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS unit TEXT,
  ADD COLUMN IF NOT EXISTS unit_factor NUMERIC(18,6),
  ADD COLUMN IF NOT EXISTS quantity_base NUMERIC(18,3),
  ADD COLUMN IF NOT EXISTS stock_unit TEXT,
  ADD COLUMN IF NOT EXISTS stock_unit_factor NUMERIC(18,6),
  ADD COLUMN IF NOT EXISTS balance_after NUMERIC(18,3);

ALTER TABLE public.grn_items
  ADD COLUMN IF NOT EXISTS unit TEXT,
  ADD COLUMN IF NOT EXISTS unit_factor NUMERIC(18,6),
  ADD COLUMN IF NOT EXISTS quantity_base NUMERIC(18,3);

ALTER TABLE public.purchase_return_items
  ADD COLUMN IF NOT EXISTS unit TEXT,
  ADD COLUMN IF NOT EXISTS unit_factor NUMERIC(18,6),
  ADD COLUMN IF NOT EXISTS quantity_base NUMERIC(18,3);

ALTER TABLE public.purchase_order_items
  ADD COLUMN IF NOT EXISTS quantity_base NUMERIC(18,3);
```

Do **not** backfill `quantity_base` on legacy rows by multiplying with today's factor. Legacy rows have no unit snapshot, and item units may already have changed (see §2, L3/L4 and the Quick Add relabel defect). Leave them `NULL`, mark them as legacy via a `unit_source` column if desired, and treat a `NULL` unit as "stock unit at time of writing, unknown". New rows always populate it.

### 3.4 Proposed sales tables (Phase 2)

There is no server-side sales table today. Recommended minimum:

```sql
-- PROPOSED — NOT APPLIED
CREATE TABLE IF NOT EXISTS public.sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  receipt_number TEXT NOT NULL,
  total_amount NUMERIC(12,2) NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','upi')),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  client_generated_id UUID NOT NULL,
  UNIQUE (store_id, client_generated_id)
);

CREATE TABLE IF NOT EXISTS public.sale_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  sale_id UUID NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  inventory_item_id UUID REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  quantity NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL,
  unit_factor NUMERIC(18,6) NOT NULL CHECK (unit_factor > 0),
  quantity_base NUMERIC(18,3) NOT NULL CHECK (quantity_base > 0),
  unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  total NUMERIC(12,2) NOT NULL CHECK (total >= 0)
);
```

`UNIQUE (store_id, client_generated_id)` makes offline replay idempotent.

### 3.5 Constraints to add

```sql
-- PROPOSED — NOT APPLIED
ALTER TABLE public.inventory_items
  ADD CONSTRAINT inventory_unit_allowed
  CHECK (unit IN ('pcs','kg','g','L','ml','pack','cup','box','bag','pouch'));

ALTER TABLE public.inventory_items
  ADD CONSTRAINT inventory_base_unit_allowed
  CHECK (base_unit IN ('pcs','g','ml'));

ALTER TABLE public.inventory_items
  ADD CONSTRAINT inventory_factor_positive
  CHECK (stock_unit_factor > 0 AND purchase_unit_factor > 0 AND sale_unit_factor > 0);

ALTER TABLE public.inventory_items
  ADD CONSTRAINT inventory_pack_size_positive
  CHECK (pack_size_base IS NULL OR pack_size_base > 0);
```

Add these as `NOT VALID` first, then `VALIDATE CONSTRAINT` after auditing existing rows. This avoids a long lock and surfaces bad legacy data without blocking deployment.

### 3.6 Does this require rewriting existing products?

**No.** Every new column has an identity default:

- `base_unit` is derived from the existing unit (kg/g → g, L/ml → ml, everything else → pcs).
- `stock_unit_factor`, `purchase_unit_factor`, `sale_unit_factor` are `1000` for kg/L and `1` otherwise.
- `purchase_unit` and `sale_unit` copy `unit`.

`current_stock`, `cost_price`, `selling_price`, and `unit` are unchanged. The existing `unit` continues to mean "stock unit". A product that is bought, stocked, and sold in `pcs` is byte-for-byte equivalent after migration.

---

## 4. Unit conversion design

### 4.1 Dimensions and canonical factors

| Dimension | Base | Unit | Factor to base |
|---|---|---|---|
| Mass | `g` | `g` | 1 |
| Mass | `g` | `kg` | 1000 |
| Volume | `ml` | `ml` | 1 |
| Volume | `ml` | `L` | 1000 |
| Count | `pcs` | `pcs` | 1 |
| Count | `pcs` | `pack`, `box`, `bag`, `pouch`, `cup` | 1 (unless a pack size is defined) |

Rules:

- Never convert across dimensions. `kg → ml` must throw, not guess.
- Count units are **not** interchangeable by default. `1 box = 12 pcs` is a pack-size fact, not a universal conversion. It must be entered per item.
- `pack` with `pack_size_base` set is a *packaging* conversion (`1 pack = 100 g`), not a change of dimension.
- `cup` is ambiguous (volume or count). Treat it as count unless the item explicitly defines a volume pack size.

### 4.2 Canonical internal representation

Introduce a pure module, e.g. `src/lib/units.ts`:

```ts
export type Dimension = 'mass' | 'volume' | 'count';

export interface UnitResolution {
  baseUnit: 'g' | 'ml' | 'pcs';
  dimension: Dimension;
}

export interface UnitConversion {
  unit: string;
  factorToBase: number;   // positive
  dimension: Dimension;
}

export function dimensionOf(unit: string): Dimension;
export function factorToBase(unit: string, item?: InventoryItem): number;
export function toBase(quantity: number, unit: string, item?: InventoryItem): number;
export function fromBase(baseQuantity: number, unit: string, item?: InventoryItem): number;
export function convert(quantity: number, fromUnit: string, toUnit: string, item?: InventoryItem): number;
```

Implementation rules:

- Store factors and base quantities as **decimal strings** in the DB and as scaled integers in arithmetic. Do not do `0.1 + 0.2` on factors. The existing `quantity.ts` scaled-integer approach can be generalized: `SCALE = 1_000_000` for factors, `1000` for base quantities.
- `convert` returns a value normalized to the **target unit's precision**, but it must **never silently round** a value that cannot be represented. Return an error result or throw a typed `QuantityPrecisionError` when `quantity_base / target_factor` has more fractional digits than the storage supports.
- Conversion is only valid when `from.dimension === to.dimension`. Throw `UnitMismatchError` otherwise.
- Display formatting stays in `formatQuantity`; unit labels come from `unitTranslationKey`.

### 4.3 Quantity precision decision

This is the most important technical decision in the audit.

Current stock is `NUMERIC(12,2)` **in the stock unit**. Examples:

| Scenario | Stock unit | Base qty | Stock-unit qty | Representable today? |
|---|---|---|---|---|
| Buy 25 kg rice, sell 500 g | kg | 500 g | 0.5 kg | ✅ |
| Buy 20 L oil, sell 250 ml | L | 250 ml | 0.25 L | ✅ |
| Buy 100 packets, sell 2 | pcs | 2 pcs | 2 | ✅ |
| Sell 250 g rice | kg | 250 g | 0.25 kg | ✅ |
| Sell 1 g rice | kg | 1 g | 0.001 kg | ❌ rounds to 0.00 |
| Sell 1 ml oil | L | 1 ml | 0.001 L | ❌ rounds to 0.00 |
| Sell 50 g from a 100 g pack | kg or g | 50 g | 0.05 kg / 50 g | ✅ if stock unit is g |

Recommendation: **store base quantities as `NUMERIC(18,3)`** (grams/millilitres/pieces, 3 decimals). This is lossless for every realistic kirana sale and avoids changing the meaning of `current_stock` in Phase 1. In Phase 2, add `current_stock_base NUMERIC(18,3)` and dual-write it; in Phase 3, make it authoritative and treat `current_stock` as a display/derived value. Do **not** widen `current_stock` alone and call it done — the stock unit is still the wrong unit for cross-unit arithmetic.

If you prefer the smallest possible change: widen `current_stock` to `NUMERIC(14,4)`. That supports 1 g = 0.0001 kg but still fails for milligrams and is a weaker long-term model. The base-quantity approach is recommended.

### 4.4 Snapshot rule

Every line that affects stock stores:

```
unit              -- what the user typed
unit_factor       -- base units per 1 unit, at the time of the transaction
quantity_base     -- unit qty × unit_factor
stock_unit        -- item's unit at the time
stock_unit_factor -- base units per 1 stock unit, at the time
stock_delta       -- quantity_base / stock_unit_factor, rounded to allowed precision
```

This makes historical rows self-describing. Re-opening a 2026 GRN in 2028 still shows "10 g received, 0.01 kg added" even if the item was later re-labelled to `kg` with a different pack size.

---

## 5. Billing integration design

### 5.1 Desired behaviour

- If `sale_unit === stock_unit` (the default for existing products), behaviour is **identical** to today: integer steps remain valid, prices unchanged, deduction unchanged.
- If `sale_unit !== stock_unit`, the POS lets the cashier enter a quantity in the sale unit, validates it against converted stock, and deducts the exact stock-unit equivalent.

### 5.2 Line model

```ts
interface BillingLineItem {
  itemId: string;
  name: string;
  quantity: number;        // in saleUnit
  saleUnit: string;        // e.g. 'g'
  saleUnitFactor: number;  // base units per sale unit, e.g. 1
  unitPrice: number;       // price per saleUnit
  total: number;
  // snapshot at add time
  stockUnit: string;       // e.g. 'kg'
  stockUnitFactor: number; // 1000
}
```

`saleUnit` comes from `inventory_items.sale_unit` (default = `unit`). If `inventory_item_units` exists, the cashier can switch between rows (kg/g, L/ml, pack/pcs) and the `unitPrice` follows the selected row.

### 5.3 Validation before deduction

```ts
const availableBase = toBase(item.current_stock, item.unit, item);
const requestedBase = toBase(line.quantity, line.saleUnit, item);
if (requestedBase > availableBase + EPSILON) {
  reject(`Only ${formatQuantity(fromBase(availableBase, line.saleUnit, item))} ${line.saleUnit} available`);
}
const stockDeltaBase = requestedBase;             // base units
const stockDelta = stockDeltaBase / item.stockUnitFactor; // stock units
```

Requirements:

- **Reject before deducting.** Do not rely on `applyStockDelta` clamping at zero. Today an oversell silently zeroes stock; that must become an explicit error.
- Use a tolerance of at most half the smallest representable base unit, not a floating-point epsilon that hides real shortages.
- Validate **all lines before deducting any line**, so a multi-line sale cannot partially apply.
- If any deduction fails, restore the already-deducted lines or (better) apply the whole sale in one transaction.

### 5.4 Price semantics

Three price concepts must be distinguished explicitly:

| Field | Unit | Current meaning | Recommended meaning |
|---|---|---|---|
| `inventory_items.cost_price` | stock unit | cost per stock unit | cost per **stock unit** (unchanged) |
| `inventory_items.selling_price` | stock unit | selling price per stock unit | selling price per **sale unit** (default equals stock unit, so unchanged) |
| `purchase_order_items.unit_price` | PO line unit | price per line unit | price per **PO line unit** (unchanged, already snapshotted) |
| `inventory_item_units.selling_price` | that row's unit | — | price per **that unit** |

The only semantic change is `selling_price`, and it is invisible for every item whose `sale_unit === unit`. Document it in the migration notes and show the unit next to the price in AddItem/QuickAdd ("₹60 per kg", "₹0.08 per g").

Do not derive a gram price by dividing the kilogram price at display time without rounding rules; store the explicit per-unit price for each sale unit. Otherwise ₹60/kg becomes ₹0.0666…/g and totals drift.

### 5.5 Receipt and history

- Write `sale_items` with `unit`, `unit_factor`, `quantity_base`, and `unit_price`.
- Keep `recordSale`'s local cache for offline use, but make it write the same snapshot fields.
- Render historical receipts from the stored snapshot, not from the current item.
- Add `client_generated_id` and use it as the idempotency key on replay.

### 5.6 UI changes implied

- Quantity input: `step` depends on sale unit (`1` for pcs, `0.001` or `0.01` for kg/L, `1` for g/ml). Never `parseInt`.
- Show the converted equivalent next to the input: "500 g = 0.5 kg deducted".
- Disable "Add" when the requested quantity exceeds converted stock.
- Keep the item selector showing `current_stock` in the stock unit.
- For legacy items with identity factors, render exactly as today.

---

## 6. Stock ledger integration design

### 6.1 Invariants

1. Every stock-changing operation writes exactly **one** `stock_movements` row (plus a zero-quantity `damage` audit row where applicable).
2. Each row carries `unit`, `unit_factor`, `quantity_base`, `quantity` (stock-unit delta), `stock_unit`, and `stock_unit_factor`.
3. `quantity_base` is the source of truth for cross-unit reconciliation; `quantity` remains for backward compatibility with existing reports.
4. `balance_after` is optional but recommended for audit; it must be written inside the same transaction as the balance update.
5. Ledger rows are **append-only**. Corrections are new compensating rows, never edits or deletes.
6. A movement is applied either fully or not at all. No swallowed exceptions: `grn-service.ts:287-289` and `purchase-return-service.ts` currently `console.error` and continue.

### 6.2 Mutation flow (target)

```
UI (unit-aware quantity)
  -> StockService.applyMovement({
       itemId, storeId,
       inputUnit, inputQuantity,
       movementType, referenceType, referenceId,
       idempotencyKey
     })
  -> resolve item.stock_unit + factors (server-side preferred)
  -> validate dimension, precision, sufficiency
  -> BEGIN
       SELECT ... FOR UPDATE on inventory_items
       compute new balance in base units
       UPDATE current_stock (and current_stock_base when present)
       INSERT stock_movements (...snapshots..., balance_after)
     COMMIT
```

Phase 1–2 can keep the client-side implementation but must pass the full unit snapshot into `applyStockDelta`-style helpers and reject on error. Phase 5 moves the transaction to a `SECURITY DEFINER` RPC.

### 6.3 GRN integration

- `PurchaseOrderFormModal` should default the line unit to `purchase_unit` and store `quantity_base` at order time.
- `GoodsReceivedModal` displays the PO line unit and converts the received quantity to the item's stock unit **once**, using the PO line snapshot (fall back to the item's current factor if the PO line predates snapshots).
- `healthyQuantity` must operate in base units, not unit-agnostic numbers.
- Damaged quantity must be recorded with its own unit/factor, even though it adds no stock.
- `GrnService.recordGoodsReceived` must not swallow `adjustStock` errors. A failed stock update means the GRN is not fully recorded; queue it or roll it back.

### 6.4 Purchase return integration

- Return lines must carry `unit` and `unit_factor`, defaulting to the PO line unit or the item's purchase unit.
- `quantity` must be converted to the stock unit before `adjustStock`.
- Returns must be rejected if they exceed the stock available in that item (in base units), or at minimum surface a warning; today a return can drive stock to zero with no explanation.
- Prefill quantity should be `0` or a unit-appropriate minimum, not always `1`.

### 6.5 Historical data

- Leave legacy movements' new columns `NULL`.
- Add a `unit_source` marker (`legacy` / `snapshot`) if you want explicit reporting.
- Never backfill by multiplying legacy `quantity` with the current factor. That would rewrite history using present-day configuration and produce false balances.
- Reconciliation reports should flag `NULL`-unit movements separately rather than treating them as base units.

---

## 7. Offline synchronization considerations

### 7.1 What breaks today

- `mutationQueue` replays **absolute row updates**. If terminal A sells 1 kg and terminal B sells 1 kg while offline, replaying both `current_stock` values loses one sale.
- The duplicate guard is table + itemId + type within 2 s. Two legitimate rapid sales of different quantities can be collapsed or replayed out of order.
- The header's claim of `updated_at` conflict detection is not implemented.
- Sales never enter the queue, so offline sales are invisible to the server permanently.
- Cached items/GRNs/movements are unversioned JSON. New fields must be optional on read, and cached legacy rows need identity fallbacks.

### 7.2 Recommended approach

1. **Queue commands, not state.** Replace `{ type: 'UPDATE', data: { current_stock: 12 } }` with `{ kind: 'APPLY_MOVEMENT', itemId, inputUnit, inputQuantity, idempotencyKey, occurredAt }`. The server resolves the factor and applies a delta.
2. **Idempotency key per logical operation.** Generate once at the UI action, reuse across retries and across local/server writes. Enforce `UNIQUE` server-side.
3. **Ordering.** Replay in `occurredAt` order per item; allow independent items to replay in parallel. Include a monotonic client sequence number.
4. **Version checks.** Add `quantity_version` on `inventory_items`, increment on every stock change, and reject stale absolute updates. For command replay, version is not needed if the server applies deltas atomically.
5. **Unit snapshot in the queue payload.** Capture `inputUnit`, `unitFactor`, `stockUnitFactor` **at the time of the offline action**. If the item's configuration changes before replay, the queued transaction still means what the cashier saw. Reject the replay with a clear conflict if the factor changed and the conversion would differ.
6. **Local cache migration.** Bump a `schema_version` key; on read, fill missing factors with identity defaults (`factor = 1`, `base_unit` derived from `unit`). Never drop cached items or sales.
7. **Sales sync.** Add `sales` + `sale_items` to the queue with `client_generated_id`; keep the local cache as the offline read model.
8. **Cross-tab sync.** Extend `SyncEventPayload` with the new unit fields; ignore unknown fields for forward compatibility.
9. **Conflict UX.** When replay is rejected (insufficient stock, dimension mismatch, factor changed), surface a "needs review" queue item rather than silently dropping it.

### 7.3 Precision in the queue

JSON numbers are IEEE-754 doubles. A factor of 1000 and quantities with 3 decimals are exactly representable, but `0.1 + 0.2` arithmetic is not. Keep the scaled-integer helpers for all local math and serialize quantities as strings or integers (base units) if you want byte-exact replay. At minimum, normalize to the storage scale before enqueueing.

---

## 8. RLS and security considerations

### 8.1 Current state

- `inventory_items` RLS: select/insert/update for any store member; delete for owner/manager (`supabase/schema.sql:621-652`).
- Helpers are `private.is_store_owner`, `private.is_store_member`, `private.has_store_role`, all `SECURITY DEFINER` with `SET search_path = ''` (`supabase/migrations/20261111_secure_rls_remediation.sql:580-616`). This is the correct pattern to reuse.
- Purchases tables enable RLS and revoke `PUBLIC`/`anon`, granting DML to `authenticated` and all to `service_role` (`20261115_purchases_module.sql:298-314, 804-835`).
- There is **no database constraint** tying a child row's `store_id` to its parent's `store_id`. RLS on `grn_items` checks the row's own `store_id`, which a malicious member could mismatch with the parent GRN's store.
- There is no `CHECK` on `unit` and no positive-factor check.

### 8.2 Requirements for the new model

1. **Store-scoped policies on every new table.** Reuse `private.is_store_member(store_id)` for select/insert, `private.has_store_role(store_id, ARRAY['owner','manager'])` for destructive operations.
2. **Revoke `PUBLIC` and `anon`.** Grant only the needed DML to `authenticated`; `service_role` for migrations/jobs.
3. **Enforce parent-store consistency.** Add a composite FK or a `BEFORE INSERT/UPDATE` trigger that verifies `inventory_item_id` belongs to the same `store_id`. Do not trust the client's `store_id`.
4. **Make ledger rows append-only.** RLS `UPDATE`/`DELETE` should be denied for `authenticated`, or limited to owner/manager with an audit reason. Corrections are compensating inserts.
5. **Validate unit and factor server-side.** `CHECK` constraints plus a trigger validating `base_unit`/`stock_unit_factor` consistency (kg must map to g with 1000; L to ml with 1000).
6. **Guard the stock RPC.** If Phase 5 adds `apply_stock_movement`, make it `SECURITY DEFINER`, `SET search_path = ''`, verify `auth.uid()` is a member of the row's store, validate the idempotency key, and take `FOR UPDATE` on the item.
7. **Do not widen access to fix conversions.** The fact that the client needs to resolve factors does not justify broader grants. Factors are item metadata and can be read with the existing select policy.
8. **Audit fields.** `created_by` on movements/sales should default to `auth.uid()` server-side, not trust a client-supplied value.
9. **Sensitive price data.** `cost_price` and purchase prices are already member-visible; if cashiers should not see cost, that requires a view/column policy. Out of scope for this audit but relevant when adding `inventory_item_units`.

### 8.3 Validation helpers must not become an oracle

`normalizeUnit`'s silent fallback hides bad data. The DB `CHECK` is the real boundary. The UI should show a validation error for unknown units and require the user to pick a supported unit, rather than quietly converting to `pcs`.

---

## 9. Migration strategy

### 9.1 Principles

- Additive and idempotent.
- No row deletion, no balance rewrite, no unit rewrite.
- Transaction-wrapped per migration file.
- Backfill only derived defaults; never derive history.
- Deploy schema before code that depends on it; keep code reading with fallbacks.
- Rollback must be possible by ignoring the new columns (they are nullable or defaulted).

### 9.2 Pre-migration audit queries (read-only)

Run these against a **staging clone** first:

```sql
-- 1. Units outside the allowlist
SELECT unit, COUNT(*) FROM public.inventory_items
WHERE unit NOT IN ('pcs','kg','g','L','ml','pack','cup','box','bag','pouch')
GROUP BY unit;

-- 2. Stock values that are not 2-dp-representable (sanity check)
SELECT id, current_stock FROM public.inventory_items
WHERE current_stock <> round(current_stock, 2);

-- 3. PO lines whose unit differs from the linked item's unit
SELECT poi.id, poi.product_name, poi.unit AS po_unit, ii.unit AS item_unit,
       poi.quantity, ii.current_stock
FROM public.purchase_order_items poi
JOIN public.inventory_items ii ON ii.id = poi.inventory_item_id
WHERE poi.unit IS DISTINCT FROM ii.unit;

-- 4. GRN lines linked to items with an unknown or mismatched unit
SELECT gi.id, gi.received_qty, ii.unit
FROM public.grn_items gi
JOIN public.inventory_items ii ON ii.id = gi.inventory_item_id
WHERE gi.inventory_item_id IS NOT NULL
  AND ii.unit NOT IN ('pcs','kg','g','L','ml','pack','cup','box','bag','pouch');

-- 5. Return lines that could have over-deducted
SELECT pri.id, pri.quantity, ii.unit, ii.current_stock
FROM public.purchase_return_items pri
JOIN public.inventory_items ii ON ii.id = pri.inventory_item_id
WHERE ii.current_stock = 0 AND pri.quantity > 0;

-- 6. Store-scope mismatches
SELECT gi.id
FROM public.grn_items gi
JOIN public.inventory_items ii ON ii.id = gi.inventory_item_id
WHERE gi.store_id <> ii.store_id;
```

Query 3 is the key one: it lists every historical PO line that is already unit-mismatched. Those rows need a **manual review**, not an automatic conversion, because the intent at receipt time is unknown.

### 9.3 Rollout sequence

1. **Schema (Phase 1):** add nullable/defaulted columns, add `NOT VALID` constraints, create `inventory_item_units`.
2. **Backfill identity factors** in a single transaction. Verify `stock_unit_factor` matches the unit mapping and that `current_stock` is unchanged (`SUM` before/after and row-level checksum).
3. **Validate constraints** (`VALIDATE CONSTRAINT`) after the audit queries pass.
4. **Deploy code** that reads factors but still treats `sale_unit`/`purchase_unit` as `unit` by default. Assert in tests that all existing flows produce identical results.
5. **Phase 2:** add sales tables, dual-write base quantities, enable unit-aware POS behind a feature flag.
6. **Phase 3:** convert GRN/returns; first in shadow mode (compute converted value, log the difference, still apply the legacy value), then in enforcement mode.
7. **Phase 5:** introduce the atomic RPC; route writes through it and keep the client path as fallback.

### 9.4 Rollback plan

- Code rollback: old code ignores new columns; identity defaults mean no behavioural change.
- Schema rollback: drop the new columns and tables in reverse order, but only after the code no longer reads them. Do not drop `current_stock_base` if it has become the authoritative balance.
- Data rollback: none needed in Phase 1 because no existing value changes.
- Feature-flag rollback: disable `unitAwareBilling` / `unitAwarePurchasing` to restore legacy paths.

### 9.5 Migration risks

| Risk | Mitigation |
|---|---|
| Backfill misclassifies a unit (e.g. `cup` as volume) | Explicit allowlist; `cup` → count/identity; log and review |
| Existing `normalizeUnit` already corrupted a unit to `pcs` | Query the source data / audit log; do not auto-guess; surface as review list |
| PO lines already mismatched | Query 3; manual review; no silent correction |
| `NUMERIC(12,2)` precision loss | Base quantities in Phase 2; reject unrepresentable sales in the interim |
| RLS gap on new tables | Same policy template + parent-store trigger; test as anon/other-store user |
| Offline queue replays with new factors | Snapshot factors at action time; conflict queue |
| Historical movement ambiguity | Leave `NULL`; never recompute |

---

## 10. Phased implementation and testing plan

### Phase 1 — Conversion foundation (no behaviour change)

**Deliverables**

- `src/lib/units.ts` with dimensions, factors, `toBase`, `fromBase`, `convert`, typed errors.
- Additive SQL migration with identity defaults and `NOT VALID` constraints.
- `InventoryItem` optional unit fields; `normalizeUnit` stops silently coercing unknown values (returns a validation result or throws at write boundaries).
- Single source of truth for `UNIT_OPTIONS`; delete the duplicate in `PurchaseOrderFormModal.tsx:55`.
- Tests: factor table, dimension mismatch, round-trip conversion, identity backward compatibility, SQL backfill idempotency.

**Exit criteria**

- Existing inventory tests unchanged and green.
- `current_stock` sum and per-row values identical before/after migration.
- No UI change visible to a user with only `pcs`/`pack` products.

### Phase 2 — Unit-aware POS and sales ledger

**Deliverables**

- `sales` + `sale_items` tables with RLS.
- Billing line carries `saleUnit`, `saleUnitFactor`, `stockUnit`, `stockUnitFactor`, `unitPrice`.
- Fractional quantity input with unit-appropriate `step`; remove `parseInt`.
- Pre-flight stock validation in base units; reject before deducting; all-or-nothing sale.
- Persist sale snapshots locally and (when online) to Supabase with `client_generated_id`.
- `current_stock_base` dual-write.
- Dashboard revenue reads from sales snapshots.

**Exit criteria**

- Buy 25 kg → sell 500 g → stock is exactly 24.5 kg and the ledger shows `-500 g` / `-0.5 kg`.
- Buy 20 L → sell 250 ml → stock is exactly 19.75 L.
- Buy 100 packets → sell 2 → stock is exactly 98.
- Selling more than available is rejected with no stock change.
- Legacy `pcs` products behave exactly as before.

### Phase 3 — Unit-aware purchasing

**Deliverables**

- PO line defaults to `purchase_unit`; line unit selectable; `quantity_base` stored.
- GRN converts received/damaged quantities to stock units using the PO line snapshot; no swallowed errors.
- Purchase returns carry unit/factor; convert before deducting; validate against available stock.
- Return form no longer hardcodes `1`.
- Supplier PO generator accepts fractional quantities.
- Shadow-mode conversion log before enforcement.

**Exit criteria**

- PO for 10 g against a kg item receives 0.01 kg, not 10 kg.
- Return of 250 ml against an L item deducts 0.25 L.
- Mismatched legacy PO lines are flagged for review, not auto-converted.

### Phase 4 — Pack sizes, multi-unit pricing, reporting

**Deliverables**

- `pack_size_base` on items; UI to enter net content for packaged goods.
- `inventory_item_units` for kg/g, L/ml, pack/pcs price lists.
- Barcode/OCR can populate pack size when present, but never guesses it from the name.
- Unit-aware valuation: convert to base before `cost × stock`.
- Unit-aware low-stock thresholds (`min_stock_threshold` → numeric + unit).
- KPI cards either show per-dimension totals or a clearly labelled count-of-items metric.
- Sales/purchase reports group by unit or base dimension.

**Exit criteria**

- A 100 g pack can be sold as 1 pack or 50 g (if configured) with correct deduction and revenue.
- Inventory valuation is dimensionally consistent.
- "Units In Stock" no longer implies a physical total across kg/ml/pcs.

### Phase 5 — Atomic server-side stock and RLS hardening

**Deliverables**

- `apply_stock_movement` RPC: `SECURITY DEFINER`, pinned `search_path`, store membership check, `FOR UPDATE`, idempotency key, ledger insert in the same transaction.
- Command-based mutation queue (delta, not absolute row).
- Append-only ledger policies.
- Parent-store consistency trigger for all child tables.
- Replay/conflict tests.

**Exit criteria**

- Concurrent sales from two clients never lose a movement.
- Replaying the same idempotency key is a no-op.
- Cross-store child-row insertion is rejected by the DB.
- Offline sale → reconnect → exactly one server sale and one movement.

### Test matrix

| Area | Test type | Cases |
|---|---|---|
| Conversion | Unit | g↔kg, ml↔L, pcs identity, dimension mismatch, zero/negative, precision boundary |
| Quantity helpers | Unit | existing 11 tests stay green; 3-dp base values; no float drift |
| Schema | PGlite/SQL | idempotent migration, identity backfill, constraints, sum unchanged |
| RLS | SQL as roles | member/owner/manager/anon/cross-store for each new table |
| POS | Integration | 500 g from 25 kg, 250 ml from 20 L, 2 from 100, oversell rejection, multi-line atomicity |
| Purchasing | Integration | PO unit ≠ stock unit, partial GRN, damaged qty, return conversion |
| Offline | Integration | queue replay, duplicate idempotency key, factor changed while offline, ordering |
| Regression | E2E | all-`pcs` store behaves identically; integer quantities unchanged; receipts unchanged |
| Reporting | Unit | valuation in base units, mixed-unit totals labelled correctly |

### Regression guarantees to enforce

- No migration changes any existing `current_stock` value.
- No existing product gains a non-identity factor without explicit user action.
- Integer-based products keep integer UI steps and identical totals.
- Historical transactions render from snapshots, never from current config.
- No RLS policy is widened to make conversion work.

---

## 11. Decisions required before implementation

1. **Precision model:** adopt base quantities (`g`/`ml`/`pcs`, `NUMERIC(18,3)`) as the long-term source of truth, or minimally widen `current_stock` to `NUMERIC(14,4)`? Recommendation: base quantities.
2. **Price semantics:** confirm `selling_price` becomes "per sale unit" (identical today) and `cost_price` remains "per stock unit". Recommendation: yes, with the unit shown in the UI.
3. **Pack size entry:** should packaged goods require an explicit net content before they can be sold by weight/volume? Recommendation: yes; no name-based inference.
4. **Multi-unit price list:** is `inventory_item_units` needed in Phase 2, or can Phase 2 ship with one `sale_unit` per item and defer multi-price to Phase 4? Recommendation: defer to Phase 4; one sale unit per item covers the required examples.
5. **Legacy mismatched PO lines:** manual review list vs. best-effort conversion? Recommendation: manual review, leave `quantity_base` null.
6. **Sales table rollout:** write sales to Supabase in Phase 2, or keep device-local until Phase 5? Recommendation: Phase 2, because reporting and audit depend on it.
7. **Low-stock thresholds:** migrate `min_stock_threshold` to numeric in Phase 1 or Phase 4? Recommendation: Phase 4, with a documented interim limitation.

---

## Appendix A — Key file/line index

| Concern | File | Lines |
|---|---|---|
| Inventory item type | `src/lib/types.ts` | 84-101 |
| Sale transaction type | `src/lib/types.ts` | 192-206 |
| PO line type | `src/lib/types.ts` | 259-272 |
| GRN line type | `src/lib/types.ts` | 295-308 |
| Stock movement type | `src/lib/types.ts` | 417-429 |
| Unit list / normalize | `src/lib/categories.ts` | 23-34, 156-166 |
| Decimal helpers | `src/lib/quantity.ts` | 21-83 |
| Inventory table | `supabase/schema.sql` | 34-49 |
| Inventory RLS | `supabase/schema.sql` | 621-652 |
| Purchases line schema | `supabase/migrations/20261115_purchases_module.sql` | 79-92, 111-121, 178-190, 195-211 |
| Purchases RLS/grants | `supabase/migrations/20261115_purchases_module.sql` | 298-314, 804-835 |
| RLS helpers | `supabase/migrations/20261111_secure_rls_remediation.sql` | 580-616 |
| Fractional stock migration | `supabase/migrations/20261119_fractional_stock.sql` | whole file |
| Storage write path | `src/lib/storage.ts` | 25-37, 298-357, 362-375 |
| Sales local cache | `src/lib/storage.ts` | 476-520 |
| Mutation queue | `src/lib/mutation-queue.ts` | 22-32, 95-98 |
| POS billing | `src/components/dashboard/BillingModal.tsx` | 42, 57-88, 95-135, 200-211 |
| Quick add stock | `src/components/inventory/QuickAddStockModal.tsx` | 174-245, 437-456 |
| PO form | `src/components/purchases/PurchaseOrderFormModal.tsx` | 55, 183-206, 481-496 |
| GRN form | `src/components/purchases/GoodsReceivedModal.tsx` | 78-86, 153-175 |
| GRN service | `src/lib/grn-service.ts` | 195-326, 427-466 |
| Purchase return service | `src/lib/purchase-return-service.ts` | 95-145, 182-190 |
| Purchase return form | `src/components/purchases/PurchaseReturnFormModal.tsx` | 89-99, 227-255 |
| Supplier PO generator | `src/components/portal/SupplierPoGeneratorModal.tsx` | 83, 104, 325 |
| KPI aggregation | `src/components/dashboard/KpiCards.tsx` | 63-65, 95, 135-136 |
| Inventory valuation | `src/components/portal/ExecutiveMetricsRow.tsx` | 31-38 |
| Status/threshold logic | `src/lib/utils.ts` | 42-46 |
| Barcode payload | `src/lib/barcode-lookup.ts` | 156-159 |
| Camera scanner | `src/components/CameraScanner.tsx` | 310-313, 565-591 |
| OCR pack parsing | `src/lib/ocr-parser.ts` | 10-20, 188 |

---

## Appendix B — Verification performed

- Read-only review of the files above; no writes to code, schema, or data.
- Confirmed there is no stock RPC/trigger in `supabase/`.
- Confirmed there is no `sales`/`sale_items` table.
- Confirmed `current_stock` is `NUMERIC(12,2)` and `unit` has no `CHECK`.
- Confirmed purchase line quantities are `NUMERIC(10,2)` and only PO lines carry a unit.
- **Not verified:** live Supabase RLS behaviour and production data distribution — no credentials were available. SQL behaviour has only been verified locally with PGlite; the queries in §9.2 must be run against a staging clone before any migration.

---

**Approval gate:** This document is analysis and recommendation only. No implementation, schema change, or data migration will be started until the decisions in §11 are confirmed and this plan is approved.
