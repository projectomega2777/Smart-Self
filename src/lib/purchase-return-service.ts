import { getSupabase, isSupabaseConfigured } from './supabase.ts';
import type {
  PurchaseReturn,
  PurchaseReturnInput,
  PurchaseReturnLineItem,
  PurchaseReturnLineItemInput,
  PurchaseReturnStatus,
  StockMovement,
} from './types.ts';
import { StorageService } from './storage.ts';
import { createUuid } from './uuid.ts';
import { mutationQueue } from './mutation-queue.ts';
import { isPermanentAuthorizationError } from './authorization-errors.ts';
import { normalizeQuantity } from './quantity.ts';
import { resolveUnit } from './units.ts';
import {
  calculateLineTotalRupees,
  fromPaise,
  sumMoney,
  toPaise,
} from './currency.ts';

const PERMANENT_RPC_CODES = new Set([
  '42501',
  '23514',
  '02000',
  '23503',
  '23505',
  '40001',
  '40P01',
  'P0001',
  '42883',
  '42P01',
]);

function isPermanentReturnRpcError(err: any): boolean {
  if (!err || typeof err !== 'object') return false;
  if (isPermanentAuthorizationError(err)) return true;
  const code = typeof err.code === 'string' ? err.code : '';
  if (PERMANENT_RPC_CODES.has(code)) return true;
  const status = Number(err.status);
  return Number.isFinite(status) && status >= 400 && status < 500;
}

function sanitizeDbError(error: any, fallback: string): string {
  const code = typeof error?.code === 'string' ? error.code : '';
  const msg = typeof error?.message === 'string' ? error.message : '';
  if (code === '42501' || msg.includes('Security Violation')) {
    return 'You do not have permission to perform this action.';
  }
  if (code === '40001' || code === '40P01') {
    return 'A concurrent update occurred. Please try again.';
  }
  if (code === '02000' || msg.includes('not found')) {
    return 'Referenced supplier, purchase order, or inventory item was not found.';
  }
  if (msg.includes('Insufficient stock')) {
    return msg;
  }
  return fallback;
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

export class PurchaseReturnService {
  private static getStorageKey(storeId: string): string {
    return `smart_self_returns_${storeId}`;
  }

  // ─── Local Storage Helpers ─────────────────────────────────────────────────

  public static getLocalReturns(storeId: string): PurchaseReturn[] {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(this.getStorageKey(storeId));
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  public static saveLocalReturns(
    storeId: string,
    returns: PurchaseReturn[]
  ): void {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(this.getStorageKey(storeId), JSON.stringify(returns));
    } catch (err) {
      console.warn('Failed to cache returns locally:', err);
    }
  }

  public static generateReturnNumber(existingReturns: PurchaseReturn[] = []): string {
    const now = new Date();
    const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const count = existingReturns.filter((r) =>
      r.return_number?.startsWith(`RET-${yearMonth}`)
    ).length;
    const seq = String(count + 1).padStart(4, '0');
    return `RET-${yearMonth}-${seq}`;
  }

  // ─── Remote Query ──────────────────────────────────────────────────────────

  public static async getReturns(storeId: string): Promise<PurchaseReturn[]> {
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { data, error } = await supabase
            .from('purchase_returns')
            .select(`
              *,
              supplier:suppliers(*),
              items:purchase_return_items(*)
            `)
            .eq('store_id', storeId)
            .order('created_at', { ascending: false });

          if (!error && Array.isArray(data)) {
            const returns = data as PurchaseReturn[];
            this.saveLocalReturns(storeId, returns);
            return returns;
          }
        }
      } catch (err) {
        console.warn('Error fetching returns from Supabase, using local cache:', err);
      }
    }

    return this.getLocalReturns(storeId);
  }

  // ─── Create Purchase Return ────────────────────────────────────────────────

  public static async createReturn(
    input: PurchaseReturnInput,
    items: PurchaseReturnLineItemInput[],
    adjustInventoryStock: boolean = true
  ): Promise<PurchaseReturn> {
    const returnId = input.id || createUuid();
    const now = new Date().toISOString();
    const localItems = await StorageService.getItems(input.store_id);

    // 1. Build unit-aware line items with conversion snapshots
    const returnItems: PurchaseReturnLineItem[] = items.map((item) => {
      const invItem = item.inventory_item_id
        ? localItems.find((i) => i.id === item.inventory_item_id)
        : undefined;

      const unit = item.unit || invItem?.unit || 'pcs';
      let unitFactor = item.unit_factor;
      let baseUnit = item.base_unit;
      let stockUnit = item.stock_unit || invItem?.unit || unit;
      let stockUnitFactor = item.stock_unit_factor || invItem?.stock_unit_factor;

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

      const qty = normalizeQuantity(item.quantity);
      const quantityBase = Math.round(qty * unitFactor * 1000) / 1000;

      return {
        id: item.id || createUuid(),
        store_id: input.store_id,
        return_id: returnId,
        inventory_item_id: item.inventory_item_id || undefined,
        product_name: item.product_name.trim(),
        quantity: qty,
        unit_price: fromPaise(toPaise(item.unit_price ?? 0)),
        reason: item.reason || 'damaged',
        unit,
        unit_factor: unitFactor,
        base_unit: baseUnit,
        quantity_base: quantityBase,
        stock_unit: stockUnit,
        stock_unit_factor: stockUnitFactor,
      };
    });

    const totalAmount = sumMoney(
      returnItems.map((item) => calculateLineTotalRupees(item.quantity, item.unit_price, 0))
    );

    const newReturn: PurchaseReturn = {
      id: returnId,
      store_id: input.store_id,
      supplier_id: input.supplier_id,
      po_id: input.po_id || undefined,
      return_number: input.return_number.trim(),
      status: input.status || 'pending',
      total_amount: totalAmount,
      notes: input.notes?.trim() || undefined,
      created_by: input.created_by,
      created_at: now,
      updated_at: now,
      items: returnItems,
    };

    // 2. Prevent Negative Stock: validate all return lines against available inventory
    if (adjustInventoryStock) {
      for (const ri of returnItems) {
        if (ri.inventory_item_id && ri.quantity > 0) {
          const invItem = localItems.find((i) => i.id === ri.inventory_item_id);
          if (invItem) {
            const currentStockBase =
              typeof invItem.current_stock_base === 'number'
                ? invItem.current_stock_base
                : Math.round(invItem.current_stock * (invItem.stock_unit_factor || 1) * 1000) / 1000;
            const reqBase = ri.quantity_base ?? 0;
            if (currentStockBase < reqBase) {
              throw new Error(
                `Insufficient stock for return of item "${ri.product_name}": available ${currentStockBase} base units, requested ${reqBase}`
              );
            }
          }
        }
      }
    }

    // 3. Decrement Inventory Stock and Record Stock Movements
    const stockMovements: StockMovement[] = [];
    if (adjustInventoryStock) {
      for (const item of returnItems) {
        if (item.inventory_item_id && item.quantity > 0) {
          const reqBase = item.quantity_base ?? 0;
          const stockFactor = item.stock_unit_factor ?? 1;
          const stockDelta = Math.round((reqBase / stockFactor) * 1000) / 1000;

          let newBalanceAfter: number | undefined;
          try {
            // Decrement inventory stock base (goods returned to distributor)
            const updatedItem = await StorageService.adjustStockBase(
              item.inventory_item_id,
              -reqBase
            );
            newBalanceAfter = updatedItem?.current_stock_base;
          } catch (stockErr) {
            console.warn('Failed to adjust stock for returned item:', stockErr);
          }

          // Traceable audit record in stock_movements
          const movementRow: StockMovement = {
            id: createUuid(),
            store_id: input.store_id,
            inventory_item_id: item.inventory_item_id,
            movement_type: 'purchase_return',
            quantity: -stockDelta,
            quantity_base: -reqBase,
            unit: item.unit,
            unit_factor: item.unit_factor,
            base_unit: item.base_unit,
            stock_unit: item.stock_unit,
            stock_unit_factor: item.stock_unit_factor,
            balance_after: newBalanceAfter,
            reference_type: 'return',
            reference_id: returnId,
            notes: `Purchase Return ${newReturn.return_number}: ${item.reason || 'returned to supplier'}`,
            created_by: input.created_by || undefined,
            created_at: now,
          };
          stockMovements.push(movementRow);
        }
      }
    }

    // 4. Optimistic Local Save
    const cached = this.getLocalReturns(input.store_id);
    this.saveLocalReturns(input.store_id, [newReturn, ...cached]);

    // 5. Remote Supabase Persistence (Atomic RPC with Fallback)
    const returnItemsPayload = returnItems.map((ri) => {
      const invItem = localItems.find((i) => i.id === ri.inventory_item_id);
      return {
        id: ri.id,
        inventory_item_id: ri.inventory_item_id,
        product_name: ri.product_name,
        quantity: ri.quantity,
        unit_price: ri.unit_price,
        reason: ri.reason,
        unit: ri.unit,
        unit_factor: ri.unit_factor,
        base_unit: ri.base_unit,
        quantity_base: ri.quantity_base,
        stock_unit: ri.stock_unit,
        stock_unit_factor: ri.stock_unit_factor,
        expected_version: invItem?.quantity_version,
      };
    });

    const rpcPayload = {
      p_store_id: input.store_id,
      p_return_id: returnId,
      p_supplier_id: input.supplier_id,
      p_po_id: input.po_id || null,
      p_return_number: newReturn.return_number,
      p_created_by: input.created_by || null,
      p_notes: input.notes?.trim() || null,
      p_items: returnItemsPayload,
      p_idempotency_key: returnId,
    };

    if (isSupabaseConfigured) {
      const supabase = getSupabase();
      if (supabase) {
        let rpcErr: any = null;
        try {
          const res = await supabase.rpc('post_purchase_return_atomic', rpcPayload);
          rpcErr = res.error;
        } catch (transportErr: any) {
          if (isPermanentReturnRpcError(transportErr)) {
            throw new Error(
              sanitizeDbError(transportErr, 'Purchase return rejected by server authorization or validation rules.')
            );
          }
          console.warn('Network/transport error creating purchase return in Supabase, enqueuing atomic RPC:', transportErr);
          mutationQueue.enqueue('RPC', 'post_purchase_return_atomic', rpcPayload, newReturn.id);
          return newReturn;
        }

        if (rpcErr) {
          if (isPermanentReturnRpcError(rpcErr)) {
            throw new Error(
              sanitizeDbError(rpcErr, 'Purchase return rejected by server authorization or validation rules.')
            );
          }
          console.warn('post_purchase_return_atomic RPC transient failure, enqueuing atomic RPC for offline sync:', rpcErr.message);
          mutationQueue.enqueue('RPC', 'post_purchase_return_atomic', rpcPayload, newReturn.id);
        }
      } else {
        mutationQueue.enqueue('RPC', 'post_purchase_return_atomic', rpcPayload, newReturn.id);
      }
    } else {
      mutationQueue.enqueue('RPC', 'post_purchase_return_atomic', rpcPayload, newReturn.id);
    }

    return newReturn;
  }

  // ─── Update Return Status ──────────────────────────────────────────────────

  public static async updateReturnStatus(
    id: string,
    status: PurchaseReturnStatus,
    storeId: string
  ): Promise<PurchaseReturn> {
    const cached = this.getLocalReturns(storeId);
    const index = cached.findIndex((r) => r.id === id);

    if (index === -1) {
      throw new Error('Purchase return not found');
    }

    const updated: PurchaseReturn = {
      ...cached[index],
      status,
      updated_at: new Date().toISOString(),
    };

    cached[index] = updated;
    this.saveLocalReturns(storeId, cached);

    const updateRow = {
      status,
      updated_at: updated.updated_at,
    };

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { error } = await supabase
            .from('purchase_returns')
            .update(updateRow)
            .eq('id', id)
            .eq('store_id', storeId);

          if (error) {
            console.warn('Failed to update return status in Supabase, enqueuing:', error.message);
            mutationQueue.enqueue('UPDATE', 'purchase_returns', updateRow, id);
          }
        }
      } catch (err) {
        console.warn('Network issue updating return status in Supabase, enqueuing:', err);
        mutationQueue.enqueue('UPDATE', 'purchase_returns', updateRow, id);
      }
    } else {
      mutationQueue.enqueue('UPDATE', 'purchase_returns', updateRow, id);
    }

    return updated;
  }

  // ─── Delete Return ─────────────────────────────────────────────────────────

  public static async deleteReturn(id: string, storeId: string): Promise<void> {
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          await supabase
            .from('purchase_return_items')
            .delete()
            .eq('return_id', id)
            .eq('store_id', storeId);

          const { error } = await supabase
            .from('purchase_returns')
            .delete()
            .eq('id', id)
            .eq('store_id', storeId);

          if (error) {
            console.warn('Failed to delete return from Supabase, enqueuing:', error.message);
            mutationQueue.enqueue('DELETE', 'purchase_returns', {}, id);
          }
        }
      } catch (err) {
        console.warn('Failed to delete return from Supabase, enqueuing:', err);
        mutationQueue.enqueue('DELETE', 'purchase_returns', {}, id);
      }
    } else {
      mutationQueue.enqueue('DELETE', 'purchase_returns', {}, id);
    }

    const cached = this.getLocalReturns(storeId).filter((r) => r.id !== id);
    this.saveLocalReturns(storeId, cached);
  }
}
