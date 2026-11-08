import { getSupabase, isSupabaseConfigured } from './supabase';
import { InventoryItem, Store, User } from './types';
import { INITIAL_ITEMS, INITIAL_STORE, STORE_BRANCHES, DEMO_USER } from './sample-data';
import { syncEngine } from './sync-engine';
import { mutationQueue } from './mutation-queue';

const STORAGE_KEYS = {
  CURRENT_STORE_ID: 'kirana_assist_current_store_id',
  STORES: 'kirana_assist_stores',
  ITEMS: 'kirana_assist_items',
  USER: 'kirana_assist_user',
  OFFLINE_QUEUE: 'kirana_assist_offline_queue',
};

const isClient = typeof window !== 'undefined';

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
   * Get logged-in user
   */
  static getUser(): User | null {
    if (!isClient) return DEMO_USER;
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.USER);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch {}
    this.setUser(DEMO_USER);
    return DEMO_USER;
  }

  static setUser(user: User | null): void {
    if (!isClient) return;
    try {
      if (user) {
        localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
      } else {
        localStorage.removeItem(STORAGE_KEYS.USER);
      }
    } catch {}
  }

  /**
   * Get all inventory items (optionally filtered by active store)
   */
  static async getItems(storeId?: string): Promise<InventoryItem[]> {
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          let query = supabase.from('inventory_items').select('*').order('expiry_date', { ascending: true });
          if (storeId) {
            query = query.eq('store_id', storeId);
          }
          const { data, error } = await query;
          if (!error && data && data.length > 0) {
            this.setLocalItems(data);
            return data;
          }
        }
      } catch (err) {
        console.warn('Supabase fetch items failed, falling back to local cache:', err);
      }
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
        if (Array.isArray(parsed) && parsed.length > 0) {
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
   * Add new item
   */
  static async addItem(item: Omit<InventoryItem, 'id'> & { id?: string }): Promise<InventoryItem> {
    const newItem: InventoryItem = {
      ...item,
      id: item.id || `item-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const currentItems = this.getLocalItems();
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
          const { error } = await supabase.from('inventory_items').insert([newItem]);
          if (error) {
            console.warn('Supabase insert failed, enqueuing mutation:', error);
            mutationQueue.enqueue('INSERT', 'inventory_items', newItem, newItem.id);
          }
        }
      } catch (e) {
        console.warn('Supabase insert error, enqueuing mutation:', e);
        mutationQueue.enqueue('INSERT', 'inventory_items', newItem, newItem.id);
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
    const itemWithTime = {
      ...updatedItem,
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
          const { error } = await supabase.from('inventory_items').update(itemWithTime).eq('id', updatedItem.id);
          if (error) {
            console.warn('Supabase update failed, enqueuing mutation:', error);
            mutationQueue.enqueue('UPDATE', 'inventory_items', itemWithTime, updatedItem.id);
          }
        }
      } catch (e) {
        console.warn('Supabase update error, enqueuing mutation:', e);
        mutationQueue.enqueue('UPDATE', 'inventory_items', itemWithTime, updatedItem.id);
      }
    }

    return itemWithTime;
  }

  /**
   * Quick adjust stock (+1 or -1)
   */
  static async adjustStock(itemId: string, delta: number): Promise<InventoryItem | null> {
    const items = this.getLocalItems();
    const item = items.find((it) => it.id === itemId);
    if (!item) return null;

    const newStock = Math.max(0, item.current_stock + delta);
    const updated = {
      ...item,
      current_stock: newStock,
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
          const { error } = await supabase.from('inventory_items').delete().eq('id', itemId);
          if (error) {
            console.warn('Supabase delete failed, enqueuing mutation:', error);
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
   * Reset data to default Kirana sample items
   */
  static resetToDefault(): InventoryItem[] {
    this.setLocalItems(INITIAL_ITEMS);
    this.setStores(STORE_BRANCHES);
    this.setCurrentStoreId(STORE_BRANCHES[0].id);
    syncEngine.broadcast({ type: 'BULK_STOCK_RESTORE' });
    return INITIAL_ITEMS;
  }
}
