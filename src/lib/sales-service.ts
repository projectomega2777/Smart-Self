/**
 * Sales Service (Phase 3: POS & Smart Billing Unit-Aware Dispensation)
 *
 * Handles recording POS sales, converting sold quantities into canonical base units,
 * preventing overselling, maintaining immutable transaction snapshots, and executing
 * database-side atomic sale posting with offline queue resilience.
 */

import { getSupabase, isSupabaseConfigured } from './supabase.ts';
import type {
  InventoryItem,
  SaleLineItem,
  SaleTransaction,
  SaleTransactionInput,
  StockMovement,
} from './types.ts';
import { StorageService } from './storage.ts';
import { createUuid } from './uuid.ts';
import { mutationQueue } from './mutation-queue.ts';
import { normalizeQuantity } from './quantity.ts';
import {
  assertConvertible,
  convert,
  fromBase,
  isPackageUnit,
  resolveItemUnits,
  resolveUnit,
  toBase,
  type BaseUnit,
} from './units.ts';
import { InsufficientStockError } from './stock-plan.ts';
import {
  calculateLineTotalRupees,
  fromPaise,
  sumMoney,
  toPaise,
} from './currency.ts';
import {
  PricingEngine,
  type PricingEvaluationOptions,
  type PricingLineResult,
} from './pricing-engine.ts';

const SALES_STORAGE_KEY = 'kirana_assist_sales';
const DEVICE_ID_STORAGE_KEY = 'kirana_assist_device_id';
const OFFLINE_TICKET_STORAGE_KEY = 'kirana_assist_offline_ticket';
const isClient = typeof window !== 'undefined';

function sanitizeDbError(error: any, fallback: string): string {
  const code = typeof error?.code === 'string' ? error.code : '';
  const msg = typeof error?.message === 'string' ? error.message : '';
  if (code === '42501' || msg.includes('Security Violation')) {
    return 'You do not have permission to perform this action.';
  }
  if (code === '40001' || code === '40P01') {
    return 'A concurrent update occurred. Please try again.';
  }
  if (msg.includes('Insufficient stock')) {
    return msg;
  }
  if (msg.includes('Offline Ticket Violation')) {
    return 'Offline authorization ticket is invalid, expired, or already used.';
  }
  if (msg.includes('Pricing Violation') || msg.includes('Math Violation')) {
    return msg;
  }
  return fallback;
}

function toDbSaleRow(sale: SaleTransaction): Record<string, unknown> {
  return {
    id: sale.id,
    store_id: sale.store_id,
    sale_number: sale.sale_number,
    total_amount: sale.total_amount,
    payment_method: sale.payment_method,
    idempotency_key: sale.idempotency_key || null,
    created_by: sale.created_by || null,
    created_at: sale.timestamp,
    status: sale.status || 'completed',
    cancelled_at: sale.cancelled_at || null,
    cancelled_by: sale.cancelled_by || null,
    cancel_reason: sale.cancel_reason || null,
  };
}

function toDbSaleItemRow(
  item: SaleLineItem,
  saleId: string,
  storeId: string
): Record<string, unknown> {
  return {
    id: item.id || createUuid(),
    store_id: storeId,
    sale_id: saleId,
    inventory_item_id: item.item_id || null,
    product_name: item.name,
    quantity: item.quantity,
    unit_price: item.unit_price,
    discount: item.discount ?? 0,
    total: item.total,
    unit: item.unit || 'pcs',
    unit_factor: item.unit_factor ?? 1,
    base_unit: item.base_unit ?? 'pcs',
    quantity_base: item.quantity_base ?? item.quantity,
    stock_unit: item.stock_unit || 'pcs',
    stock_unit_factor: item.stock_unit_factor ?? 1,
    sale_unit: item.sale_unit || null,
    sale_unit_factor: item.sale_unit_factor ?? null,
    applied_price_type: item.applied_price_type || 'base',
    price_tier_id: item.price_tier_id || null,
    original_price: item.original_price ?? item.unit_price,
    override_reason: item.override_reason || null,
    override_by: item.override_by || null,
    margin_percent: item.margin_percent ?? null,
    tier_name: item.tier_name || null,
    tier_snapshot: item.tier_snapshot || null,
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

export class SalesService {
  /**
   * Generate next sequential/timestamped sale number: SALE-YYYYMMDD-XXXX
   */
  static generateSaleNumber(existingSales: SaleTransaction[] = []): string {
    const now = new Date();
    const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const count = existingSales.filter((s) =>
      s.sale_number?.startsWith(`SALE-${ym}`)
    ).length;
    const seq = String(count + 1).padStart(4, '0');
    return `SALE-${ym}-${seq}`;
  }

  /**
   * Local storage readers and writers
   */
  static getLocalSales(storeId?: string): SaleTransaction[] {
    if (!isClient) return [];
    try {
      const stored = localStorage.getItem(SALES_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          return storeId ? parsed.filter((s) => s.store_id === storeId) : parsed;
        }
      }
    } catch (e) {
      console.warn('Error reading sales from localStorage:', e);
    }
    return [];
  }

  static saveLocalSales(sales: SaleTransaction[]): void {
    if (!isClient) return;
    try {
      localStorage.setItem(SALES_STORAGE_KEY, JSON.stringify(sales));
    } catch (e) {
      console.warn('Error saving sales to localStorage:', e);
    }
  }

  /**
   * Get all sales for a store, with remote sync if available
   */
  static async getSales(storeId: string): Promise<SaleTransaction[]> {
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { data, error } = await supabase
            .from('sales')
            .select(`
              *,
              items:sale_items(*)
            `)
            .eq('store_id', storeId)
            .order('created_at', { ascending: false });

          if (!error && Array.isArray(data)) {
            const mapped: SaleTransaction[] = data.map((d: any) => ({
              id: d.id,
              store_id: d.store_id,
              sale_number: d.sale_number,
              timestamp: d.created_at,
              created_at: new Date(d.created_at).getTime(),
              items: (d.items || []).map((it: any) => ({
                id: it.id,
                item_id: it.inventory_item_id,
                name: it.product_name,
                quantity: Number(it.quantity),
                unit_price: Number(it.unit_price),
                discount: Number(it.discount || 0),
                total: Number(it.total),
                unit: it.unit,
                unit_factor: Number(it.unit_factor),
                base_unit: it.base_unit as BaseUnit,
                quantity_base: Number(it.quantity_base),
                stock_unit: it.stock_unit,
                stock_unit_factor: Number(it.stock_unit_factor),
                sale_unit: it.sale_unit,
                sale_unit_factor: Number(it.sale_unit_factor),
                applied_price_type: it.applied_price_type || 'base',
                price_tier_id: it.price_tier_id || null,
                original_price: Number(it.original_price ?? it.unit_price),
                override_reason: it.override_reason || null,
                override_by: it.override_by || null,
                margin_percent: it.margin_percent !== null && it.margin_percent !== undefined ? Number(it.margin_percent) : null,
              })),
              total_amount: Number(d.total_amount),
              payment_method: d.payment_method,
              idempotency_key: d.idempotency_key,
              created_by: d.created_by,
            }));

            this.saveLocalSales(mapped);
            return mapped;
          }
        }
      } catch (err) {
        console.warn('Supabase fetch sales error, using cache:', err);
      }
    }

    return this.getLocalSales(storeId);
  }

  /**
   * Calculate line total, conversion to base units, pricing tiers, and stock delta
   * using exact scaled integer arithmetic to prevent floating-point drift.
   */
  static calculateLineTotal(
    quantity: number,
    unit: string,
    item: InventoryItem,
    discountOrOptions: number | PricingEvaluationOptions = 0
  ): PricingLineResult {
    const options: PricingEvaluationOptions =
      typeof discountOrOptions === 'number'
        ? { discount: discountOrOptions }
        : discountOrOptions;

    return PricingEngine.evaluateLinePrice(quantity, unit, item, options);
  }

  /**
   * Record POS Sale:
   * 1. Validates sufficient stock for all line items before executing.
   * 2. Builds immutable unit and conversion snapshots for every line item.
   * 3. Atomically commits sale header, sale items, inventory stock deduction,
   *    and stock ledger movements via `post_sale_atomic` RPC.
   * 4. Enqueues for offline replay if network is interrupted.
   */
  static async recordSale(input: SaleTransactionInput): Promise<SaleTransaction> {
    if (!input.items || input.items.length === 0) {
      throw new Error('Sale must contain at least one line item');
    }
    if (!input.store_id) {
      throw new Error('Sale requires a valid store_id');
    }

    const saleId = input.id || createUuid();
    const idempotencyKey = input.idempotency_key || createUuid();
    const existingSales = this.getLocalSales(input.store_id);
    const saleNumber = input.sale_number || this.generateSaleNumber(existingSales);
    const nowIso = input.timestamp || new Date().toISOString();
    const nowMs = input.created_at || Date.now();

    const localItems = await StorageService.getItems(input.store_id);
    const tiers = StorageService.getPriceTiers(input.store_id);
    const policy = StorageService.getPricingPolicy(input.store_id);

    // 1. Resolve every line item and validate stock availability upfront
    const resolvedItems: SaleLineItem[] = [];

    for (const item of input.items) {
      const invItem = item.item_id
        ? localItems.find((i) => i.id === item.item_id)
        : undefined;

      let unit = item.unit || invItem?.sale_unit || invItem?.unit || 'pcs';
      let unitFactor = item.unit_factor;
      let baseUnit = item.base_unit;
      let quantityBase = item.quantity_base;
      let stockUnit = item.stock_unit || invItem?.unit || unit;
      let stockUnitFactor = item.stock_unit_factor;
      let saleUnit = item.sale_unit || invItem?.sale_unit || unit;
      let saleUnitFactor = item.sale_unit_factor;
      let unitPrice = item.unit_price;
      let total = item.total;
      let stockDelta = 0;
      let appliedPriceType = item.applied_price_type || 'base';
      let priceTierId = item.price_tier_id || null;
      let originalPrice = item.original_price ?? unitPrice;
      let overrideReason = item.override_reason || null;
      let overrideBy = item.override_by || null;
      let marginPercent = item.margin_percent ?? null;
      let lineDiscount = fromPaise(toPaise(item.discount ?? 0));

      if (invItem) {
        const lineCalc = this.calculateLineTotal(
          item.quantity,
          unit,
          invItem,
          {
            discount: lineDiscount,
            tiers,
            policy,
            manualOverride: item.applied_price_type === 'manual_override'
              ? {
                  unitPrice: item.unit_price,
                  discount: item.discount,
                  reason: item.override_reason ?? undefined,
                  userId: item.override_by ?? undefined,
                }
              : undefined,
            userRole: input.user_role || 'cashier',
          }
        );

        unitFactor = lineCalc.unitFactor;
        baseUnit = lineCalc.baseUnit;
        quantityBase = lineCalc.quantityBase;
        stockUnit = lineCalc.stockUnit;
        stockUnitFactor = lineCalc.stockUnitFactor;
        saleUnit = lineCalc.saleUnit;
        saleUnitFactor = lineCalc.saleUnitFactor;
        unitPrice = lineCalc.unitPrice;
        lineDiscount = lineCalc.discount;
        total = lineCalc.total;
        stockDelta = lineCalc.stockDelta;
        appliedPriceType = item.applied_price_type || lineCalc.appliedPriceType;
        priceTierId = item.price_tier_id || lineCalc.priceTierId;
        originalPrice = item.original_price ?? lineCalc.originalPrice;
        overrideReason = item.override_reason || lineCalc.overrideReason || null;
        overrideBy = item.override_by || lineCalc.overrideBy || null;
        marginPercent = item.margin_percent ?? lineCalc.marginPercent;

        // Prevent overselling: check available stock
        const currentStockBase =
          typeof invItem.current_stock_base === 'number'
            ? invItem.current_stock_base
            : Math.round(invItem.current_stock * (invItem.stock_unit_factor || 1) * 1000) / 1000;

        if (currentStockBase < quantityBase) {
          throw new InsufficientStockError(
            invItem.id,
            currentStockBase,
            quantityBase,
            stockUnit
          );
        }
      } else {
        // Custom or unlinked item
        if (isPackageUnit(unit)) {
          throw new Error(
            `Dimension Violation: Package unit "${unit}" requires a catalog-backed inventory item and cannot be used for unlinked custom items`
          );
        }

        if (item.applied_price_type === 'manual_override') {
          const trimmedReason = item.override_reason?.trim();
          if (!trimmedReason || trimmedReason.length < 5) {
            throw new Error('Manual price override requires a valid reason (minimum 5 characters)');
          }
          const userRole = input.user_role || 'cashier';
          const isPrivileged = userRole === 'owner' || userRole === 'manager';
          if (!isPrivileged && policy && policy.allow_cashier_override === false) {
            throw new Error('Cashiers are not permitted to manually override prices without manager authorization');
          }
        }

        unitPrice = fromPaise(toPaise(item.unit_price ?? 0));
        total = item.total !== undefined
          ? fromPaise(toPaise(item.total))
          : calculateLineTotalRupees(item.quantity, unitPrice, lineDiscount);
        originalPrice = item.original_price !== undefined ? fromPaise(toPaise(item.original_price)) : unitPrice;

        if (!quantityBase) {
          quantityBase = item.quantity;
        }
        if (!unitFactor) unitFactor = 1;
        if (!baseUnit) baseUnit = 'pcs';
        if (!stockUnitFactor) stockUnitFactor = 1;
      }

      resolvedItems.push({
        id: item.id || createUuid(),
        item_id: item.item_id,
        name: item.name.trim(),
        quantity: item.quantity,
        unit_price: unitPrice,
        discount: lineDiscount,
        total,
        unit,
        unit_factor: unitFactor,
        base_unit: baseUnit,
        quantity_base: quantityBase,
        stock_unit: stockUnit,
        stock_unit_factor: stockUnitFactor,
        sale_unit: saleUnit,
        sale_unit_factor: saleUnitFactor,
        expected_version: invItem?.quantity_version,
        applied_price_type: appliedPriceType,
        price_tier_id: priceTierId,
        original_price: originalPrice,
        override_reason: overrideReason,
        override_by: overrideBy,
        margin_percent: marginPercent,
      });
    }

    const totalAmount = sumMoney(resolvedItems.map((li) => li.total));

    const newSale: SaleTransaction = {
      id: saleId,
      store_id: input.store_id,
      sale_number: saleNumber,
      timestamp: nowIso,
      created_at: nowMs,
      items: resolvedItems,
      total_amount: totalAmount,
      payment_method: input.payment_method,
      idempotency_key: idempotencyKey,
      created_by: input.created_by,
    };

    // 2. Optimistic local stock adjustment
    const stockMovements: StockMovement[] = [];
    const stockRollbacks: { itemId: string; baseDelta: number }[] = [];

    for (const line of resolvedItems) {
      if (line.item_id && (line.quantity_base ?? 0) > 0) {
        const qBase = line.quantity_base!;
        const sFactor = line.stock_unit_factor ?? 1;
        const sDelta = Math.round((qBase / sFactor) * 1000) / 1000;

        let newBalanceAfter: number | undefined;
        try {
          const updated = await StorageService.adjustStockBase(line.item_id, -qBase);
          newBalanceAfter = updated?.current_stock_base;
          stockRollbacks.push({ itemId: line.item_id, baseDelta: qBase });
        } catch (stockErr) {
          console.warn('Local stock adjustment failed:', stockErr);
        }

        const movement: StockMovement = {
          id: createUuid(),
          store_id: input.store_id,
          inventory_item_id: line.item_id,
          movement_type: 'sale',
          quantity: -sDelta,
          quantity_base: -qBase,
          unit: line.unit,
          unit_factor: line.unit_factor,
          base_unit: line.base_unit,
          stock_unit: line.stock_unit,
          stock_unit_factor: line.stock_unit_factor,
          balance_after: newBalanceAfter,
          reference_type: 'sale',
          reference_id: saleId,
          notes: `POS Sale ${saleNumber}`,
          created_by: input.created_by,
          created_at: nowIso,
        };
        stockMovements.push(movement);
      }
    }

    // 3. Optimistic Local Cache Update
    const currentSales = this.getLocalSales(input.store_id);
    this.saveLocalSales([newSale, ...currentSales]);

    // Add activity record
    StorageService.addActivity({
      type: 'sale',
      title: 'New Sale',
      subtitle: `${resolvedItems.length} ${resolvedItems.length === 1 ? 'item' : 'items'} (${input.payment_method.toUpperCase()})`,
      amount: newSale.total_amount,
      timestamp: 'Just now',
      created_at: nowMs,
    });

    // 4. Atomic Server-Side RPC or queued fallback
    const saleItemsPayload = resolvedItems.map((li) => ({
      id: li.id,
      inventory_item_id: li.item_id || null,
      product_name: li.name,
      quantity: li.quantity,
      unit_price: li.unit_price,
      discount: li.discount ?? 0,
      total: li.total,
      unit: li.unit,
      unit_factor: li.unit_factor,
      base_unit: li.base_unit,
      quantity_base: li.quantity_base,
      stock_unit: li.stock_unit,
      stock_unit_factor: li.stock_unit_factor,
      sale_unit: li.sale_unit,
      sale_unit_factor: li.sale_unit_factor,
      expected_version: li.expected_version,
      applied_price_type: li.applied_price_type || 'base',
      price_tier_id: li.price_tier_id || null,
      original_price: li.original_price ?? li.unit_price,
      override_reason: li.override_reason || null,
      override_by: li.override_by || null,
      margin_percent: li.margin_percent ?? null,
    }));

    const effectiveTicket =
      input.offline_ticket ?? this.getCachedOfflineTicket(input.store_id);

    const rpcPayload = {
      p_store_id: input.store_id,
      p_sale_id: saleId,
      p_sale_number: saleNumber,
      p_payment_method: input.payment_method,
      p_items: saleItemsPayload,
      p_idempotency_key: idempotencyKey,
      p_created_by: input.created_by || null,
      p_created_at: nowIso,
      p_offline_ticket: effectiveTicket || null,
    };

    const supabase = getSupabase();
    if (supabase) {
      try {
        let attempts = 0;
        const maxAttempts = 3;
        let rpcErr: any = null;

        while (attempts < maxAttempts) {
          attempts++;
          const { data, error } = await supabase.rpc('post_sale_atomic', rpcPayload);

            rpcErr = error;
            if (!rpcErr) {
              const resObj = typeof data === 'string' ? JSON.parse(data) : data;
              if (resObj && (resObj.status === 'success' || resObj.status === 'already_processed')) {
                return newSale;
              }
              break;
            }

            // Retry on transient serialization conflict (40001) or deadlock detected (40P01)
            if ((rpcErr.code === '40001' || rpcErr.code === '40P01') && attempts < maxAttempts) {
              const backoffMs = 50 * Math.pow(2, attempts - 1) + Math.random() * 25;
              console.warn(`Transient concurrency error (${rpcErr.code}), retrying attempt ${attempts + 1}/${maxAttempts} in ${backoffMs.toFixed(0)}ms`);
              await new Promise((resolve) => setTimeout(resolve, backoffMs));
              continue;
            }

            break;
          }

          if (rpcErr) {
            // Check for permanent business rule rejections (concurrency conflict, invariant failure, unauthorized access, or missing record)
            if (
              rpcErr.code === '40001' ||
              rpcErr.code === '40P01' ||
              rpcErr.code === '23514' ||
              rpcErr.code === '42501' ||
              rpcErr.code === '02000' ||
              rpcErr.code === '23503' ||
              rpcErr.code === '23505'
            ) {
              // Roll back local optimistic state immediately on permanent failure
              for (const rb of stockRollbacks) {
                await StorageService.adjustStockBase(rb.itemId, rb.baseDelta);
              }
              this.saveLocalSales(currentSales);
              throw new Error(
                `Sale aborted by database: ${sanitizeDbError(rpcErr, 'Unable to record sale.')}`
              );
            }

            // Ambiguous network outcome or server transient failure: queue single durable atomic RPC command
            console.warn('post_sale_atomic RPC interrupted, enqueuing single atomic sale command for offline sync:', rpcErr.message);
            mutationQueue.enqueue('RPC', 'post_sale_atomic', rpcPayload, saleId);
          }
        } catch (err: any) {
        if (err.message?.includes('Sale aborted by database')) {
          throw err;
        }
        console.warn('Network issue during sale submission, enqueuing single atomic sale command for offline sync:', err);
        mutationQueue.enqueue('RPC', 'post_sale_atomic', rpcPayload, saleId);
      }
    } else {
      // Offline mode without remote Supabase: queue single durable atomic RPC command
      mutationQueue.enqueue('RPC', 'post_sale_atomic', rpcPayload, saleId);
    }

    return newSale;
  }

  /**
   * Stable per-device identifier for offline authorization ticket binding
   */
  static getOrCreateDeviceId(): string {
    if (!isClient) return 'server-device';
    try {
      const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (existing && existing.trim().length > 0) return existing;
      const generated = `dev_${createUuid()}`;
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
      return generated;
    } catch {
      return `dev_${createUuid()}`;
    }
  }

  /**
   * Retrieve a locally cached, non-expired offline authorization ticket for the store & device
   */
  static getCachedOfflineTicket(storeId: string): Record<string, any> | null {
    if (!isClient) return null;
    try {
      const raw = localStorage.getItem(OFFLINE_TICKET_STORAGE_KEY);
      if (!raw) return null;
      const ticket = JSON.parse(raw);
      if (
        !ticket ||
        ticket.store_id !== storeId ||
        ticket.device_id !== this.getOrCreateDeviceId() ||
        !ticket.ticket_nonce ||
        !ticket.signature
      ) {
        return null;
      }
      if (ticket.valid_until && new Date(ticket.valid_until).getTime() <= Date.now()) {
        localStorage.removeItem(OFFLINE_TICKET_STORAGE_KEY);
        return null;
      }
      return ticket;
    } catch {
      return null;
    }
  }

  /**
   * Request trusted server-side issuance of an offline authorization ticket
   */
  static async issueOfflineTicket(
    storeId: string,
    deviceId: string = this.getOrCreateDeviceId(),
    validityHours: number = 24,
    scope: string = 'pos_offline_sale'
  ): Promise<any> {
    const supabase = getSupabase();
    if (!supabase) {
      throw new Error('Supabase client is not available');
    }

    const { data, error } = await supabase.rpc('issue_offline_authorization_ticket', {
      p_store_id: storeId,
      p_device_id: deviceId,
      p_validity_hours: validityHours,
      p_scope: scope,
    });

    if (error) {
      throw new Error(sanitizeDbError(error, 'Failed to issue offline authorization ticket.'));
    }

    const ticket = typeof data === 'string' ? JSON.parse(data) : data;
    if (isClient && ticket && ticket.ticket_nonce && ticket.signature) {
      try {
        localStorage.setItem(OFFLINE_TICKET_STORAGE_KEY, JSON.stringify(ticket));
      } catch {
        // Ignore storage quota failures
      }
    }
    return ticket;
  }

  /**
   * Reconcile local optimistic stock and transaction cache if an offline sale fails permanently
   */
  static async reconcileFailedOfflineSale(storeId: string, saleId: string): Promise<void> {
    const localSales = this.getLocalSales(storeId);
    const targetSale = localSales.find((s) => s.id === saleId);
    if (!targetSale) return;

    const rollbackErrors: Error[] = [];

    for (const item of targetSale.items) {
      if (item.item_id && (item.quantity_base ?? 0) > 0) {
        try {
          await StorageService.adjustStockBase(item.item_id, item.quantity_base!);
        } catch (e: any) {
          console.error('Error rolling back stock for failed sale:', e);
          rollbackErrors.push(e instanceof Error ? e : new Error(String(e)));
        }
      }
    }

    // Never delete local sale evidence if stock restoration or rollback fails
    if (rollbackErrors.length > 0) {
      const updated = localSales.map((s) =>
        s.id === saleId
          ? {
              ...s,
              status: 'failed' as const,
              cancel_reason: `Reconciliation failed: ${rollbackErrors.map((e) => e.message).join('; ')}`,
            }
          : s
      );
      this.saveLocalSales(updated);
      throw new Error(
        `Reconciliation incomplete: failed to restore stock for sale ${saleId}: ${rollbackErrors.map((e) => e.message).join('; ')}`
      );
    }

    // Safely remove the optimistic sale only when stock rollback succeeded completely
    const updated = localSales.filter((s) => s.id !== saleId);
    this.saveLocalSales(updated);
  }

  /**
   * Cancel an existing sale atomically via audited server RPC
   */
  static async cancelSaleAtomic(
    storeId: string,
    saleId: string,
    reason: string,
    idempotencyKey?: string
  ): Promise<{ status: string; sale_id: string; cancelled_at: string; reason?: string }> {
    const trimmedReason = reason?.trim();
    if (!trimmedReason || trimmedReason.length < 5) {
      throw new Error('Cancellation requires a valid reason (minimum 5 characters)');
    }

    const supabase = getSupabase();
    if (!supabase) {
      throw new Error('Supabase client is not available');
    }

    const { data, error } = await supabase.rpc('cancel_sale_atomic', {
      p_store_id: storeId,
      p_sale_id: saleId,
      p_reason: trimmedReason,
      p_idempotency_key: idempotencyKey || null,
    });

    if (error) {
      throw new Error(sanitizeDbError(error, 'Cancellation failed.'));
    }

    const resObj = typeof data === 'string' ? JSON.parse(data) : data;

    // Update local sales storage if present
    const localSales = this.getLocalSales(storeId);
    const updated = localSales.map((s) =>
      s.id === saleId
        ? {
            ...s,
            status: 'cancelled' as const,
            cancelled_at: resObj.cancelled_at || new Date().toISOString(),
            cancel_reason: trimmedReason,
          }
        : s
    );
    this.saveLocalSales(updated);

    return resObj;
  }
}
