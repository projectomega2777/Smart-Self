import type { SyncEventPayload } from './types.ts';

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
}

export const syncEngine = new RealTimeSyncEngine();
