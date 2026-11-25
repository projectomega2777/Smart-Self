import { getSupabase, isSupabaseConfigured } from './supabase';
import {
  PurchaseReturn,
  PurchaseReturnInput,
  PurchaseReturnLineItem,
  PurchaseReturnLineItemInput,
  PurchaseReturnStatus,
  StockMovement,
} from './types';
import { StorageService } from './storage';
import { createUuid } from './uuid';
import { mutationQueue } from './mutation-queue';
import { normalizeQuantity } from './quantity';
import { resolveUnit } from './units';
import {
  calculateLineTotalRupees,
  fromPaise,
  sumMoney,
  toPaise,
} from './currency';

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
    return `kirana_returns_${storeId}`;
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
    const returnRow = {
      id: newReturn.id,
      store_id: newReturn.store_id,
      supplier_id: newReturn.supplier_id,
      po_id: newReturn.po_id || null,
      return_number: newReturn.return_number,
      status: newReturn.status,
      total_amount: newReturn.total_amount,
      notes: newReturn.notes || null,
      created_by: newReturn.created_by || null,
    };

    const itemsRows = returnItems.map((item) => ({
      id: item.id,
      store_id: item.store_id,
      return_id: item.return_id,
      inventory_item_id: item.inventory_item_id || null,
      product_name: item.product_name,
      quantity: item.quantity,
      unit_price: item.unit_price,
      reason: item.reason || null,
      unit: item.unit || null,
      unit_factor: item.unit_factor ?? null,
      base_unit: item.base_unit ?? null,
      quantity_base: item.quantity_base ?? null,
      stock_unit: item.stock_unit ?? null,
      stock_unit_factor: item.stock_unit_factor ?? null,
    }));

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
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

          const { error: rpcErr } = await supabase.rpc('post_purchase_return_atomic', {
            p_store_id: input.store_id,
            p_return_id: returnId,
            p_supplier_id: input.supplier_id,
            p_po_id: input.po_id || null,
            p_return_number: newReturn.return_number,
            p_created_by: input.created_by || null,
            p_notes: input.notes?.trim() || null,
            p_items: returnItemsPayload,
          });

          if (rpcErr) {
            console.warn('post_purchase_return_atomic RPC failed or not installed, falling back:', rpcErr.message);
            await supabase.from('purchase_returns').insert(returnRow);
            if (itemsRows.length > 0) {
              await supabase.from('purchase_return_items').insert(itemsRows);
            }
            if (stockMovements.length > 0) {
              await supabase.from('stock_movements').insert(stockMovements.map(toDbMovementRow));
            }
          }
        }
      } catch (err) {
        console.warn('Network issue creating purchase return in Supabase, enqueuing:', err);
        mutationQueue.enqueue('INSERT', 'purchase_returns', returnRow, newReturn.id);
        for (const itmRow of itemsRows) {
          mutationQueue.enqueue('INSERT', 'purchase_return_items', itmRow, itmRow.id);
        }
        for (const sm of stockMovements) {
          mutationQueue.enqueue('INSERT', 'stock_movements', toDbMovementRow(sm), sm.id);
        }
      }
    } else {
      mutationQueue.enqueue('INSERT', 'purchase_returns', returnRow, newReturn.id);
      for (const itmRow of itemsRows) {
        mutationQueue.enqueue('INSERT', 'purchase_return_items', itmRow, itmRow.id);
      }
      for (const sm of stockMovements) {
        mutationQueue.enqueue('INSERT', 'stock_movements', toDbMovementRow(sm), sm.id);
      }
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
