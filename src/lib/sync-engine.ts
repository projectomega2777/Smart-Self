import type { SyncEventPayload } from './types.ts';
import { getSupabase, isSupabaseConfigured } from './supabase.ts';

const SYNC_CHANNEL_NAME = 'kirana_assist_realtime_sync';
type SyncCallback = (payload: SyncEventPayload) => void;

class RealTimeSyncEngine {
  private channel: BroadcastChannel | null = null;
  private listeners: Set<SyncCallback> = new Set();
  private isClient = typeof window !== 'undefined';

  constructor() {
    if (this.isClient && 'BroadcastChannel' in window) {
      try {
        this.channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
        if (typeof (this.channel as any)?.unref === 'function') {
          (this.channel as any).unref();
        }
        this.channel.onmessage = (event: MessageEvent<SyncEventPayload>) => {
          this.notifyListeners(event.data);
        };
      } catch (err) {
        console.warn('BroadcastChannel not supported or error:', err);
      }
    }

    // Storage event fallback for cross-tab sync in older mobile webviews
    if (this.isClient) {
      window.addEventListener('storage', (e: StorageEvent) => {
        if (e.key === 'kirana_assist_sync_event' && e.newValue) {
          try {
            const payload = JSON.parse(e.newValue);
            this.notifyListeners(payload);
          } catch {}
        }
      });
    }
  }

  public subscribe(callback: SyncCallback): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  public cleanup(): void {
    if (this.channel) {
      try {
        this.channel.close();
      } catch {}
      this.channel = null;
    }
  }

  public broadcast(payload: Omit<SyncEventPayload, 'timestamp'>): void {
    const fullPayload: SyncEventPayload = {
      ...payload,
      timestamp: Date.now(),
    };

    // 1. Send to BroadcastChannel
    if (this.channel) {
      try {
        this.channel.postMessage(fullPayload);
      } catch (e) {
        console.warn('Failed to broadcast message', e);
      }
    }

    // 2. Storage event trigger for legacy browsers / same-origin tabs
    if (this.isClient) {
      try {
        localStorage.setItem('kirana_assist_sync_event', JSON.stringify(fullPayload));
      } catch {}
    }

    // 3. Notify local listeners in the current tab as well
    this.notifyListeners(fullPayload);
  }

  private notifyListeners(payload: SyncEventPayload) {
    this.listeners.forEach((cb) => {
      try {
        cb(payload);
      } catch (err) {
        console.error('Error in sync listener callback:', err);
      }
    });
  }

  /**
   * Subscribes to Supabase Realtime changes for the active store so updates
   * made on Mobile App, PC Software, or Website propagate across all devices.
   */
  public connectCloudSync(
    storeId: string,
    onRemoteChange: (table: string) => void
  ): () => void {
    if (!this.isClient || !isSupabaseConfigured || !storeId) {
      return () => {};
    }

    const supabase = getSupabase();
    if (!supabase || typeof supabase.channel !== 'function') {
      return () => {};
    }

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const triggerDebounced = (table: string) => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        onRemoteChange(table);
      }, 350);
    };

    const channel = supabase
      .channel(`kirana-cloud-sync-${storeId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'inventory_items',
          filter: `store_id=eq.${storeId}`,
        },
        () => triggerDebounced('inventory_items')
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'inventory_items',
          filter: `store_id=eq.${storeId}`,
        },
        () => triggerDebounced('inventory_items')
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'inventory_items',
        },
        () => triggerDebounced('inventory_items')
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'sales',
          filter: `store_id=eq.${storeId}`,
        },
        () => triggerDebounced('sales')
      )
      .subscribe();

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      try {
        supabase.removeChannel(channel);
      } catch {
        // Ignore cleanup errors on teardown
      }
    };
  }
}

export const syncEngine = new RealTimeSyncEngine();
