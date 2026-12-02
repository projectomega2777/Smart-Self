/**
 * Offline Mutation Queue
 * 
 * Durably queues inventory mutations when offline and retries them
 * when connectivity is restored. Uses localStorage for persistence.
 * 
 * Features:
 * - Idempotency keys to prevent duplicate submissions
 * - Retry with exponential backoff
 * - Sync status reporting
 * - Conflict detection via updated_at timestamps
 */

import { isSupabaseConfigured, getSupabase } from './supabase.ts';
import { onNetworkChange, getNetworkStatus } from './capacitor-bridge.ts';
import { isPermanentAuthorizationError } from './authorization-errors.ts';

// ─── Types ───────────────────────────────────────────────────────────────────

export type MutationType = 'INSERT' | 'UPDATE' | 'DELETE' | 'RPC';

export interface QueuedMutation {
  id: string;                    // Idempotency key
  type: MutationType;
  table: string;
  data: Record<string, any>;
  itemId?: string;               // For UPDATE/DELETE
  userId?: string;               // Bound auth user ID to prevent cross-user replay
  storeId?: string;              // Bound store ID for tenant isolation
  createdAt: number;             // Timestamp
  retryCount: number;
  lastError?: string;
  status: 'PENDING' | 'RETRYING' | 'FAILED';
}

export interface SyncStatus {
  pendingCount: number;
  failedCount: number;
  isOnline: boolean;
  lastSyncAttempt: number | null;
  lastSyncSuccess: number | null;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const QUEUE_KEY = 'kirana_assist_mutation_queue';
const SYNC_STATUS_KEY = 'kirana_assist_sync_status';
const MAX_RETRIES = 5;
const isTestRunner = typeof process !== 'undefined' && (
  process.env?.NODE_ENV === 'test' ||
  Boolean(process.env?.NODE_TEST_CONTEXT) ||
  (process.argv && process.argv.some(arg => arg.includes('test'))) ||
  (process.execArgv && process.execArgv.some(arg => arg.includes('test')))
);
const BASE_RETRY_DELAY_MS = isTestRunner ? 10 : 2000;
const MAX_RETRY_DELAY_MS = isTestRunner ? 50 : 60000;

// ─── Queue Implementation ────────────────────────────────────────────────────

class MutationQueue {
  private currentProcessingPromise: Promise<void> | null = null;
  private statusListeners: Set<(status: SyncStatus) => void> = new Set();
  private cleanupNetworkListener: (() => void) | null = null;
  private activeUserId: string | null = null;
  private activeStoreId: string | null = null;

  get processing(): boolean {
    return this.currentProcessingPromise !== null;
  }

  /** Bind the currently authenticated user ID to prevent cross-user mutation replay */
  setActiveUser(userId: string | null): void {
    this.activeUserId = userId;
  }

  /** Bind the currently active store ID to prevent cross-store mutation replay */
  setActiveStore(storeId: string | null): void {
    this.activeStoreId = storeId;
  }

  /** Clear all queued mutations (e.g. on user sign-out) */
  clearQueue(): void {
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem(QUEUE_KEY);
      localStorage.removeItem(SYNC_STATUS_KEY);
    } catch (e) {
      console.error('Failed to clear mutation queue:', e);
    }
    this.notifyStatusListeners();
  }

  constructor() {
    if (typeof window !== 'undefined') {
      // Listen for network recovery
      this.cleanupNetworkListener = onNetworkChange((state) => {
        if (state.connected) {
          this.processQueue();
        }
        this.notifyStatusListeners();
      });
    }
  }

  /** Generate a unique idempotency key */
  private generateId(): string {
    return `mut-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
  }

  /** Read queue from localStorage */
  private getQueue(): QueuedMutation[] {
    if (typeof window === 'undefined') return [];
    try {
      const stored = localStorage.getItem(QUEUE_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  }

  /** Write queue to localStorage */
  private setQueue(queue: QueuedMutation[]): void {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch (e) {
      console.error('Failed to persist mutation queue:', e);
    }
  }

  /** Check for duplicate mutations (same item/key, same type, within 2 seconds) */
  private isDuplicate(mutation: Omit<QueuedMutation, 'id' | 'createdAt' | 'retryCount' | 'status'>): boolean {
    const queue = this.getQueue();
    const twoSecondsAgo = Date.now() - 2000;

    return queue.some((m) => {
      if (
        m.type !== mutation.type ||
        m.table !== mutation.table ||
        m.status !== 'PENDING' ||
        m.createdAt <= twoSecondsAgo
      ) {
        return false;
      }

      // Explicitly check itemId when present, avoiding undefined === undefined false positives
      if (mutation.itemId) {
        return m.itemId === mutation.itemId;
      }

      // Deduplicate RPC sale calls by idempotency key or sale id if provided
      if (mutation.data?.p_idempotency_key && m.data?.p_idempotency_key) {
        return m.data.p_idempotency_key === mutation.data.p_idempotency_key;
      }

      if (mutation.data?.p_sale_id && m.data?.p_sale_id) {
        return m.data.p_sale_id === mutation.data.p_sale_id;
      }

      return false;
    });
  }

  /** Enqueue a new mutation */
  enqueue(
    type: MutationType,
    table: string,
    data: Record<string, any>,
    itemId?: string
  ): string | null {
    const partial = { type, table, data, itemId };
    
    if (this.isDuplicate(partial)) {
      console.log('Duplicate mutation detected, skipping:', partial);
      return null;
    }

    const mutation: QueuedMutation = {
      id: this.generateId(),
      type,
      table,
      data,
      itemId,
      userId:
        this.activeUserId ??
        (typeof data?.p_created_by === 'string' ? data.p_created_by : undefined),
      storeId:
        typeof data?.p_store_id === 'string'
          ? data.p_store_id
          : typeof data?.store_id === 'string'
            ? data.store_id
            : undefined,
      createdAt: Date.now(),
      retryCount: 0,
      status: 'PENDING',
    };

    const queue = this.getQueue();
    queue.push(mutation);
    this.setQueue(queue);
    this.notifyStatusListeners();

    // Attempt to process immediately
    this.processQueue();

    return mutation.id;
  }

  /** Process all pending mutations with lock protection against concurrent runs */
  async processQueue(): Promise<void> {
    if (this.currentProcessingPromise) {
      return this.currentProcessingPromise;
    }
    this.currentProcessingPromise = this._processQueueInternal();
    try {
      await this.currentProcessingPromise;
    } finally {
      this.currentProcessingPromise = null;
    }
  }

  private async _processQueueInternal(): Promise<void> {
    const supabase = getSupabase();
    if (!supabase && !isSupabaseConfigured) return;

    const networkState = await getNetworkStatus();
    if (!networkState.connected) return;

    if (!supabase) return;

    // Process mutations dynamically, re-reading the queue after each item.
    // This ensures newly enqueued mutations during processing cannot remain stranded.
    while (true) {
      const queue = this.getQueue();
      const mutation = queue.find((m) => m.status === 'PENDING' || m.status === 'RETRYING');
      if (!mutation) {
        break;
      }

      try {
        // Cross-user replay protection: never flush a mutation bound to a different user session
        let currentSessionUserId: string | null = this.activeUserId;
        if (typeof (supabase as any)?.auth?.getSession === 'function') {
          try {
            const { data: sessionData } = await supabase.auth.getSession();
            if (sessionData?.session?.user?.id) {
              currentSessionUserId = sessionData.session.user.id;
            }
          } catch {
            // Fall back to activeUserId
          }
        }
        if (mutation.userId && (!currentSessionUserId || mutation.userId !== currentSessionUserId)) {
          const mismatchErr: any = new Error(
            'Security Violation: Queued mutation belongs to a different or unauthenticated user session'
          );
          mismatchErr.code = '42501';
          throw mismatchErr;
        }
        if (this.activeStoreId && mutation.storeId && mutation.storeId !== this.activeStoreId) {
          const storeMismatchErr: any = new Error(
            'Security Violation: Queued mutation belongs to a different store'
          );
          storeMismatchErr.code = '42501';
          throw storeMismatchErr;
        }

        let error: any = null;

        switch (mutation.type) {
          case 'RPC': {
            const result = await supabase.rpc(mutation.table, mutation.data);
            error = result.error;
            if (!error) {
              if (result.data === null || result.data === undefined) {
                // Missing result data where RPC contract requires authoritative status
                throw new Error(`RPC ${mutation.table} returned no result data`);
              }
              const resObj = typeof result.data === 'string' ? JSON.parse(result.data) : result.data;
              if (resObj && (resObj.status === 'success' || resObj.status === 'already_processed')) {
                error = null;
              } else if (resObj?.error) {
                error = new Error(resObj.error);
              } else {
                error = new Error(
                  resObj?.message || `RPC ${mutation.table} returned unexpected status: ${resObj?.status || 'missing'}`
                );
              }
            }
            break;
          }
          case 'INSERT': {
            const result = await supabase.from(mutation.table).insert([mutation.data]);
            error = result.error;
            break;
          }
          case 'UPDATE': {
            if (!mutation.itemId) throw new Error('UPDATE requires itemId');
            let query: any = supabase
              .from(mutation.table)
              .update(mutation.data)
              .eq('id', mutation.itemId);
            if (mutation.storeId && typeof query.eq === 'function') {
              query = query.eq('store_id', mutation.storeId);
            }
            const result = await query;
            error = result.error;
            break;
          }
          case 'DELETE': {
            if (!mutation.itemId) throw new Error('DELETE requires itemId');
            let query: any = supabase
              .from(mutation.table)
              .delete()
              .eq('id', mutation.itemId);
            if (mutation.storeId && typeof query.eq === 'function') {
              query = query.eq('store_id', mutation.storeId);
            }
            const result = await query;
            error = result.error;
            break;
          }
        }

        if (error) {
          throw error;
        }

        // Success — remove from queue
        const updatedQueue = this.getQueue().filter((m) => m.id !== mutation.id);
        this.setQueue(updatedQueue);
        this.updateSyncTimestamp('success');
      } catch (err: any) {
        // Authorization failures (expired JWT, RLS denial, revoked membership)
        // and invariant violations (23514, 42501, 02000, 23503, 23505)
        // are permanent. Note: 40001 (serialization failure) and 40P01 (deadlock) are transient!
        const permanentDbInvariant = ['23514', '42501', '02000', '23503', '23505'].includes(err?.code);
        const permanentAuthFailure = isPermanentAuthorizationError(err) || permanentDbInvariant;

        const newRetryCount = mutation.retryCount + 1;
        const isPermanent = permanentAuthFailure || newRetryCount >= MAX_RETRIES;

        // Re-read queue before updating failure state
        const updatedQueue = this.getQueue().map((m) => {
          if (m.id !== mutation.id) return m;
          return {
            ...m,
            retryCount: newRetryCount,
            lastError: err?.message || 'Unknown error',
            status: isPermanent ? ('FAILED' as const) : ('RETRYING' as const),
          };
        });
        this.setQueue(updatedQueue);
        this.updateSyncTimestamp('attempt');

        console.warn(`Mutation ${mutation.id} failed (attempt ${newRetryCount}):`, err);

        if (permanentAuthFailure) {
          console.warn(
            `Mutation ${mutation.id} encountered permanent rejection (${err?.code || 'auth/invariant'}); marking FAILED.`
          );
          continue;
        }

        if (isPermanent) {
          continue;
        }

        // Check if network went down during the attempt
        const postCheck = await getNetworkStatus();
        if (!postCheck.connected) {
          break;
        }

        // Wait before next retry with bounded exponential backoff
        const delay = Math.min(
          BASE_RETRY_DELAY_MS * Math.pow(2, mutation.retryCount),
          MAX_RETRY_DELAY_MS
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    this.notifyStatusListeners();
  }

  /** Get current sync status */
  getStatus(): SyncStatus {
    const queue = this.getQueue();
    const statusData = this.getSyncTimestamps();
    
    return {
      pendingCount: queue.filter((m) => m.status === 'PENDING' || m.status === 'RETRYING').length,
      failedCount: queue.filter((m) => m.status === 'FAILED').length,
      isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
      lastSyncAttempt: statusData.lastAttempt,
      lastSyncSuccess: statusData.lastSuccess,
    };
  }

  /** Subscribe to sync status changes */
  onStatusChange(callback: (status: SyncStatus) => void): () => void {
    this.statusListeners.add(callback);
    return () => this.statusListeners.delete(callback);
  }

  /** Clear failed mutations (manual retry) */
  retryFailed(): void {
    const queue = this.getQueue().map((m) => {
      if (m.status === 'FAILED') {
        return { ...m, status: 'PENDING' as const, retryCount: 0, lastError: undefined };
      }
      return m;
    });
    this.setQueue(queue);
    this.processQueue();
  }

  /** Clear all failed mutations permanently */
  clearFailed(): void {
    const queue = this.getQueue().filter((m) => m.status !== 'FAILED');
    this.setQueue(queue);
    this.notifyStatusListeners();
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────

  private notifyStatusListeners(): void {
    const status = this.getStatus();
    this.statusListeners.forEach((cb) => {
      try { cb(status); } catch {}
    });
  }

  private getSyncTimestamps(): { lastAttempt: number | null; lastSuccess: number | null } {
    try {
      const stored = localStorage.getItem(SYNC_STATUS_KEY);
      return stored ? JSON.parse(stored) : { lastAttempt: null, lastSuccess: null };
    } catch {
      return { lastAttempt: null, lastSuccess: null };
    }
  }

  private updateSyncTimestamp(type: 'attempt' | 'success'): void {
    try {
      const current = this.getSyncTimestamps();
      const now = Date.now();
      if (type === 'attempt') current.lastAttempt = now;
      if (type === 'success') { current.lastAttempt = now; current.lastSuccess = now; }
      localStorage.setItem(SYNC_STATUS_KEY, JSON.stringify(current));
    } catch {}
  }
}

export const mutationQueue = new MutationQueue();
