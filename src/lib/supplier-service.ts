/**
 * Supplier Service
 *
 * Handles all supplier CRUD operations with Supabase as the source of truth
 * and localStorage as an offline cache. Follows the same pattern as
 * StorageService for inventory items.
 */

import { getSupabase, isSupabaseConfigured } from './supabase';
import { Supplier } from './types';
import { createUuid } from './uuid';
import { mutationQueue } from './mutation-queue';

const STORAGE_KEY = 'kirana_assist_suppliers';
const isClient = typeof window !== 'undefined';

/** Fields sent to Supabase (excludes joined/local-only fields). */
function toDatabaseRow(supplier: Supplier): Record<string, unknown> {
  return {
    id: supplier.id,
    store_id: supplier.store_id,
    name: supplier.name.trim(),
    contact_person: supplier.contact_person?.trim() || null,
    phone: supplier.phone?.trim() || null,
    email: supplier.email?.trim() || null,
    address: supplier.address?.trim() || null,
    gst_number: supplier.gst_number?.trim() || null,
    categories: supplier.categories || [],
    payment_terms: supplier.payment_terms?.trim() || null,
    notes: supplier.notes?.trim() || null,
    is_active: supplier.is_active,
    created_at: supplier.created_at,
    updated_at: supplier.updated_at,
  };
}

function sanitize(
  input: Partial<Supplier> & { name: string; store_id: string }
): Supplier {
  const now = new Date().toISOString();
  return {
    id: input.id || createUuid(),
    store_id: input.store_id,
    name: (input.name || '').trim(),
    contact_person: input.contact_person?.trim() || undefined,
    phone: input.phone?.trim() || undefined,
    email: input.email?.trim() || undefined,
    address: input.address?.trim() || undefined,
    gst_number: input.gst_number?.trim() || undefined,
    categories: input.categories || [],
    payment_terms: input.payment_terms?.trim() || undefined,
    notes: input.notes?.trim() || undefined,
    is_active: input.is_active ?? true,
    created_at: input.created_at || now,
    updated_at: now,
  };
}

// ─── Local cache helpers ─────────────────────────────────────────────────────

function getLocalSuppliers(): Supplier[] {
  if (!isClient) return [];
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // corrupt data
  }
  return [];
}

function setLocalSuppliers(suppliers: Supplier[]): void {
  if (!isClient) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(suppliers));
  } catch (e) {
    console.error('Failed to persist suppliers cache:', e);
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

export class SupplierService {
  /**
   * Fetch suppliers for the given store. Cloud is authoritative when
   * available; falls back to local cache when offline.
   */
  static async getSuppliers(storeId: string): Promise<Supplier[]> {
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { data, error } = await supabase
            .from('suppliers')
            .select('*')
            .eq('store_id', storeId)
            .order('name', { ascending: true });

          if (!error && Array.isArray(data)) {
            setLocalSuppliers(data as Supplier[]);
            return data as Supplier[];
          }

          if (error) {
            console.warn(
              'Supabase fetch suppliers failed, using local cache:',
              error.message
            );
          }
        }
      } catch (err) {
        console.warn('Supabase fetch suppliers error, using local cache:', err);
      }
    }

    return getLocalSuppliers().filter((s) => s.store_id === storeId);
  }

  /**
   * Get cached suppliers synchronously (for SSR / initial render).
   */
  static getLocalSuppliers(storeId?: string): Supplier[] {
    const all = getLocalSuppliers();
    return storeId ? all.filter((s) => s.store_id === storeId) : all;
  }

  /**
   * Create a new supplier.
   */
  static async addSupplier(
    input: Partial<Supplier> & { name: string; store_id: string }
  ): Promise<Supplier> {
    const supplier = sanitize(input);

    // Update local cache immediately
    const cached = getLocalSuppliers();
    setLocalSuppliers([supplier, ...cached]);

    // Persist to cloud
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { error } = await supabase
            .from('suppliers')
            .insert([toDatabaseRow(supplier)]);
          if (error) {
            console.warn('Supabase insert supplier failed, enqueuing:', error.message);
            mutationQueue.enqueue('INSERT', 'suppliers', toDatabaseRow(supplier), supplier.id);
          }
        }
      } catch (e) {
        console.warn('Supabase insert supplier error, enqueuing:', e);
        mutationQueue.enqueue('INSERT', 'suppliers', toDatabaseRow(supplier), supplier.id);
      }
    }

    return supplier;
  }

  /**
   * Update an existing supplier.
   */
  static async updateSupplier(supplier: Supplier): Promise<Supplier> {
    const updated: Supplier = {
      ...sanitize({ ...supplier, store_id: supplier.store_id }),
      id: supplier.id,
      created_at: supplier.created_at,
      updated_at: new Date().toISOString(),
    };

    // Update local cache
    const cached = getLocalSuppliers();
    const idx = cached.findIndex((s) => s.id === updated.id);
    if (idx !== -1) {
      cached[idx] = updated;
    } else {
      cached.push(updated);
    }
    setLocalSuppliers([...cached]);

    // Persist to cloud
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const row = toDatabaseRow(updated);
          delete row.id;
          delete row.created_at;
          const { error } = await supabase
            .from('suppliers')
            .update(row)
            .eq('id', supplier.id);
          if (error) {
            console.warn('Supabase update supplier failed, enqueuing:', error.message);
            mutationQueue.enqueue('UPDATE', 'suppliers', row, supplier.id);
          }
        }
      } catch (e) {
        console.warn('Supabase update supplier error, enqueuing:', e);
        const row = toDatabaseRow(updated);
        delete row.id;
        delete row.created_at;
        mutationQueue.enqueue('UPDATE', 'suppliers', row, supplier.id);
      }
    }

    return updated;
  }

  /**
   * Delete a supplier (owner only — enforced by RLS).
   */
  static async deleteSupplier(supplierId: string, storeId?: string): Promise<boolean> {
    const cached = getLocalSuppliers();
    const target = cached.find((s) => s.id === supplierId);
    const resolvedStoreId = storeId || target?.store_id;
    const filtered = cached.filter((s) => s.id !== supplierId);
    setLocalSuppliers(filtered);

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          let query = supabase.from('suppliers').delete().eq('id', supplierId);
          if (resolvedStoreId) {
            query = query.eq('store_id', resolvedStoreId);
          }
          const { error } = await query;
          if (error) {
            console.warn('Supabase delete supplier failed, enqueuing:', error.message);
            mutationQueue.enqueue('DELETE', 'suppliers', {}, supplierId);
          }
        }
      } catch (e) {
        console.warn('Supabase delete supplier error, enqueuing:', e);
        mutationQueue.enqueue('DELETE', 'suppliers', {}, supplierId);
      }
    }

    return true;
  }
}
