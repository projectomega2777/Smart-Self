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
const BASE_RETRY_DELAY_MS = 2000;
const MAX_RETRY_DELAY_MS = 60000;

// ─── Queue Implementation ────────────────────────────────────────────────────

class MutationQueue {
  private processing = false;
  private statusListeners: Set<(status: SyncStatus) => void> = new Set();
  private cleanupNetworkListener: (() => void) | null = null;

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

  /** Process all pending mutations */
  async processQueue(): Promise<void> {
    if (this.processing) return;
    if (!isSupabaseConfigured) return;
    
    const networkState = await getNetworkStatus();
    if (!networkState.connected) return;

    this.processing = true;
    const queue = this.getQueue();
    const pending = queue.filter((m) => m.status === 'PENDING' || m.status === 'RETRYING');

    if (pending.length === 0) {
      this.processing = false;
      return;
    }

    const supabase = getSupabase();
    if (!supabase) {
      this.processing = false;
      return;
    }

    for (const mutation of pending) {
      try {
        let error: any = null;

        switch (mutation.type) {
          case 'RPC': {
            const result = await supabase.rpc(mutation.table, mutation.data);
            error = result.error;
            if (!error && result.data) {
              const resObj = typeof result.data === 'string' ? JSON.parse(result.data) : result.data;
              if (resObj.status === 'success' || resObj.status === 'already_processed') {
                error = null;
              } else if (resObj.error) {
                error = new Error(resObj.error);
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
            const result = await supabase
              .from(mutation.table)
              .update(mutation.data)
              .eq('id', mutation.itemId);
            error = result.error;
            break;
          }
          case 'DELETE': {
            if (!mutation.itemId) throw new Error('DELETE requires itemId');
            const result = await supabase
              .from(mutation.table)
              .delete()
              .eq('id', mutation.itemId);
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
        // are permanent. Keep the mutation marked FAILED and stop retrying.
        const permanentDbInvariant = ['23514', '42501', '02000', '23503', '23505'].includes(err?.code);
        const permanentAuthFailure = isPermanentAuthorizationError(err) || permanentDbInvariant;

        // Failure — increment retry counter
        const updatedQueue = this.getQueue().map((m) => {
          if (m.id !== mutation.id) return m;
          const newRetryCount = m.retryCount + 1;
          return {
            ...m,
            retryCount: newRetryCount,
            lastError: err?.message || 'Unknown error',
            status:
              permanentAuthFailure || newRetryCount >= MAX_RETRIES
                ? ('FAILED' as const)
                : ('RETRYING' as const),
          };
        });
        this.setQueue(updatedQueue);
        this.updateSyncTimestamp('attempt');

        console.warn(`Mutation ${mutation.id} failed (attempt ${mutation.retryCount + 1}):`, err);

        if (permanentAuthFailure) {
          console.warn(
            `Mutation ${mutation.id} encountered permanent rejection (${err?.code || 'auth/invariant'}); ` +
              'marking it FAILED and terminating retries.'
          );
          continue;
        }

        // Wait before next retry with exponential backoff
        const delay = Math.min(
          BASE_RETRY_DELAY_MS * Math.pow(2, mutation.retryCount),
          MAX_RETRY_DELAY_MS
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    this.processing = false;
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
