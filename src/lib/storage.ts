import { getSupabase, isSupabaseConfigured } from './supabase.ts';
import type {
  InventoryItem,
  Store,
  User,
  DashboardActivity,
  SaleTransaction,
  ProductPriceTier,
  StorePricingPolicy,
} from './types.ts';
import { INITIAL_ITEMS, INITIAL_STORE, STORE_BRANCHES } from './sample-data.ts';
import { syncEngine } from './sync-engine.ts';
import { mutationQueue } from './mutation-queue.ts';
import { createUuid } from './uuid.ts';
import { findDuplicateItem, InventoryDuplicateError, isInventoryDuplicateError } from './inventory-duplicates.ts';
import { normalizeCategory, normalizeUnit } from './categories.ts';
import { applyStockDelta, clampQuantity } from './quantity.ts';
import { deriveUnitFields } from './units.ts';

const STORAGE_KEYS = {
  CURRENT_STORE_ID: 'smart_self_current_store_id',
  STORES: 'smart_self_stores',
  ITEMS: 'smart_self_items',
  OFFLINE_QUEUE: 'smart_self_offline_queue',
  CACHED_AUTH_USER: 'smart_self_cached_auth_user',
};

const isClient = typeof window !== 'undefined';

/**
 * Shape written to Supabase. `data_source` is a local-only provenance marker
 * and must never be sent to PostgREST (the column does not exist and the
 * request would fail with PGRST204).
 */
function toDatabaseRow(item: InventoryItem): Record<string, unknown> {
  return {
    id: item.id,
    store_id: item.store_id,
    name: item.name,
    category: normalizeCategory(item.category),
    barcode: item.barcode?.trim() || null,
    current_stock: clampQuantity(item.current_stock),
    min_stock_threshold: Math.max(
      0,
      Math.round(Number(item.min_stock_threshold) || 0)
    ),
    unit: normalizeUnit(item.unit),
    cost_price: Math.max(0, Number(item.cost_price) || 0),
    selling_price: Math.max(0, Number(item.selling_price) || 0),
    expiry_date: item.expiry_date?.trim() || null,
    batch_number: item.batch_number?.trim() || null,
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
}

function sanitizeLocalItem(
  item: Omit<InventoryItem, 'id'> & { id?: string }
): InventoryItem {
  const unit = normalizeUnit(item.unit);
  const unitFields = deriveUnitFields({ ...item, unit });

  return {
    ...item,
    id: item.id || createUuid(),
    name: (item.name || '').trim(),
    category: normalizeCategory(item.category),
    unit: unitFields.unit,
    base_unit: unitFields.base_unit,
    stock_unit_factor: unitFields.stock_unit_factor,
    purchase_unit: unitFields.purchase_unit,
    purchase_unit_factor: unitFields.purchase_unit_factor,
    sale_unit: unitFields.sale_unit,
    sale_unit_factor: unitFields.sale_unit_factor,
    pack_size_base: unitFields.pack_size_base ?? undefined,
    quantity_version: item.quantity_version ?? 1,
    current_stock: clampQuantity(item.current_stock),
    current_stock_base:
      typeof item.current_stock_base === 'number' && Number.isFinite(item.current_stock_base)
        ? item.current_stock_base
        : Math.round(clampQuantity(item.current_stock) * unitFields.stock_unit_factor * 1000) / 1000,
    min_stock_threshold: Math.max(
      0,
      Math.round(Number(item.min_stock_threshold) || 0)
    ),
    cost_price: Math.max(0, Number(item.cost_price) || 0),
    selling_price: Math.max(0, Number(item.selling_price) || 0),
    expiry_date: (item.expiry_date || '').trim(),
    barcode: item.barcode?.trim() || undefined,
    batch_number: item.batch_number?.trim() || undefined,
  };
}

export class StorageService {
  /**
   * Get all stores / branches
   */
  static getStores(): Store[] {
    if (!isClient) return STORE_BRANCHES;
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.STORES);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {
      console.error('Error reading stores from localStorage', e);
    }
    this.setStores(STORE_BRANCHES);
    return STORE_BRANCHES;
  }

  static setStores(stores: Store[]): void {
    if (!isClient) return;
    try {
      localStorage.setItem(STORAGE_KEYS.STORES, JSON.stringify(stores));
    } catch (e) {
      console.error('Error saving stores to localStorage', e);
    }
  }

  /**
   * Get active store
   */
  static getLocalStore(): Store {
    const stores = this.getStores();
    if (!isClient) return stores[0] || INITIAL_STORE;
    const currentId = localStorage.getItem(STORAGE_KEYS.CURRENT_STORE_ID);
    const matched = stores.find((s) => s.id === currentId);
    if (matched) return matched;
    return stores[0] || INITIAL_STORE;
  }

  static async getStore(): Promise<Store> {
    return this.getLocalStore();
  }

  static setCurrentStoreId(storeId: string): void {
    if (!isClient) return;
    try {
      localStorage.setItem(STORAGE_KEYS.CURRENT_STORE_ID, storeId);
      syncEngine.broadcast({ type: 'STORE_SWITCHED', storeId });
    } catch (e) {
      console.error('Error setting current store id', e);
    }
  }

  static setLocalStore(store: Store): void {
    const stores = this.getStores();
    const index = stores.findIndex((s) => s.id === store.id);
    if (index !== -1) {
      stores[index] = store;
    } else {
      stores.push(store);
    }
    this.setStores(stores);
    this.setCurrentStoreId(store.id);
  }

  /**
   * Get all inventory items (optionally filtered by active store).
   *
   * Cloud is authoritative when the query succeeds. An empty cloud result is
   * a valid answer: it must not fall back to bundled demo fixtures, otherwise
   * a real shop sees fake products. Offline-created rows are preserved when
   * they have not been written to the cloud yet.
   *
   * Offline-first: if navigator.onLine is false, return local cache immediately.
   * Online: bound the cloud query with a ~4s timeout so a flaky network falls
   * back to local cache instead of hanging.
   */
  static async getItems(storeId?: string): Promise<InventoryItem[]> {
    const isOnline = typeof navigator !== 'undefined' && navigator.onLine === true;

    if (isSupabaseConfigured && isOnline) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          let query = supabase
            .from('inventory_items')
            .select('*')
            .order('expiry_date', { ascending: true });
          if (storeId) {
            query = query.eq('store_id', storeId);
          }

          // ~4s timeout for cloud query
          const cloudPromise = query;
          const timeoutPromise = new Promise<{ data: null; error: { message: string } }>((_, reject) => {
            setTimeout(() => reject(new Error('Cloud query timeout')), 4000);
          });

          let result;
          try {
            result = await Promise.race([cloudPromise, timeoutPromise]);
          } catch {
            // Timeout or network error - fall through to local cache
            console.warn('Supabase fetch items timed out, falling back to local cache');
            const localItems = this.getLocalItems();
            return storeId ? localItems.filter((it) => it.store_id === storeId) : localItems;
          }

          const { data, error } = result as { data: InventoryItem[] | null; error: Error | null };

          if (!error && Array.isArray(data)) {
            const pendingInsertIds = new Set<string>();
            if (isClient) {
              try {
                const rawQ = localStorage.getItem('smart_self_mutation_queue');
                if (rawQ) {
                  const parsedQ = JSON.parse(rawQ);
                  if (Array.isArray(parsedQ)) {
                    for (const mut of parsedQ) {
                      if (
                        mut?.type === 'INSERT' &&
                        mut?.table === 'inventory_items' &&
                        (mut?.status === 'PENDING' || mut?.status === 'RETRYING') &&
                        typeof mut?.data?.id === 'string'
                      ) {
                        pendingInsertIds.add(mut.data.id);
                      }
                    }
                  }
                }
              } catch {
                // Ignore malformed queue cache
              }
            }

            if (data.length > 0) {
              const cloudIds = new Set(data.map((row: any) => row.id));
              const unsyncedInserts = this.getLocalItems().filter(
                (item) => pendingInsertIds.has(item.id) && !cloudIds.has(item.id)
              );
              const merged = [...unsyncedInserts, ...(data as InventoryItem[])];
              this.setLocalItems(merged);
              return storeId
                ? merged.filter((item) => item.store_id === storeId)
                : merged;
            }

            // Cloud returned zero rows. Keep only items with a pending INSERT
            // in the offline mutation queue; items deleted on other devices
            // must be removed from local cache.
            const unsyncedOnly = this.getLocalItems().filter(
              (item) => item.data_source !== 'demo' && pendingInsertIds.has(item.id)
            );
            this.setLocalItems(unsyncedOnly);
            return storeId
              ? unsyncedOnly.filter((item) => item.store_id === storeId)
              : unsyncedOnly;
          }

          if (error) {
            console.warn(
              'Supabase fetch items failed, falling back to local cache:',
              error.message
            );
          }
        }
      } catch (err) {
        console.warn(
          'Supabase fetch items failed, falling back to local cache:',
          err
        );
      }
    } else if (!isOnline) {
      // Offline: return local cache immediately without awaiting Supabase
      const localItems = this.getLocalItems();
      return storeId ? localItems.filter((it) => it.store_id === storeId) : localItems;
    }

    const localItems = this.getLocalItems();
    if (storeId) {
      return localItems.filter((it) => it.store_id === storeId);
    }
    return localItems;
  }

  static getLocalItems(): InventoryItem[] {
    if (!isClient) return INITIAL_ITEMS;
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.ITEMS);
      if (stored) {
        const parsed = JSON.parse(stored);
        // An explicitly stored empty array is a real state (all items
        // deleted) and must not reseed demo fixtures.
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch (e) {
      console.error('Error reading items from localStorage', e);
    }
    this.setLocalItems(INITIAL_ITEMS);
    return INITIAL_ITEMS;
  }

  static setLocalItems(items: InventoryItem[]): void {
    if (!isClient) return;
    try {
      localStorage.setItem(STORAGE_KEYS.ITEMS, JSON.stringify(items));
    } catch (e) {
      console.error('Error saving items to localStorage', e);
    }
  }

  /**
   * Cached auth user profile snapshot for offline-first session restore.
   * Only stores non-sensitive profile fields; never tokens.
   */
  static setCachedAuthUser(
    user: User | null,
    hasResolvedStore = false
  ): void {
    if (!isClient) return;
    try {
      if (user) {
        const profile = {
          id: user.id,
          name: user.name,
          phone: user.phone,
          email: user.email,
          role: user.role,
          auth_provider: user.auth_provider,
          store_id: user.store_id,
          // Whether store_id points at a real owned store / membership. It is
          // not derivable from store_id alone because unresolved users keep
          // the local fallback store id for backwards compatibility.
          has_resolved_store: hasResolvedStore === true,
        };
        localStorage.setItem(STORAGE_KEYS.CACHED_AUTH_USER, JSON.stringify(profile));
      } else {
        localStorage.removeItem(STORAGE_KEYS.CACHED_AUTH_USER);
      }
    } catch (e) {
      console.error('Error saving cached auth user', e);
    }
  }

  static getCachedAuthUser():
    | (User & { has_resolved_store?: boolean })
    | null {
    if (!isClient) return null;
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.CACHED_AUTH_USER);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed === 'object' && parsed.id) {
          return parsed as User & { has_resolved_store?: boolean };
        }
      }
    } catch (e) {
      console.error('Error reading cached auth user', e);
    }
    return null;
  }

  /**
   * Clear all user/store-scoped offline caches on logout or account switch so data
   * never leaks across user sessions on a shared device. Preserves device_id.
   */
  static clearSessionCaches(): void {
    if (!isClient) return;
    const keysToClear = [
      STORAGE_KEYS.CURRENT_STORE_ID,
      STORAGE_KEYS.STORES,
      STORAGE_KEYS.ITEMS,
      STORAGE_KEYS.OFFLINE_QUEUE,
      STORAGE_KEYS.CACHED_AUTH_USER,
      'smart_self_activities',
      'smart_self_sales',
      'smart_self_price_tiers',
      'smart_self_pricing_policies',
      'smart_self_offline_ticket',
      'smart_self_grns',
      'smart_self_stock_movements',
      'smart_self_purchase_orders',
      'smart_self_suppliers',
      'smart_self_sync_event',
    ];
    for (const key of keysToClear) {
      try {
        localStorage.removeItem(key);
      } catch {
        // Ignore storage errors during sign-out cleanup
      }
    }

    // Clear per-store prefixed caches (returns, invoices, payments) while preserving device_id
    const dynamicPrefixes = [
      'smart_self_returns_',
      'smart_self_invoices_',
      'smart_self_payments_',
      'smart_self_purchase_returns_',
      'smart_self_purchase_invoices_',
      'smart_self_purchase_payments_',
    ];
    try {
      const dynamicKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && dynamicPrefixes.some((p) => key.startsWith(p))) {
          dynamicKeys.push(key);
        }
      }
      for (const key of dynamicKeys) {
        localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage iteration errors
    }
  }

  /**
   * Add new item.
   *
   * Throws `InventoryDuplicateError` when the same barcode or the same
   * normalized product name already exists in the store, so a scan can never
   * silently create a second stock row for one product.
   */
  static async addItem(
    item: Omit<InventoryItem, 'id'> & { id?: string }
  ): Promise<InventoryItem> {
    const sanitized = sanitizeLocalItem(item);
    const now = new Date().toISOString();
    const newItem: InventoryItem = {
      ...sanitized,
      created_at: sanitized.created_at || now,
      updated_at: now,
    };

    const currentItems = this.getLocalItems();
    const duplicate = findDuplicateItem(currentItems, newItem);
    if (duplicate) {
      throw new InventoryDuplicateError(duplicate.item, duplicate.reason);
    }

    const updated = [newItem, ...currentItems];
    this.setLocalItems(updated);

    // Broadcast Real-time sync event
    syncEngine.broadcast({
      type: 'ITEM_ADDED',
      itemId: newItem.id,
      item: newItem,
      storeId: newItem.store_id,
    });

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { error } = await supabase
            .from('inventory_items').insert([toDatabaseRow(newItem)]);
          if (error) {
            console.warn(
              'Supabase insert failed, enqueuing mutation:',
              error.message
            );
            mutationQueue.enqueue('INSERT',
              'inventory_items',
              toDatabaseRow(newItem),
              newItem.id
            );
          }
        }
      } catch (e) {
        console.warn('Supabase insert error, enqueuing mutation:', e);
        mutationQueue.enqueue('INSERT',
          'inventory_items',
          toDatabaseRow(newItem),
          newItem.id
        );
      }
    }

    return newItem;
  }

  /**
   * Update item
   */
  static async updateItem(updatedItem: InventoryItem): Promise<InventoryItem> {
    const currentItems = this.getLocalItems();
    const index = currentItems.findIndex((it) => it.id === updatedItem.id);
    const itemWithTime: InventoryItem = {
      ...sanitizeLocalItem(updatedItem),
      id: updatedItem.id,
      created_at: updatedItem.created_at,
      updated_at: new Date().toISOString(),
    };

    if (index !== -1) {
      currentItems[index] = itemWithTime;
    } else {
      currentItems.push(itemWithTime);
    }
    this.setLocalItems([...currentItems]);

    // Broadcast Real-time sync event
    syncEngine.broadcast({
      type: 'ITEM_UPDATED',
      itemId: itemWithTime.id,
      item: itemWithTime,
      storeId: itemWithTime.store_id,
    });

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const row = toDatabaseRow(itemWithTime);
          // Never rewrite the primary key / ownership columns on update.
          delete row.id;
          delete row.created_at;
          const { error } = await supabase
            .from('inventory_items').update(row)
            .eq('id', updatedItem.id);
          if (error) {
            console.warn(
              'Supabase update failed, enqueuing mutation:',
              error.message
            );
            mutationQueue.enqueue('UPDATE',
              'inventory_items',
              row,
              updatedItem.id
            );
          }
        }
      } catch (e) {
        console.warn('Supabase update error, enqueuing mutation:', e);
        const fallbackRow = toDatabaseRow(itemWithTime);
        delete fallbackRow.id;
        delete fallbackRow.created_at;
        mutationQueue.enqueue('UPDATE',
          'inventory_items',
          fallbackRow,
          updatedItem.id
        );
      }
    }

    return itemWithTime;
  }

  /**
   * Quick adjust stock in stock units
   */
  static async adjustStock(itemId: string, delta: number): Promise<InventoryItem | null> {
    const items = this.getLocalItems();
    const item = items.find((it) => it.id === itemId);
    if (!item) return null;

    const factor = item.stock_unit_factor ?? (item.unit === 'kg' || item.unit === 'L' ? 1000 : 1);
    const baseDelta = Math.round(delta * factor * 1000) / 1000;
    const currentBase = typeof item.current_stock_base === 'number'
      ? item.current_stock_base
      : Math.round(item.current_stock * factor * 1000) / 1000;
    const newBase = Math.max(0, currentBase + baseDelta);
    const newStock = Math.round((newBase / factor) * 1000) / 1000;

    const updated: InventoryItem = {
      ...item,
      current_stock: newStock,
      current_stock_base: newBase,
      quantity_version: (item.quantity_version ?? 1) + 1,
      updated_at: new Date().toISOString(),
    };

    return this.updateItem(updated);
  }

  /**
   * Adjust authoritative stock in canonical base units (g, ml, pcs)
   */
  static async adjustStockBase(itemId: string, baseDelta: number): Promise<InventoryItem | null> {
    const items = this.getLocalItems();
    const item = items.find((it) => it.id === itemId);
    if (!item) return null;

    const factor = item.stock_unit_factor ?? (item.unit === 'kg' || item.unit === 'L' ? 1000 : 1);
    const currentBase = typeof item.current_stock_base === 'number'
      ? item.current_stock_base
      : Math.round(item.current_stock * factor * 1000) / 1000;

    if (baseDelta < 0 && currentBase + baseDelta < -1e-9) {
      throw new Error(
        `Insufficient stock for item "${item.name}": available ${currentBase} base units, requested ${Math.abs(baseDelta)}`
      );
    }

    const newBase = Math.max(0, currentBase + baseDelta);
    const newStock = Math.round((newBase / factor) * 1000) / 1000;

    const updated: InventoryItem = {
      ...item,
      current_stock: newStock,
      current_stock_base: newBase,
      quantity_version: (item.quantity_version ?? 1) + 1,
      updated_at: new Date().toISOString(),
    };

    return this.updateItem(updated);
  }

  /**
   * Delete item
   */
  static async deleteItem(itemId: string): Promise<boolean> {
    const currentItems = this.getLocalItems();
    const filtered = currentItems.filter((it) => it.id !== itemId);
    this.setLocalItems(filtered);

    // Broadcast Real-time sync event
    syncEngine.broadcast({
      type: 'ITEM_DELETED',
      itemId,
    });

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { error } = await supabase
            .from('inventory_items').delete()
            .eq('id', itemId);
          if (error) {
            console.warn(
              'Supabase delete failed, enqueuing mutation:',
              error.message
            );
            mutationQueue.enqueue('DELETE', 'inventory_items', {}, itemId);
          }
        }
      } catch (e) {
        console.warn('Supabase delete error, enqueuing mutation:', e);
        mutationQueue.enqueue('DELETE', 'inventory_items', {}, itemId);
      }
    }

    return true;
  }

  /**
   * Reset local data to the bundled demo fixtures.
   *
   * This is an explicit demo action. In cloud mode it only restores the local
   * cache; it never deletes or overwrites the shop's cloud rows.
   */
  static resetToDefault(): InventoryItem[] {
    this.setLocalItems(INITIAL_ITEMS);
    this.setStores(STORE_BRANCHES);
    this.setCurrentStoreId(STORE_BRANCHES[0].id);
    if (isClient) {
      localStorage.removeItem('smart_self_activities');
      localStorage.removeItem('smart_self_sales');
    }
    syncEngine.broadcast({ type: 'BULK_STOCK_RESTORE' });
    return INITIAL_ITEMS;
  }

  /**
   * Recent activity records for dashboard
   */
  static getActivities(): DashboardActivity[] {
    if (!isClient) return [];
    try {
      const stored = localStorage.getItem('smart_self_activities');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {
      console.error('Error reading activities from localStorage', e);
    }
    return [];
  }

  static addActivity(activity: Partial<DashboardActivity> & { title: string; subtitle: string; type: DashboardActivity['type'] }): DashboardActivity {
    const newActivity: DashboardActivity = {
      id: activity.id || createUuid(),
      type: activity.type,
      title: activity.title,
      subtitle: activity.subtitle,
      amount: activity.amount,
      timestamp: activity.timestamp || 'Just now',
      created_at: activity.created_at || Date.now(),
    };

    if (isClient) {
      try {
        const current = this.getActivities();
        const updated = [newActivity, ...current].slice(0, 50);
        localStorage.setItem('smart_self_activities', JSON.stringify(updated));
      } catch (e) {
        console.error('Error saving activity to localStorage', e);
      }
    }
    return newActivity;
  }

  /**
   * Sales transactions for POS billing & sales overview
   */
  static getSalesTransactions(): SaleTransaction[] {
    if (!isClient) return [];
    try {
      const stored = localStorage.getItem('smart_self_sales');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {
      console.error('Error reading sales from localStorage', e);
    }
    return [];
  }

  static recordSale(sale: Omit<SaleTransaction, 'id' | 'created_at' | 'timestamp'> & { id?: string; created_at?: number; timestamp?: string }): SaleTransaction {
    const timestamp = sale.timestamp || new Date().toISOString();
    const created_at = sale.created_at || Date.now();
    const newSale: SaleTransaction = {
      id: sale.id || createUuid(),
      store_id: sale.store_id,
      timestamp,
      created_at,
      items: sale.items,
      total_amount: sale.total_amount,
      payment_method: sale.payment_method,
    };

    if (isClient) {
      try {
        const current = this.getSalesTransactions();
        const updated = [newSale, ...current];
        localStorage.setItem('smart_self_sales', JSON.stringify(updated));

        // Also automatically add a recent activity record!
        this.addActivity({
          type: 'sale',
          title: 'New Sale',
          subtitle: `${sale.items.length} ${sale.items.length === 1 ? 'item' : 'items'} (${sale.payment_method.toUpperCase()})`,
          amount: sale.total_amount,
          timestamp: 'Just now',
          created_at,
        });
      } catch (e) {
        console.error('Error recording sale in localStorage', e);
      }
    }
    return newSale;
  }

  /**
   * Product Price Tiers & Policies (Phase 4)
   */
  static getPriceTiers(storeId?: string): ProductPriceTier[] {
    if (!isClient) return [];
    try {
      const stored = localStorage.getItem('smart_self_price_tiers');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          return storeId ? parsed.filter((t) => t.store_id === storeId) : parsed;
        }
      }
    } catch (e) {
      console.error('Error reading price tiers from localStorage', e);
    }
    return [];
  }

  static savePriceTiers(tiers: ProductPriceTier[]): void {
    if (!isClient) return;
    try {
      localStorage.setItem('smart_self_price_tiers', JSON.stringify(tiers));
    } catch (e) {
      console.error('Error saving price tiers to localStorage', e);
    }
  }

  static getPricingPolicy(storeId: string): StorePricingPolicy {
    const defaultPolicy: StorePricingPolicy = {
      store_id: storeId,
      max_manual_discount_percent: 20.0,
      enforce_cost_price_floor: true,
      min_margin_percent: 0.0,
      allow_cashier_override: true,
    };
    if (!isClient || !storeId) return defaultPolicy;
    try {
      const stored = localStorage.getItem('smart_self_pricing_policies');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed === 'object') {
          return parsed[storeId] || defaultPolicy;
        }
      }
    } catch (e) {
      console.error('Error reading pricing policy from localStorage', e);
    }
    return defaultPolicy;
  }

  static savePricingPolicy(policy: StorePricingPolicy): void {
    if (!isClient || !policy.store_id) return;
    try {
      const stored = localStorage.getItem('smart_self_pricing_policies');
      const policies = stored ? JSON.parse(stored) : {};
      policies[policy.store_id] = policy;
      localStorage.setItem('smart_self_pricing_policies', JSON.stringify(policies));
    } catch (e) {
      console.error('Error saving pricing policy to localStorage', e);
    }
  }
}

const DEFAULT_ACTIVITIES: DashboardActivity[] = [
  {
    id: 'act-1',
    type: 'sale',
    title: 'New Sale',
    subtitle: '2 min ago',
    amount: 320,
    timestamp: '2 min ago',
    created_at: Date.now() - 2 * 60 * 1000,
  },
  {
    id: 'act-2',
    type: 'stock_update',
    title: 'Stock Updated',
    subtitle: 'Maggi Noodles - 24 pcs',
    timestamp: '5 min ago',
    created_at: Date.now() - 5 * 60 * 1000,
  },
  {
    id: 'act-3',
    type: 'low_stock',
    title: 'Low Stock Alert',
    subtitle: 'Amul Butter (2 pcs left)',
    timestamp: '10 min ago',
    created_at: Date.now() - 10 * 60 * 1000,
  },
  {
    id: 'act-4',
    type: 'member',
    title: 'New Member',
    subtitle: 'Ramesh Kumar',
    timestamp: '15 min ago',
    created_at: Date.now() - 15 * 60 * 1000,
  },
];
