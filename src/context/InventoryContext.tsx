'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { InventoryItem, Store } from '@/lib/types';
import { StorageService } from '@/lib/storage';
import { calculateDaysUntilExpiry } from '@/lib/utils';
import { applyStockDelta, formatQuantity } from '@/lib/quantity';
import { syncEngine } from '@/lib/sync-engine';
import { mutationQueue, SyncStatus } from '@/lib/mutation-queue';
import { onNetworkChange } from '@/lib/capacitor-bridge';
import { isInventoryDuplicateError } from '@/lib/inventory-duplicates';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';
import { isNotificationEnabled, getNotificationPreferences } from '@/lib/notification-preferences';

interface InventoryContextType {
  store: Store;
  items: InventoryItem[];
  allItems: InventoryItem[];
  loading: boolean;
  refreshItems: () => Promise<void>;
  addItem: (
    item: Omit<InventoryItem, 'id'> & { id?: string }
  ) => Promise<InventoryItem>;
  updateItem: (item: InventoryItem) => Promise<InventoryItem>;
  adjustStock: (id: string, delta: number) => Promise<void>;
  deleteItem: (id: string) => Promise<void>;
  resetToDefault: () => void;
  urgentExpiryCount: number;
  lowStockCount: number;
  lastSyncTime: number;
  syncPulse: boolean;
  isSyncing: boolean;
  syncStatus: SyncStatus;
  syncNow: () => Promise<void>;
  notificationPreferences: {
    expiry: boolean;
    lowStock: boolean;
  };
}

const InventoryContext = createContext<InventoryContextType | undefined>(undefined);

export function InventoryProvider({ children }: { children: React.ReactNode }) {
  const { currentStore } = useAuth();
  const toast = useToast();
  // Local-first: initialize from local cache synchronously, then refresh from cloud in background
  const [allItems, setAllItems] = useState<InventoryItem[]>(() =>
    StorageService.getLocalItems()
  );
  const [loading, setLoading] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<number>(Date.now());
  const [syncPulse, setSyncPulse] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() =>
    mutationQueue.getStatus()
  );
  const [notificationPreferences, setNotificationPreferences] = useState<
    {
      expiry: boolean;
      lowStock: boolean;
    }
  >({ expiry: true, lowStock: true });

  const refreshItems = useCallback(async () => {
    try {
      const fetchedItems = await StorageService.getItems();
      setAllItems(fetchedItems);
    } catch (err) {
      console.error('Failed to load inventory data:', err);
      setAllItems(StorageService.getLocalItems());
      toast.error('messages.loadFailed');
    }
  }, [toast]);

  // Initial background refresh from cloud (non-blocking)
  useEffect(() => {
    let mounted = true;
    StorageService.getItems().then((fetchedItems) => {
      if (mounted) setAllItems(fetchedItems);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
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
        setAllItems((prev) => [
          payload.item!,
          ...prev.filter((i) => i.id !== payload.item!.id),
        ]);
      } else if (payload.type === 'ITEM_DELETED' && payload.itemId) {
        setAllItems((prev) => prev.filter((i) => i.id !== payload.itemId));
      } else if (payload.type === 'STORE_SWITCHED') {
        // Trigger background refresh
        StorageService.getItems().then((fetchedItems) => setAllItems(fetchedItems));
      } else if (payload.type === 'BULK_STOCK_RESTORE') {
        StorageService.getItems().then((fetchedItems) => setAllItems(fetchedItems));
      }
    });

    return () => unsubscribe();
  }, []);

  const syncNow = useCallback(async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      await mutationQueue.processQueue();
      await refreshItems();
      setLastSyncTime(Date.now());
      setSyncPulse(true);
      setTimeout(() => setSyncPulse(false), 2000);
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing, refreshItems]);

  // Subscribe to offline mutation queue status, Supabase Realtime cloud sync,
  // mobile app resume, window focus, and network reconnect events.
  useEffect(() => {
    const unsubQueue = mutationQueue.onStatusChange((status) => {
      setSyncStatus(status);
    });

    const unsubCloud = syncEngine.connectCloudSync(currentStore.id, () => {
      setLastSyncTime(Date.now());
      setSyncPulse(true);
      setTimeout(() => setSyncPulse(false), 2000);
      void refreshItems();
    });

    let lastAutoSync = 0;
    const handleAutoSync = () => {
      const now = Date.now();
      if (now - lastAutoSync < 8000) return;
      lastAutoSync = now;
      void syncNow();
    };

    const handleResume = () => handleAutoSync();
    const handleFocus = () => handleAutoSync();

    window.addEventListener('smartself-app-resume', handleResume);
    window.addEventListener('focus', handleFocus);
    const unsubNetwork = onNetworkChange((state) => {
      if (state.connected) {
        handleAutoSync();
      }
    });

    return () => {
      unsubQueue();
      unsubCloud();
      unsubNetwork();
      window.removeEventListener('smartself-app-resume', handleResume);
      window.removeEventListener('focus', handleFocus);
    };
  }, [currentStore.id, refreshItems, syncNow]);

  // Filter items for current active store branch
  const items = useMemo(() => {
    return allItems.filter((i) => i.store_id === currentStore.id);
  }, [allItems, currentStore.id]);

  const addItem = useCallback(
    async (item: Omit<InventoryItem, 'id'> & { id?: string }) => {
      try {
        const created = await StorageService.addItem({
          ...item,
          store_id: item.store_id || currentStore.id,
        });
        setAllItems((prev) => [
          created,
          ...prev.filter((i) => i.id !== created.id),
        ]);
        StorageService.addActivity({
          type: 'stock_update',
          title: 'Stock Updated',
          subtitle: `${created.name} - ${formatQuantity(created.current_stock)} ${created.unit}`,
          timestamp: 'Just now',
          created_at: Date.now(),
        });
        toast.success('messages.itemAdded', {
          messageKey: 'messages.itemAddedDesc',
          params: { name: created.name },
        });
        return created;
      } catch (error) {
        if (isInventoryDuplicateError(error)) {
          toast.warning(
            error.reason === 'barcode'
              ? 'messages.duplicateBarcode'
              : 'messages.duplicateName',
            {
              messageKey: 'messages.duplicateDesc',
              params: { name: error.existingItem.name },
            }
          );
        } else {
          console.error('Failed to add inventory item:', error);
          toast.error('messages.saveFailed', {
            messageKey: 'messages.tryAgain',
          });
        }
        throw error;
      }
    },
    [currentStore.id, toast]
  );

  const updateItem = useCallback(
    async (updatedItem: InventoryItem) => {
      try {
        const saved = await StorageService.updateItem(updatedItem);
        setAllItems((prev) =>
          prev.map((item) => (item.id === saved.id ? saved : item))
        );
        toast.success('messages.itemUpdated', {
          messageKey: 'messages.itemUpdatedDesc',
          params: { name: saved.name },
        });
        return saved;
      } catch (error) {
        console.error('Failed to update inventory item:', error);
        toast.error('messages.saveFailed', {
          messageKey: 'messages.tryAgain',
        });
        throw error;
      }
    },
    [toast]
  );

  const adjustStock = useCallback(
    async (id: string, delta: number) => {
      const target = allItems.find((item) => item.id === id);
      const previousStock = target?.current_stock;

      // Optimistic update
      setAllItems((prev) =>
        prev.map((item) => {
          if (item.id === id) {
            const newStock = applyStockDelta(item.current_stock, delta);
            return { ...item, current_stock: newStock };
          }
          return item;
        })
      );

      try {
        await StorageService.adjustStock(id, delta);
      } catch (error) {
        console.error('Failed to adjust stock:', error);
        // Roll back the optimistic value so the UI never shows a stock level
        // that was not persisted.
        if (target && previousStock !== undefined) {
          setAllItems((prev) =>
            prev.map((item) =>
              item.id === id
                ? { ...item, current_stock: previousStock }
                : item
            )
          );
        }
        toast.error('messages.stockUpdateFailed', {
          messageKey: 'messages.tryAgain',
        });
        throw error;
      }

      if (!target) return;
      const nextStock = applyStockDelta(target.current_stock, delta);

      // Log stock adjustment activity
      if (delta < 0) {
        StorageService.addActivity({
          type: 'sale',
          title: 'New Sale',
          subtitle: `${target.name} (${formatQuantity(Math.abs(delta))} ${target.unit})`,
          amount: Math.abs(delta) * (Number(target.selling_price) || 0),
          timestamp: 'Just now',
          created_at: Date.now(),
        });
      } else if (delta > 0) {
        StorageService.addActivity({
          type: 'stock_update',
          title: 'Stock Updated',
          subtitle: `${target.name} +${formatQuantity(delta)} ${target.unit}`,
          timestamp: 'Just now',
          created_at: Date.now(),
        });
      }

      if (nextStock <= target.min_stock_threshold && nextStock > 0) {
        StorageService.addActivity({
          type: 'low_stock',
          title: 'Low Stock Alert',
          subtitle: `${target.name} (${formatQuantity(nextStock)} left)`,
          timestamp: 'Just now',
          created_at: Date.now(),
        });
      }

      if (!isNotificationEnabled('lowStock')) return;
      if (nextStock === 0) {
        toast.warning('messages.outOfStock', {
          messageKey: 'messages.outOfStockDesc',
          params: { name: target.name },
        });
      } else if (nextStock <= target.min_stock_threshold) {
        toast.warning('messages.lowStock', {
          messageKey: 'messages.lowStockDesc',
          params: { name: target.name, count: nextStock },
        });
      }
    },
    [allItems, toast]
  );

  const deleteItem = useCallback(
    async (id: string) => {
      const removed = allItems.find((item) => item.id === id);
      setAllItems((prev) => prev.filter((item) => item.id !== id));
      try {
        await StorageService.deleteItem(id);
        toast.success('messages.itemDeleted', {
          messageKey: 'messages.itemDeletedDesc',
          params: { name: removed?.name ?? '' },
        });
      } catch (error) {
        console.error('Failed to delete inventory item:', error);
        if (removed) {
          setAllItems((prev) => [removed, ...prev]);
        }
        toast.error('messages.deleteFailed', {
          messageKey: 'messages.tryAgain',
        });
        throw error;
      }
    },
    [allItems, toast]
  );

  const resetToDefault = useCallback(() => {
    const reset = StorageService.resetToDefault();
    setAllItems(reset);
    toast.info('messages.demoReset', {
      messageKey: 'messages.demoResetDesc',
    });
  }, [toast]);

  // Urgent counts for active branch
  const urgentExpiryCount = useMemo(() => {
    return items.filter((it) => {
      const days = calculateDaysUntilExpiry(it.expiry_date);
      return days < 7 && it.current_stock > 0;
    }).length;
  }, [items]);

  const lowStockCount = useMemo(() => {
    return items.filter(
      (it) => it.current_stock <= it.min_stock_threshold
    ).length;
  }, [items]);

  // Subscribe to notification preference changes from real-time or storage
  useEffect(() => {
    const updatePrefs = () => {
      setNotificationPreferences(getNotificationPreferences());
    };
    updatePrefs();
    const storageListener = () => {
      updatePrefs();
    };
    window.addEventListener('storage', storageListener);
    return () => window.removeEventListener('storage', storageListener);
  }, []);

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
        isSyncing,
        syncStatus,
        syncNow,
        notificationPreferences,
      }}
    >
      {children}
    </InventoryContext.Provider>
  );
}

export function useInventory(): InventoryContextType {
  const context = useContext(InventoryContext);
  if (!context) {
    throw new Error('useInventory must be used within an InventoryProvider');
  }
  return context;
}