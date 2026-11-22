/**
 * Goods Received Notes (GRN) Service
 *
 * Handles recording received shipments against Purchase Orders, partial deliveries,
 * logging damaged items, automatically updating store inventory stock, and creating
 * traceable stock movement audit records.
 */

import { getSupabase, isSupabaseConfigured } from './supabase';
import {
  GoodsReceivedNote,
  GRNLineItem,
  GRNLineItemInput,
  GRNStatus,
  PurchaseOrder,
  PurchaseOrderLineItem,
  StockMovement,
} from './types';
import { createUuid } from './uuid';
import { mutationQueue } from './mutation-queue';
import { StorageService } from './storage';
import { PurchaseOrderService } from './purchase-order-service';
import { healthyQuantity, normalizeQuantity, clampQuantity } from './quantity';
import { resolveUnit, toBase, fromBase } from './units';

const GRN_STORAGE_KEY = 'kirana_assist_grns';
const MOVEMENTS_STORAGE_KEY = 'kirana_assist_stock_movements';
const isClient = typeof window !== 'undefined';

function toDbGrnRow(grn: GoodsReceivedNote): Record<string, unknown> {
  return {
    id: grn.id,
    store_id: grn.store_id,
    po_id: grn.po_id,
    grn_number: grn.grn_number,
    status: grn.status,
    received_by: grn.received_by || null,
    received_at: grn.received_at,
    notes: grn.notes?.trim() || null,
    created_at: grn.created_at,
  };
}

function toDbGrnItemRow(item: GRNLineItem): Record<string, unknown> {
  return {
    id: item.id,
    store_id: item.store_id,
    grn_id: item.grn_id,
    po_item_id: item.po_item_id,
    inventory_item_id: item.inventory_item_id || null,
    received_qty: normalizeQuantity(item.received_qty),
    damaged_qty: normalizeQuantity(item.damaged_qty),
    notes: item.notes?.trim() || null,
    unit: item.unit || null,
    unit_factor: item.unit_factor ?? null,
    base_unit: item.base_unit ?? null,
    quantity_base: item.quantity_base ?? null,
    stock_unit: item.stock_unit ?? null,
    stock_unit_factor: item.stock_unit_factor ?? null,
  };
}

function toDbMovementRow(m: StockMovement): Record<string, unknown> {
  return {
    id: m.id,
    store_id: m.store_id,
    inventory_item_id: m.inventory_item_id,
    movement_type: m.movement_type,
    quantity: normalizeQuantity(m.quantity),
    quantity_base: m.quantity_base !== undefined ? normalizeQuantity(m.quantity_base) : null,
    unit: m.unit || null,
    unit_factor: m.unit_factor ?? null,
    base_unit: m.base_unit ?? null,
    stock_unit: m.stock_unit ?? null,
    stock_unit_factor: m.stock_unit_factor ?? null,
    balance_after: m.balance_after !== undefined ? normalizeQuantity(m.balance_after) : null,
    reference_type: m.reference_type || null,
    reference_id: m.reference_id || null,
    notes: m.notes?.trim() || null,
    created_by: m.created_by || null,
    created_at: m.created_at,
  };
}

// ─── Local Storage Cache Helpers ─────────────────────────────────────────────

function getLocalGrns(): GoodsReceivedNote[] {
  if (!isClient) return [];
  try {
    const raw = localStorage.getItem(GRN_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

function setLocalGrns(grns: GoodsReceivedNote[]): void {
  if (!isClient) return;
  try {
    localStorage.setItem(GRN_STORAGE_KEY, JSON.stringify(grns));
  } catch (err) {
    console.error('Failed to save GRNs to local cache:', err);
  }
}

function getLocalMovements(): StockMovement[] {
  if (!isClient) return [];
  try {
    const raw = localStorage.getItem(MOVEMENTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

function setLocalMovements(movements: StockMovement[]): void {
  if (!isClient) return;
  try {
    localStorage.setItem(MOVEMENTS_STORAGE_KEY, JSON.stringify(movements));
  } catch (err) {
    console.error('Failed to save stock movements to local cache:', err);
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

export class GrnService {
  /**
   * Generate next GRN Number: GRN-YYYYMM-XXXX
   */
  static generateGrnNumber(existingGrns: GoodsReceivedNote[] = []): string {
    const now = new Date();
    const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const count = existingGrns.filter((g) =>
      g.grn_number?.startsWith(`GRN-${ym}`)
    ).length;
    const seq = String(count + 1).padStart(4, '0');
    return `GRN-${ym}-${seq}`;
  }

  /**
   * Fetch all GRNs for store, optionally filtered by PO id.
   */
  static async getGrns(
    storeId: string,
    poId?: string
  ): Promise<GoodsReceivedNote[]> {
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          let query = supabase
            .from('goods_received_notes')
            .select(`
              *,
              items:grn_items(*)
            `)
            .eq('store_id', storeId)
            .order('received_at', { ascending: false });

          if (poId) {
            query = query.eq('po_id', poId);
          }

          const { data, error } = await query;
          if (!error && Array.isArray(data)) {
            setLocalGrns(data as GoodsReceivedNote[]);
            return data as GoodsReceivedNote[];
          }

          if (error) {
            console.warn('Supabase fetch GRNs failed, using cache:', error.message);
          }
        }
      } catch (err) {
        console.warn('Supabase fetch GRNs error, using cache:', err);
      }
    }

    const local = getLocalGrns().filter((g) => g.store_id === storeId);
    return poId ? local.filter((g) => g.po_id === poId) : local;
  }

  /**
   * Synchronous local cache reader
   */
  static getLocalGrns(storeId?: string, poId?: string): GoodsReceivedNote[] {
    const all = getLocalGrns();
    let res = storeId ? all.filter((g) => g.store_id === storeId) : all;
    if (poId) res = res.filter((g) => g.po_id === poId);
    return res;
  }

  /**
   * Record Goods Received Note (GRN):
   * 1. Creates GRN and GRN items.
   * 2. Updates `received_qty` on Purchase Order line items.
   * 3. Calculates PO fulfillment status (`completed` or `partially_received`).
   * 4. Auto-increments healthy inventory stock via `StorageService.adjustStock()`.
   * 5. Appends traceable records to `stock_movements`.
   */
  static async recordGoodsReceived(
    storeId: string,
    po: PurchaseOrder,
    receivedInputs: GRNLineItemInput[],
    notes?: string,
    receivedBy?: string
  ): Promise<{ grn: GoodsReceivedNote; updatedPo: PurchaseOrder }> {
    const grnId = createUuid();
    const now = new Date().toISOString();
    const existingGrns = this.getLocalGrns(storeId);
    const grnNumber = this.generateGrnNumber(existingGrns);
    const localItems = await StorageService.getItems(storeId);

    // 1. Build unit-aware GRN line items with immutable snapshots
    const grnItems: GRNLineItem[] = receivedInputs.map((it) => {
      const poItem = (po.items || []).find((p) => p.id === it.po_item_id);
      const invItem = it.inventory_item_id
        ? localItems.find((i) => i.id === it.inventory_item_id)
        : undefined;

      const receivedQty = clampQuantity(it.received_qty);
      const damagedQty = clampQuantity(it.damaged_qty);
      if (damagedQty > receivedQty) {
        throw new Error(
          `Damaged quantity (${damagedQty}) cannot exceed received quantity (${receivedQty})`
        );
      }
      const healthyQty = Math.max(0, receivedQty - damagedQty);

      const unit = it.unit || poItem?.unit || invItem?.unit || 'pcs';
      let unitFactor = it.unit_factor ?? poItem?.unit_factor;
      let baseUnit = it.base_unit ?? poItem?.base_unit;
      let stockUnit = it.stock_unit ?? poItem?.stock_unit ?? invItem?.unit ?? unit;
      let stockUnitFactor =
        it.stock_unit_factor ?? poItem?.stock_unit_factor ?? invItem?.stock_unit_factor;

      if (!unitFactor || !baseUnit) {
        try {
          const res = resolveUnit(unit, {
            baseUnit: invItem?.base_unit,
            packSizeBase: invItem?.pack_size_base,
          });
          unitFactor = res.factorToBase;
          baseUnit = res.baseUnit;
        } catch {
          unitFactor = 1;
          baseUnit = 'pcs';
        }
      }

      if (!stockUnitFactor) {
        stockUnitFactor = stockUnit === 'kg' || stockUnit === 'L' ? 1000 : 1;
      }

      const healthyBase = Math.round(healthyQty * unitFactor * 1000) / 1000;

      return {
        id: it.id || createUuid(),
        store_id: storeId,
        grn_id: grnId,
        po_item_id: it.po_item_id,
        inventory_item_id: it.inventory_item_id,
        received_qty: receivedQty,
        damaged_qty: damagedQty,
        notes: it.notes?.trim(),
        unit,
        unit_factor: unitFactor,
        base_unit: baseUnit,
        quantity_base: healthyBase,
        stock_unit: stockUnit,
        stock_unit_factor: stockUnitFactor,
      };
    });

    // 2. Update PO line item received quantities
    const updatedPoItems: PurchaseOrderLineItem[] = (po.items || []).map((poItem) => {
      const matchGrn = grnItems.find((gi) => gi.po_item_id === poItem.id);
      if (matchGrn) {
        const nextReceived = normalizeQuantity(
          Number(poItem.received_qty || 0) + matchGrn.received_qty
        );
        return {
          ...poItem,
          received_qty: nextReceived,
        };
      }
      return poItem;
    });

    // 3. Determine if PO is completed or partially received
    const isFullyReceived = updatedPoItems.every(
      (it) => it.received_qty >= it.quantity
    );
    const hasAnyReceived = updatedPoItems.some((it) => it.received_qty > 0);

    const nextPoStatus = isFullyReceived
      ? 'completed'
      : hasAnyReceived
      ? 'partially_received'
      : po.status;

    const grnStatus: GRNStatus = isFullyReceived ? 'completed' : 'partial';

    const newGrn: GoodsReceivedNote = {
      id: grnId,
      store_id: storeId,
      po_id: po.id,
      grn_number: grnNumber,
      status: grnStatus,
      received_by: receivedBy,
      received_at: now,
      notes: notes?.trim(),
      created_at: now,
      items: grnItems,
    };

    // 4. Update GRN Local Cache
    const currentGrns = getLocalGrns();
    setLocalGrns([newGrn, ...currentGrns]);

    // 5. Update PO via PurchaseOrderService
    const updatedPo = await PurchaseOrderService.updateOrder(
      {
        ...po,
        status: nextPoStatus,
        completed_at: nextPoStatus === 'completed' ? now : po.completed_at,
      },
      updatedPoItems
    );

    // 6. Update Inventory Stock and record Stock Movements
    const stockMovements: StockMovement[] = [];

    for (const gi of grnItems) {
      if (!gi.inventory_item_id) continue;

      const healthyBase = gi.quantity_base ?? 0;
      const stockFactor = gi.stock_unit_factor ?? 1;
      const stockDelta = Math.round((healthyBase / stockFactor) * 1000) / 1000;

      // Increment available healthy stock by base units
      if (healthyBase > 0) {
        let newBalanceAfter: number | undefined;
        try {
          const updatedItem = await StorageService.adjustStockBase(
            gi.inventory_item_id,
            healthyBase
          );
          newBalanceAfter = updatedItem?.current_stock_base;
        } catch (err) {
          console.error(`Failed to adjust stock for item ${gi.inventory_item_id}:`, err);
        }

        const movement: StockMovement = {
          id: createUuid(),
          store_id: storeId,
          inventory_item_id: gi.inventory_item_id,
          movement_type: 'purchase_received',
          quantity: stockDelta,
          quantity_base: healthyBase,
          unit: gi.unit,
          unit_factor: gi.unit_factor,
          base_unit: gi.base_unit,
          stock_unit: gi.stock_unit,
          stock_unit_factor: gi.stock_unit_factor,
          balance_after: newBalanceAfter,
          reference_type: 'grn',
          reference_id: grnId,
          notes: `Received via ${grnNumber} (PO ${po.po_number})`,
          created_by: receivedBy,
          created_at: now,
        };
        stockMovements.push(movement);
      }

      // Log damaged quantity if any (recorded for audit trail with 0 inventory stock increment)
      if (gi.damaged_qty > 0) {
        const damagedBase = Math.round(gi.damaged_qty * (gi.unit_factor ?? 1) * 1000) / 1000;
        const damageMovement: StockMovement = {
          id: createUuid(),
          store_id: storeId,
          inventory_item_id: gi.inventory_item_id,
          movement_type: 'damage',
          quantity: 0,
          quantity_base: 0,
          unit: gi.unit,
          unit_factor: gi.unit_factor,
          base_unit: gi.base_unit,
          stock_unit: gi.stock_unit,
          stock_unit_factor: gi.stock_unit_factor,
          reference_type: 'grn',
          reference_id: grnId,
          notes: `Damaged in shipment (${grnNumber}): ${gi.damaged_qty} ${gi.unit || 'units'} rejected (${damagedBase} base units)`,
          created_by: receivedBy,
          created_at: now,
        };
        stockMovements.push(damageMovement);
      }
    }

    // Persist movements to cache
    const currentMovements = getLocalMovements();
    setLocalMovements([...stockMovements, ...currentMovements]);

    // 7. Atomic Server RPC or queued fallback
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const grnItemsPayload = grnItems.map((gi) => {
            const invItem = localItems.find((i) => i.id === gi.inventory_item_id);
            return {
              id: gi.id,
              po_item_id: gi.po_item_id,
              inventory_item_id: gi.inventory_item_id,
              received_qty: gi.received_qty,
              damaged_qty: gi.damaged_qty,
              unit: gi.unit,
              unit_factor: gi.unit_factor,
              base_unit: gi.base_unit,
              quantity_base: gi.quantity_base,
              stock_unit: gi.stock_unit,
              stock_unit_factor: gi.stock_unit_factor,
              expected_version: invItem?.quantity_version,
              notes: gi.notes,
            };
          });

          const { error: rpcErr } = await supabase.rpc('post_grn_receipt_atomic', {
            p_store_id: storeId,
            p_grn_id: grnId,
            p_po_id: po.id,
            p_grn_number: grnNumber,
            p_received_by: receivedBy || null,
            p_notes: notes?.trim() || null,
            p_items: grnItemsPayload,
          });

          if (rpcErr) {
            console.warn('post_grn_receipt_atomic RPC failed or not installed, falling back:', rpcErr.message);
            // Fallback to table inserts
            await supabase.from('goods_received_notes').insert([toDbGrnRow(newGrn)]);
            if (grnItems.length > 0) {
              await supabase.from('grn_items').insert(grnItems.map(toDbGrnItemRow));
            }
            if (stockMovements.length > 0) {
              await supabase.from('stock_movements').insert(stockMovements.map(toDbMovementRow));
            }
          }
        }
      } catch (err) {
        console.warn('Network issue during GRN submission, enqueuing for offline sync:', err);
        mutationQueue.enqueue('INSERT', 'goods_received_notes', toDbGrnRow(newGrn), newGrn.id);
        for (const gi of grnItems) {
          mutationQueue.enqueue('INSERT', 'grn_items', toDbGrnItemRow(gi), gi.id);
        }
        for (const sm of stockMovements) {
          mutationQueue.enqueue('INSERT', 'stock_movements', toDbMovementRow(sm), sm.id);
        }
      }
    }

    return { grn: newGrn, updatedPo };
  }

  /**
   * Fetch stock movement history for store / item.
   */
  static async getStockMovements(
    storeId: string,
    itemId?: string
  ): Promise<StockMovement[]> {
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          let query = supabase
            .from('stock_movements')
            .select('*')
            .eq('store_id', storeId)
            .order('created_at', { ascending: false });

          if (itemId) {
            query = query.eq('inventory_item_id', itemId);
          }

          const { data, error } = await query;
          if (!error && Array.isArray(data)) {
            setLocalMovements(data as StockMovement[]);
            return data as StockMovement[];
          }
        }
      } catch (err) {
        console.warn('Supabase fetch stock movements error:', err);
      }
    }

    const local = getLocalMovements().filter((m) => m.store_id === storeId);
    return itemId ? local.filter((m) => m.inventory_item_id === itemId) : local;
  }

  /**
   * Record a single manual stock movement (e.g. from Quick Add Stock).
   */
  static async recordManualStockMovement(
    storeId: string,
    itemId: string,
    quantity: number,
    notes?: string,
    createdBy?: string
  ): Promise<StockMovement> {
    const movement: StockMovement = {
      id: createUuid(),
      store_id: storeId,
      inventory_item_id: itemId,
      movement_type: 'purchase_received',
      quantity: clampQuantity(quantity),
      reference_type: 'manual',
      notes: notes || 'Quick Stock In',
      created_by: createdBy,
      created_at: new Date().toISOString(),
    };

    const local = getLocalMovements();
    setLocalMovements([movement, ...local]);

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const row = toDbMovementRow(movement);
          const { error } = await supabase.from('stock_movements').insert([row]);
          if (error) {
            console.warn('Supabase stock movement insert error, enqueuing:', error.message);
            mutationQueue.enqueue('INSERT', 'stock_movements', row, movement.id);
          }
        }
      } catch (err) {
        console.warn('Supabase stock movement sync error, enqueuing:', err);
        mutationQueue.enqueue('INSERT', 'stock_movements', toDbMovementRow(movement), movement.id);
      }
    }

    return movement;
  }
}
