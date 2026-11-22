import type { InventoryItem } from './types.ts';

export type DuplicateReason = 'barcode' | 'name';

export interface DuplicateMatch {
  item: InventoryItem;
  reason: DuplicateReason;
}

export interface DuplicateCandidate {
  id?: string;
  store_id?: string;
  name?: string;
  barcode?: string;
}

export function normalizeBarcode(value?: string | null): string {
  return (value ?? '').replace(/\s+/g, '').trim().toLowerCase();
}

export function normalizeProductName(value?: string | null): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Finds an existing inventory row that represents the same physical product.
 *
 * Barcode is the strongest signal. An exact normalized name in the same store
 * is also treated as a duplicate so a user cannot accidentally create two
 * stock rows for the same product. Different stores may legitimately stock the
 * same product, so `store_id` scopes the check when provided.
 */
export function findDuplicateItem(
  items: InventoryItem[],
  candidate: DuplicateCandidate
): DuplicateMatch | null {
  const barcode = normalizeBarcode(candidate.barcode);
  const name = normalizeProductName(candidate.name);
  const storeId = candidate.store_id;

  const scoped = items.filter(
    (item) => item.id !== candidate.id && (!storeId || item.store_id === storeId)
  );

  if (barcode) {
    const barcodeMatch = scoped.find(
      (item) => normalizeBarcode(item.barcode) === barcode
    );
    if (barcodeMatch) return { item: barcodeMatch, reason: 'barcode' };
  }

  if (name) {
    const nameMatch = scoped.find(
      (item) => normalizeProductName(item.name) === name
    );
    if (nameMatch) return { item: nameMatch, reason: 'name' };
  }

  return null;
}

/**
 * Error thrown by the storage layer when a write would create a duplicate.
 * The existing row is attached so callers can open it instead of creating a
 * second record.
 */
export class InventoryDuplicateError extends Error {
  readonly code = 'DUPLICATE_INVENTORY_ITEM';
  readonly existingItem: InventoryItem;
  readonly reason: DuplicateReason;

  constructor(existingItem: InventoryItem, reason: DuplicateReason) {
    super(`Duplicate inventory item: ${existingItem.name}`);
    this.name = 'InventoryDuplicateError';
    this.existingItem = existingItem;
    this.reason = reason;
  }
}

export function isInventoryDuplicateError(
  error: unknown
): error is InventoryDuplicateError {
  return error instanceof InventoryDuplicateError;
}
