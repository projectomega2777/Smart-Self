'use client';

import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';
import { InventoryItem, Store } from '@/lib/types';
import { StorageService } from '@/lib/storage';
import { INITIAL_ITEMS, INITIAL_STORE } from '@/lib/sample-data';
import { calculateDaysUntilExpiry } from '@/lib/utils';
import { syncEngine } from '@/lib/sync-engine';
import { useAuth } from './AuthContext';

interface InventoryContextType {
  store: Store;
  items: InventoryItem[];
  allItems: InventoryItem[];
  loading: boolean;
  refreshItems: () => Promise<void>;
  addItem: (item: Omit<InventoryItem, 'id'> & { id?: string }) => Promise<InventoryItem>;
  updateItem: (item: InventoryItem) => Promise<InventoryItem>;
  adjustStock: (id: string, delta: number) => Promise<void>;
  deleteItem: (id: string) => Promise<void>;
  resetToDefault: () => void;
  urgentExpiryCount: number;
  lowStockCount: number;
  lastSyncTime: number;
  syncPulse: boolean;
}

const InventoryContext = createContext<InventoryContextType | undefined>(undefined);

export function InventoryProvider({ children }: { children: React.ReactNode }) {
  const { currentStore } = useAuth();
  const [allItems, setAllItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastSyncTime, setLastSyncTime] = useState<number>(Date.now());
  const [syncPulse, setSyncPulse] = useState<boolean>(false);

  const refreshItems = async () => {
    try {
      const fetchedItems = await StorageService.getItems();
      setAllItems(fetchedItems);
    } catch (err) {
      console.error('Failed to load inventory data:', err);
      setAllItems(StorageService.getLocalItems());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshItems();

    // Subscribe to cross-tab / cross-device real-time sync
    const unsubscribe = syncEngine.subscribe((payload) => {
      setLastSyncTime(payload.timestamp);
      setSyncPulse(true);
      setTimeout(() => setSyncPulse(false), 2000);

      if (payload.type === 'ITEM_UPDATED' && payload.item) {
        setAllItems((prev) =>
          prev.map((i) => (i.id === payload.item!.id ? payload.item! : i))
        );
      } else if (payload.type === 'ITEM_ADDED' && payload.item) {
        setAllItems((prev) => [payload.item!, ...prev.filter((i) => i.id !== payload.item!.id)]);
      } else if (payload.type === 'ITEM_DELETED' && payload.itemId) {
        setAllItems((prev) => prev.filter((i) => i.id !== payload.itemId));
      } else if (payload.type === 'BULK_STOCK_RESTORE') {
        refreshItems();
      }
    });

    return () => unsubscribe();
  }, []);

  // Filter items for current active store branch
  const items = useMemo(() => {
    return allItems.filter((i) => i.store_id === currentStore.id);
  }, [allItems, currentStore.id]);

  const addItem = async (item: Omit<InventoryItem, 'id'> & { id?: string }) => {
    const created = await StorageService.addItem({
      ...item,
      store_id: item.store_id || currentStore.id,
    });
    setAllItems((prev) => [created, ...prev.filter((i) => i.id !== created.id)]);
    return created;
  };

  const updateItem = async (updatedItem: InventoryItem) => {
    const saved = await StorageService.updateItem(updatedItem);
    setAllItems((prev) => prev.map((item) => (item.id === saved.id ? saved : item)));
    return saved;
  };

  const adjustStock = async (id: string, delta: number) => {
    // Optimistic update
    setAllItems((prev) =>
      prev.map((item) => {
        if (item.id === id) {
          const newStock = Math.max(0, item.current_stock + delta);
          return { ...item, current_stock: newStock };
        }
        return item;
      })
    );
    await StorageService.adjustStock(id, delta);
  };

  const deleteItem = async (id: string) => {
    setAllItems((prev) => prev.filter((item) => item.id !== id));
    await StorageService.deleteItem(id);
  };

  const resetToDefault = () => {
    const reset = StorageService.resetToDefault();
    setAllItems(reset);
  };

  // Urgent counts for active branch
  const urgentExpiryCount = useMemo(() => {
    return items.filter((it) => {
      const days = calculateDaysUntilExpiry(it.expiry_date);
      return days < 7 && it.current_stock > 0;
    }).length;
  }, [items]);

  const lowStockCount = useMemo(() => {
    return items.filter((it) => it.current_stock <= it.min_stock_threshold).length;
  }, [items]);

  return (
    <InventoryContext.Provider
      value={{
        store: currentStore,
        items,
        allItems,
        loading,
        refreshItems,
        addItem,
        updateItem,
        adjustStock,
        deleteItem,
        resetToDefault,
        urgentExpiryCount,
        lowStockCount,
        lastSyncTime,
        syncPulse,
      }}
    >
      {children}
    </InventoryContext.Provider>
  );
}

export function useInventory() {
  const context = useContext(InventoryContext);
  if (!context) {
    throw new Error('useInventory must be used within an InventoryProvider');
  }
  return context;
}
