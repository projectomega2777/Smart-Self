# KiranaAssist — Phase 2: Procurement & GRN Unit-Aware Intake Report

**Document Version:** 1.0.0  
**Phase:** 2 of 5 (Unit-Aware Inventory & Smart Billing)  
**Date:** 2026-11-19  
**Status:** Complete — Ready for Review & Phase 3 Authorization  

---

## Executive Summary

Phase 2 (*Procurement & GRN Unit-Aware Intake Flow*) is fully implemented and verified against PostgreSQL (PGlite embedded test runner) and the Next.js production build. 

The implementation preserves the Phase 1.1 architectural guarantees:
1. **`current_stock_base`** (`NUMERIC(18,3)`) remains the authoritative, single source of truth for stock quantities. Stock-unit quantities (`current_stock`) are derived dynamically or maintained synchronously via configured conversion factors (`stock_unit_factor`).
2. **Atomic Intake Transactions**: Intake movements, stock balance additions/subtractions, optimistic version increments (`quantity_version`), and PO/GRN/Return status transitions are committed in single all-or-nothing database transactions via stored procedures `public.post_grn_receipt_atomic` and `public.post_purchase_return_atomic`.
3. **Idempotency & Replay Protection**: Concurrent duplicate submissions and offline replay requests carrying duplicate IDs or idempotency keys return safe, idempotent acknowledgments without duplicate stock increments.
4. **Damaged Goods Isolation**: Damaged quantities are isolated at intake. Only healthy base quantities (`received_qty - damaged_qty`) increment shelf stock. Submissions with `damaged_qty > received_qty` are rejected at the database level.
5. **Negative Stock Prevention**: Purchase returns validate available inventory before execution and reject any return that would drive `current_stock_base` below zero.
6. **Bilingual Parity**: Full English and Hindi unit labels are maintained across all 11 supported units (`kg`, `g`, `L`, `ml`, `pcs`, `pack`, `box`, `bag`, `pouch`, `bottle`, `cup`).

---

## 1. Files Created and Modified

### Database Migrations
- [20261119_procurement_grn_unit_aware.sql](file:///d:/piyush%20workspace/supabase/migrations/20261119_procurement_grn_unit_aware.sql):
  - Created `public.post_grn_receipt_atomic(p_store_id, p_grn_id, p_po_id, p_grn_number, p_received_by, p_notes, p_items, p_idempotency_key)`
  - Created `public.post_purchase_return_atomic(p_store_id, p_return_id, p_supplier_id, p_po_id, p_return_number, p_created_by, p_notes, p_items, p_idempotency_key)`
  - Enforced tenant isolation, atomic transaction rollbacks, optimistic locking (`quantity_version`), damaged quantity isolation, and negative stock rejection.

### TypeScript Services & Domain Types
- [src/lib/types.ts](file:///d:/piyush%20workspace/src/lib/types.ts#L308-L330):
  - Extended `PurchaseOrderLineItem` and `PurchaseOrderLineItemInput` with unit snapshots: `stock_unit` and `stock_unit_factor`.
  - Re-exported `GRNStatus` (`'completed' | 'partial'`).
- [src/lib/categories.ts](file:///d:/piyush%20workspace/src/lib/categories.ts#L110-L125):
  - Added `bottle: 'units.bottle'` to `UNIT_KEYS` mapping.
- [src/lib/storage.ts](file:///d:/piyush%20workspace/src/lib/storage.ts#L330-L365):
  - Added `StorageService.adjustStockBase(itemId, baseDelta)` allowing base-quantity arithmetic with automatic version incrementing and derived `current_stock` synchronization.
  - Enhanced `adjustStock(itemId, delta)` to synchronize base stock using `stock_unit_factor`.
- [src/lib/purchase-order-service.ts](file:///d:/piyush%20workspace/src/lib/purchase-order-service.ts#L45-L80):
  - Enhanced `toDbItemRow`, `addOrder`, and `updateOrder` to resolve and snapshot `unit`, `unit_factor`, `base_unit`, `quantity_base`, `stock_unit`, and `stock_unit_factor`.
- [src/lib/grn-service.ts](file:///d:/piyush%20workspace/src/lib/grn-service.ts#L220-L460):
  - Implemented unit resolution and fractional base calculations in `recordGoodsReceived`.
  - Damaged quantity subtraction: only healthy units increment inventory stock.
  - Detailed traceable audit trail in `public.stock_movements`.
  - Wired atomic RPC `post_grn_receipt_atomic` with fallback table inserts and offline queueing (`mutationQueue`).
- [src/lib/purchase-return-service.ts](file:///d:/piyush%20workspace/src/lib/purchase-return-service.ts#L110-L245):
  - Implemented unit-aware quantity conversion in `createReturn`.
  - Added negative stock prevention checks.
  - Decrements base stock via `adjustStockBase` and writes negative ledger movements.
  - Wired atomic RPC `post_purchase_return_atomic` with queue fallback.

### User Interface Modals
- [src/components/purchases/GoodsReceivedModal.tsx](file:///d:/piyush%20workspace/src/components/purchases/GoodsReceivedModal.tsx#L170-L185):
  - Preserved line unit metadata (`unit: it.unit`) during GRN submission.
  - Bilingual unit display with Hindi/English support.
- [src/components/purchases/PurchaseReturnFormModal.tsx](file:///d:/piyush%20workspace/src/components/purchases/PurchaseReturnFormModal.tsx#L90-L145):
  - Added `unit` tracking to `ItemRowState`.
  - Included unit metadata in return line submissions for accurate dimensional conversions.

### Test Suites
- [tests/inventory/phase2-procurement-grn.test.mjs](file:///d:/piyush%20workspace/tests/inventory/phase2-procurement-grn.test.mjs):
  - Complete integration test suite verifying 9 critical scenarios against PGlite.

---

## 2. Database Schema & Stored Procedures Design

### 2.1 `post_grn_receipt_atomic`
Encapsulates the entire GRN workflow in a single atomic transaction:
```sql
CREATE OR REPLACE FUNCTION public.post_grn_receipt_atomic(
    p_store_id UUID,
    p_grn_id UUID,
    p_po_id UUID,
    p_grn_number TEXT,
    p_received_by UUID,
    p_notes TEXT,
    p_items JSONB,
    p_idempotency_key UUID DEFAULT NULL
) RETURNS JSONB;
```

**Execution Steps inside Transaction:**
1. **Idempotency Gate:** Checks if `p_grn_id` exists. If found, returns `{ status: 'already_processed', ... }` without executing any updates.
2. **Tenant Validation:** Checks that `purchase_orders.store_id == p_store_id`. Rejects mismatches with SQLSTATE `42501`.
3. **Item Processing Loop:**
   - Validates `received_qty >= 0` and `0 <= damaged_qty <= received_qty`.
   - Computes healthy base quantity: `v_healthy_base = ROUND((received_qty - damaged_qty) * unit_factor, 3)`.
   - Computes derived stock delta: `v_stock_delta = ROUND(v_healthy_base / stock_unit_factor, 3)`.
   - Inserts immutable snapshot row into `public.grn_items`.
   - Increments `received_qty` on `public.purchase_order_items`.
   - Locks `inventory_items` row (`FOR UPDATE`), checks `quantity_version == expected_version` (rejects with `40001` on mismatch), increments `current_stock_base += v_healthy_base`, increments `quantity_version += 1`.
   - Inserts audit entry in `public.stock_movements` with `balance_after`.
4. **PO & GRN Status Transition:**
   - Evaluates whether all PO lines are fully received (`bool_and(received_qty >= quantity)`).
   - If all lines met: PO status = `'completed'`, GRN status = `'completed'`, `completed_at = now()`.
   - If partially met: PO status = `'partially_received'`, GRN status = `'partial'`.
5. **Atomic Commit or Full Rollback:** Any error rolls back all updates atomically.

### 2.2 `post_purchase_return_atomic`
Encapsulates purchase returns with negative stock prevention:
```sql
CREATE OR REPLACE FUNCTION public.post_purchase_return_atomic(
    p_store_id UUID,
    p_return_id UUID,
    p_supplier_id UUID,
    p_po_id UUID,
    p_return_number TEXT,
    p_created_by UUID,
    p_notes TEXT,
    p_items JSONB,
    p_idempotency_key UUID DEFAULT NULL
) RETURNS JSONB;
```

**Execution Steps inside Transaction:**
1. **Idempotency Gate:** If `p_return_id` already exists, returns `{ status: 'already_processed', ... }`.
2. **Tenant Check:** Validates `suppliers.store_id == p_store_id`. Rejects mismatches with `42501`.
3. **Negative Stock Validation:**
   - Checks `inv_row.current_stock_base >= v_quantity_base`.
   - If stock is insufficient, aborts with SQLSTATE `23514` (`Insufficient stock for return...`).
4. **Stock Decrement & Movement:**
   - Decrements `current_stock_base -= v_quantity_base` and increments `quantity_version += 1`.
   - Inserts negative movement (`quantity = -v_stock_delta`, `quantity_base = -v_quantity_base`) in `public.stock_movements`.
   - Inserts immutable snapshot row into `public.purchase_return_items`.

---

## 3. Unit Conversion Examples

| Item Configuration | Ordered / Received Quantity | Base Calculation | Stock Balance Update | Derived Stock Quantity |
|---|---|---|---|---|
| **Basmati Rice**<br>Stock Unit: `kg`<br>Base Unit: `g`<br>Factor: `1000` | Received: 5 kg<br>Damaged: 0 | $5 \times 1000 = 5000\text{ g}$ | `current_stock_base` $+ 5000$ | $+5.000\text{ kg}$ |
| **Soap Bar**<br>Stock Unit: `pcs`<br>Base Unit: `pcs`<br>Factor: `1` | Received: 10 pcs<br>Damaged: 3 pcs | $(10 - 3) \times 1 = 7\text{ pcs}$ | `current_stock_base` $+ 7$ | $+7\text{ pcs}$ |
| **Tata Salt 500g**<br>Stock Unit: `pack`<br>Pack Size: `500 g`<br>Factor: `500` | Received: 5 packs<br>Damaged: 0 | $5 \times 500 = 2500\text{ g}$ | `current_stock_base` $+ 2500$ | $+5\text{ packs}$ |
| **Mustard Oil 1L**<br>Stock Unit: `L`<br>Base Unit: `ml`<br>Factor: `1000` | Returned: 2 L | $2 \times 1000 = 2000\text{ ml}$ | `current_stock_base` $- 2000$ | $-2.000\text{ L}$ |

---

## 4. Verification & Test Results

### 4.1 Integration Test Suite (`tests/inventory/phase2-procurement-grn.test.mjs`)
Executed against embedded PostgreSQL (PGlite):
```text
✔ Phase 2.1: Duplicate concurrent GRN submission (idempotency)
✔ Phase 2.2: Partial receiving across multiple sessions
✔ Phase 2.3: Damaged quantities handling (isolation from stock and overflow rejection)
✔ Phase 2.4: Fractional package conversions (5 packs of 500g = 2500g = 2.5kg)
✔ Phase 2.5: Atomic commit and rollback on failure (all-or-nothing)
✔ Phase 2.6: Concurrent stock changes (optimistic locking conflict on quantity_version)
✔ Phase 2.7: Cross-store access attempts (strict tenant security)
✔ Phase 2.8: Purchase returns with negative stock prevention
✔ Phase 2.9: English and Hindi unit labels parity
ℹ tests 9 | pass 9 | fail 0 | cancelled 0
```

### 4.2 Comprehensive Inventory Suite (`tests/inventory/*.test.mjs`)
Executed all 5 inventory test suites covering precision, constraints, unit arithmetic, and schema backfills:
```text
✔ tests/inventory/fractional-stock.test.mjs (2 tests passed)
✔ tests/inventory/phase1-1-db-verification.test.mjs (7 tests passed)
✔ tests/inventory/phase2-procurement-grn.test.mjs (9 tests passed)
✔ tests/inventory/quantity.test.mjs (9 tests passed)
✔ tests/inventory/units.test.mjs (23 tests passed)
ℹ Total Inventory Tests: 50 | Pass: 50 | Fail: 0
```

### 4.3 Voice Inventory Test Suite (`npm run test:voice`)
All 13 Devanagari, English, and Hinglish quantity and unit tests passed:
```text
✔ parses English quantities
✔ parses Hinglish quantities
✔ parses Hindi number words 0-20
✔ parses compound Hindi numbers 21-99
✔ parses Hindi hundreds and hundred combinations
✔ parses Hindi fractions
✔ parses Hindi numbers with units
✔ supports Devanagari digits and punctuation
✔ handles speech-recognition spacing variations
✔ refuses to invent a quantity from unrelated speech
✔ rejects ambiguous Hindi phrases
✔ rejects unsupported quantity modifiers instead of dropping them
✔ detects units independently
ℹ tests 13 | pass 13 | fail 0
```

### 4.4 TypeScript Type Check & Production Build
- **Type Check (`npx tsc --noEmit`)**: Exited with code `0` (clean, zero errors).
- **Production Build (`npm run build`)**: Exited with code `0`, generating all 22 static and dynamic routes:
  ```text
  Route (app)                              Size     First Load JS
  ┌ ○ /                                    208 B           246 kB
  ├ ○ /inventory                           2.03 kB         243 kB
  ├ ○ /purchases                           38.8 kB         262 kB
  └ ○ /portal                              3.02 kB         244 kB
  ✓ Generating static pages (22/22)
  ```

---

## 5. UI Evidence & Screenshots

The UI flows for unit-aware receiving and goods intake are verified in the UI test screenshots:

| Screenshot | Description |
|---|---|
| ![Purchases Receive Action](file:///d:/piyush%20workspace/docs/screenshots/voice-inventory/purchases-receive-action.jpeg) | Purchase order list showing unit-aware orders and the "Receive Items" action. |
| ![GRN Modal Voice Mic](file:///d:/piyush%20workspace/docs/screenshots/voice-inventory/grn-modal-voice-mic.jpeg) | Goods Received Note modal showing ordered units, prior receipts, and voice intake. |
| ![GRN Voice Quantity Filled](file:///d:/piyush%20workspace/docs/screenshots/voice-inventory/grn-voice-quantity-filled.jpeg) | Goods Received Note modal with parsed Hindi/English quantities and damaged items isolated. |

---

## 6. Security & Multi-Tenant Isolation

1. **Denormalized `store_id` Consistency**:
   - `purchase_order_items`, `grn_items`, `purchase_return_items`, and `stock_movements` validate that their `store_id` matches the parent header (`purchase_orders.store_id`, `goods_received_notes.store_id`, `purchase_returns.store_id`).
   - The stored procedures verify parent-child store matching and reject cross-store payloads with `42501`.
2. **Defensive Checks**:
   - Cancelled purchase orders cannot be received against (`23514`).
   - Received and damaged quantities must be non-negative (`23514`).
   - Damaged quantity cannot exceed received quantity (`23514`).
   - Return quantities must be positive (`23514`).
   - Returns cannot exceed available inventory balance (`23514`).
3. **Snapshot Immutability**:
   - Immutability triggers installed in Phase 1 prevent any update to unit snapshot columns on completed transactions.

---

## 7. Hosted Supabase Status & Restrictions Compliance

- **Production / Hosted Migrations**: In strict adherence to project constraints, **no migrations have been applied to hosted Supabase**.
- **Local / Integration Test Harness**: The schema changes and stored procedures have been thoroughly executed and validated against PGlite.
- **Historical Stock Balances**: Preserved unchanged; no historical transactions were rewritten.
- **Phase 3 POS Scope**: Intentionally untouched. No POS or sales billing modifications were introduced.

---

## 8. Limitations & Unresolved Risks

1. **Hosted Supabase Deployment**: The migration file `20261119_procurement_grn_unit_aware.sql` must be reviewed and deployed to production alongside `20261119_unit_aware_foundation.sql` when production rollout is scheduled.
2. **Client RPC Availability**: When running in offline mode without network connectivity, the application enqueues mutations into `mutationQueue` for local optimistic replay upon reconnection. Server-side idempotency keys guarantee safe replay without duplication.

---

## Conclusion & Next Steps

Phase 2 objectives are complete and verified. We request approval to proceed to:
- **Phase 3: Point-of-Sale (POS) & Smart Billing Unit-Aware Dispensation Flow**
  - Sale quantity conversion to base units.
  - Multi-unit price calculation and fractional price rounding rules.
  - POS stock decrementing from authoritative `current_stock_base`.
  - Overselling prevention at point of checkout.
