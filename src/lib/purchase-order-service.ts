/**
 * Purchase Order Service
 *
 * Handles purchase order lifecycle (Draft, Submit, Status tracking, Line items)
 * with Supabase persistence and local offline caching.
 */

import { getSupabase, isSupabaseConfigured } from './supabase.ts';
import type {
  PurchaseOrder,
  PurchaseOrderLineItem,
  PurchaseOrderLineItemInput,
  PurchaseOrderStatus,
} from './types.ts';
import { createUuid } from './uuid.ts';
import { mutationQueue } from './mutation-queue.ts';
import { resolveUnit, toBase, defaultBaseUnitFor } from './units.ts';
import {
  calculateLineTotalRupees,
  fromPaise,
  sumMoney,
  toPaise,
} from './currency.ts';

const STORAGE_KEY = 'kirana_assist_purchase_orders';
const isClient = typeof window !== 'undefined';

function toDbOrderRow(order: PurchaseOrder): Record<string, unknown> {
  return {
    id: order.id,
    store_id: order.store_id,
    supplier_id: order.supplier_id,
    po_number: order.po_number,
    status: order.status,
    subtotal: Number(order.subtotal) || 0,
    tax_amount: Number(order.tax_amount) || 0,
    discount_amount: Number(order.discount_amount) || 0,
    total_amount: Number(order.total_amount) || 0,
    delivery_notes: order.delivery_notes?.trim() || null,
    expected_delivery_date: order.expected_delivery_date?.trim() || null,
    created_by: order.created_by || null,
    created_at: order.created_at,
    updated_at: order.updated_at,
    submitted_at: order.submitted_at || null,
    completed_at: order.completed_at || null,
  };
}

function toDbItemRow(item: PurchaseOrderLineItem): Record<string, unknown> {
  return {
    id: item.id,
    store_id: item.store_id,
    po_id: item.po_id,
    inventory_item_id: item.inventory_item_id || null,
    product_name: item.product_name.trim(),
    sku: item.sku?.trim() || null,
    quantity: Number(item.quantity) || 0,
    unit: item.unit || 'pcs',
    unit_factor: item.unit_factor ?? null,
    base_unit: item.base_unit ?? null,
    quantity_base: item.quantity_base ?? null,
    stock_unit: item.stock_unit ?? null,
    stock_unit_factor: item.stock_unit_factor ?? null,
    unit_price: Number(item.unit_price) || 0,
    discount: Number(item.discount) || 0,
    total: Number(item.total) || 0,
    received_qty: Number(item.received_qty) || 0,
  };
}

// ─── Local Cache Helpers ─────────────────────────────────────────────────────

function getLocalOrders(): PurchaseOrder[] {
  if (!isClient) return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore corrupted cache
  }
  return [];
}

function setLocalOrders(orders: PurchaseOrder[]): void {
  if (!isClient) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(orders));
  } catch (err) {
    console.error('Failed to save purchase orders to local cache:', err);
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

export class PurchaseOrderService {
  /**
   * Generate next PO number in format PO-YYYYMM-XXXX
   */
  static generatePoNumber(existingOrders: PurchaseOrder[] = []): string {
    const now = new Date();
    const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const count = existingOrders.filter((o) =>
      o.po_number?.startsWith(`PO-${yearMonth}`)
    ).length;
    const seq = String(count + 1).padStart(4, '0');
    return `PO-${yearMonth}-${seq}`;
  }

  /**
   * Fetch purchase orders for store, including joined suppliers and line items.
   */
  static async getOrders(storeId: string): Promise<PurchaseOrder[]> {
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { data, error } = await supabase
            .from('purchase_orders')
            .select(`
              *,
              supplier:suppliers(*),
              items:purchase_order_items(*)
            `)
            .eq('store_id', storeId)
            .order('created_at', { ascending: false });

          if (!error && Array.isArray(data)) {
            setLocalOrders(data as PurchaseOrder[]);
            return data as PurchaseOrder[];
          }

          if (error) {
            console.warn(
              'Supabase fetch purchase orders failed, using local cache:',
              error.message
            );
          }
        }
      } catch (err) {
        console.warn('Supabase fetch purchase orders error, using local cache:', err);
      }
    }

    return getLocalOrders().filter((o) => o.store_id === storeId);
  }

  /**
   * Synchronous cache reader for initial page render
   */
  static getLocalOrders(storeId?: string): PurchaseOrder[] {
    const all = getLocalOrders();
    return storeId ? all.filter((o) => o.store_id === storeId) : all;
  }

  /**
   * Create a new purchase order with line items.
   */
  static async addOrder(
    orderInput: Omit<PurchaseOrder, 'id' | 'created_at' | 'updated_at' | 'items'> & {
      id?: string;
    },
    itemsInput: PurchaseOrderLineItemInput[]
  ): Promise<PurchaseOrder> {
    const poId = orderInput.id || createUuid();
    const now = new Date().toISOString();

    const lineItems: PurchaseOrderLineItem[] = itemsInput.map((it) => {
      const qty = Number(it.quantity) || 0;
      const price = fromPaise(toPaise(it.unit_price ?? 0));
      const disc = fromPaise(toPaise(it.discount ?? 0));
      const total = it.total !== undefined
        ? fromPaise(toPaise(it.total))
        : calculateLineTotalRupees(qty, price, disc);
      const unit = it.unit || 'pcs';

      let unitFactor = it.unit_factor;
      let baseUnit = it.base_unit;
      let quantityBase = it.quantity_base;
      let stockUnit = it.stock_unit;
      let stockUnitFactor = it.stock_unit_factor;

      if (!unitFactor || !baseUnit || quantityBase === undefined) {
        try {
          const res = resolveUnit(unit);
          unitFactor = unitFactor ?? res.factorToBase;
          baseUnit = baseUnit ?? res.baseUnit;
          quantityBase = quantityBase ?? toBase(qty, unit, { baseUnit });
          stockUnit = stockUnit ?? unit;
          stockUnitFactor = stockUnitFactor ?? unitFactor;
        } catch {
          unitFactor = unitFactor ?? 1;
          baseUnit = baseUnit ?? 'pcs';
          quantityBase = quantityBase ?? qty;
          stockUnit = stockUnit ?? unit;
          stockUnitFactor = stockUnitFactor ?? 1;
        }
      }

      return {
        id: it.id || createUuid(),
        store_id: orderInput.store_id,
        po_id: poId,
        inventory_item_id: it.inventory_item_id,
        product_name: it.product_name.trim(),
        sku: it.sku?.trim(),
        quantity: qty,
        unit,
        unit_factor: unitFactor,
        base_unit: baseUnit,
        quantity_base: quantityBase,
        stock_unit: stockUnit,
        stock_unit_factor: stockUnitFactor,
        unit_price: price,
        discount: disc,
        total,
        received_qty: it.received_qty || 0,
      };
    });

    const subtotal = sumMoney(lineItems.map((it) => it.total));
    const tax = fromPaise(toPaise(orderInput.tax_amount ?? 0));
    const discount = fromPaise(toPaise(orderInput.discount_amount ?? 0));
    const grandTotal = Math.max(0, fromPaise(toPaise(subtotal) + toPaise(tax) - toPaise(discount)));

    const newOrder: PurchaseOrder = {
      ...orderInput,
      id: poId,
      subtotal,
      tax_amount: tax,
      discount_amount: discount,
      total_amount: grandTotal,
      created_at: now,
      updated_at: now,
      submitted_at: orderInput.status === 'submitted' ? now : undefined,
      items: lineItems,
    };

    // Update local cache
    const current = getLocalOrders();
    setLocalOrders([newOrder, ...current]);

    // Persist to Supabase
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          // 1. Insert order
          const { error: poError } = await supabase
            .from('purchase_orders')
            .insert([toDbOrderRow(newOrder)]);

          if (poError) {
            console.warn('Supabase PO insert failed, enqueuing:', poError.message);
            mutationQueue.enqueue('INSERT', 'purchase_orders', toDbOrderRow(newOrder), newOrder.id);
          }

          // 2. Insert items
          if (lineItems.length > 0) {
            const itemRows = lineItems.map(toDbItemRow);
            const { error: itemsError } = await supabase
              .from('purchase_order_items')
              .insert(itemRows);

            if (itemsError) {
              console.warn('Supabase PO items insert failed, enqueuing:', itemsError.message);
              for (const row of itemRows) {
                mutationQueue.enqueue('INSERT', 'purchase_order_items', row, row.id as string);
              }
            }
          }
        }
      } catch (err) {
        console.warn('Supabase PO save error, enqueuing mutations:', err);
        mutationQueue.enqueue('INSERT', 'purchase_orders', toDbOrderRow(newOrder), newOrder.id);
        for (const it of lineItems) {
          mutationQueue.enqueue('INSERT', 'purchase_order_items', toDbItemRow(it), it.id);
        }
      }
    }

    return newOrder;
  }

  /**
   * Update an existing purchase order (header and line items).
   */
  static async updateOrder(
    order: PurchaseOrder,
    updatedItems?: PurchaseOrderLineItemInput[]
  ): Promise<PurchaseOrder> {
    const now = new Date().toISOString();

    let items = order.items || [];
    if (updatedItems) {
      items = updatedItems.map((it) => {
        const qty = Number(it.quantity) || 0;
        const price = fromPaise(toPaise(it.unit_price ?? 0));
        const disc = fromPaise(toPaise(it.discount ?? 0));
        const total = it.total !== undefined
          ? fromPaise(toPaise(it.total))
          : calculateLineTotalRupees(qty, price, disc);
        const unit = it.unit || 'pcs';

        let unitFactor = it.unit_factor;
        let baseUnit = it.base_unit;
        let quantityBase = it.quantity_base;
        let stockUnit = it.stock_unit;
        let stockUnitFactor = it.stock_unit_factor;

        if (!unitFactor || !baseUnit || quantityBase === undefined) {
          try {
            const res = resolveUnit(unit);
            unitFactor = unitFactor ?? res.factorToBase;
            baseUnit = baseUnit ?? res.baseUnit;
            quantityBase = quantityBase ?? toBase(qty, unit, { baseUnit });
            stockUnit = stockUnit ?? unit;
            stockUnitFactor = stockUnitFactor ?? unitFactor;
          } catch {
            unitFactor = unitFactor ?? 1;
            baseUnit = baseUnit ?? 'pcs';
            quantityBase = quantityBase ?? qty;
            stockUnit = stockUnit ?? unit;
            stockUnitFactor = stockUnitFactor ?? 1;
          }
        }

        return {
          id: it.id || createUuid(),
          store_id: order.store_id,
          po_id: order.id,
          inventory_item_id: it.inventory_item_id,
          product_name: it.product_name.trim(),
          sku: it.sku?.trim(),
          quantity: qty,
          unit,
          unit_factor: unitFactor,
          base_unit: baseUnit,
          quantity_base: quantityBase,
          stock_unit: stockUnit,
          stock_unit_factor: stockUnitFactor,
          unit_price: price,
          discount: disc,
          total,
          received_qty: it.received_qty || 0,
        };
      });
    }

    const subtotal = sumMoney(items.map((it) => it.total));
    const tax = fromPaise(toPaise(order.tax_amount ?? 0));
    const discount = fromPaise(toPaise(order.discount_amount ?? 0));
    const totalAmount = Math.max(0, fromPaise(toPaise(subtotal) + toPaise(tax) - toPaise(discount)));

    const savedOrder: PurchaseOrder = {
      ...order,
      subtotal,
      tax_amount: tax,
      discount_amount: discount,
      total_amount: totalAmount,
      updated_at: now,
      items,
    };

    // Update local cache
    const current = getLocalOrders();
    const idx = current.findIndex((o) => o.id === savedOrder.id);
    if (idx !== -1) {
      current[idx] = savedOrder;
    } else {
      current.push(savedOrder);
    }
    setLocalOrders([...current]);

    // Persist to Supabase
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const dbRow = toDbOrderRow(savedOrder);
          delete dbRow.id;
          delete dbRow.created_at;

          const { error: poError } = await supabase
            .from('purchase_orders')
            .update(dbRow)
            .eq('id', savedOrder.id);

          if (poError) {
            console.warn('Supabase PO update failed, enqueuing:', poError.message);
            mutationQueue.enqueue('UPDATE', 'purchase_orders', dbRow, savedOrder.id);
          }

          // If line items updated, delete existing and re-insert
          if (updatedItems) {
            await supabase
              .from('purchase_order_items')
              .delete()
              .eq('po_id', savedOrder.id);

            const itemRows = items.map(toDbItemRow);
            await supabase
              .from('purchase_order_items')
              .insert(itemRows);
          }
        }
      } catch (err) {
        console.warn('Supabase PO update error, enqueuing mutation:', err);
        const dbRow = toDbOrderRow(savedOrder);
        delete dbRow.id;
        delete dbRow.created_at;
        mutationQueue.enqueue('UPDATE', 'purchase_orders', dbRow, savedOrder.id);
      }
    }

    return savedOrder;
  }

  /**
   * Transition order status (e.g. draft -> submitted, or cancelled)
   */
  static async updateStatus(
    orderId: string,
    status: PurchaseOrderStatus
  ): Promise<PurchaseOrder | null> {
    const current = getLocalOrders();
    const target = current.find((o) => o.id === orderId);
    if (!target) return null;

    const now = new Date().toISOString();
    const updated: PurchaseOrder = {
      ...target,
      status,
      updated_at: now,
      submitted_at:
        status === 'submitted' && !target.submitted_at ? now : target.submitted_at,
      completed_at:
        status === 'completed' && !target.completed_at ? now : target.completed_at,
    };

    return this.updateOrder(updated);
  }

  /**
   * Delete order (permitted only if draft or cancelled, enforced by RLS)
   */
  static async deleteOrder(orderId: string, storeId?: string): Promise<boolean> {
    const current = getLocalOrders();
    const target = current.find((o) => o.id === orderId);
    const resolvedStoreId = storeId || target?.store_id;
    const filtered = current.filter((o) => o.id !== orderId);
    setLocalOrders(filtered);

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          let query = supabase.from('purchase_orders').delete().eq('id', orderId);
          if (resolvedStoreId) {
            query = query.eq('store_id', resolvedStoreId);
          }
          const { error } = await query;

          if (error) {
            console.warn('Supabase PO delete failed, enqueuing:', error.message);
            mutationQueue.enqueue('DELETE', 'purchase_orders', {}, orderId);
          }
        }
      } catch (err) {
        console.warn('Supabase PO delete error, enqueuing:', err);
        mutationQueue.enqueue('DELETE', 'purchase_orders', {}, orderId);
      }
    }

    return true;
  }
}
