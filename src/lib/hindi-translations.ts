/**
 * Store-scoped Hindi item name translations (`itemId -> Devanagari name`).
 * Persisted in `localStorage` so photo-extracted items automatically store and
 * display their Hindi translation without altering the Supabase table schema.
 */

const STORAGE_KEY_PREFIX = 'kirana_item_name_hi_';

function getStorageKey(storeId: string): string {
  return `${STORAGE_KEY_PREFIX}${storeId}`;
}

export function getHindiItemNames(storeId: string): Record<string, string> {
  if (typeof window === 'undefined' || !storeId) return {};
  try {
    const raw = window.localStorage.getItem(getStorageKey(storeId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.trim().length > 0) {
        result[k] = v.trim();
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function getHindiItemName(storeId: string, itemId: string): string | undefined {
  if (!storeId || !itemId) return undefined;
  return getHindiItemNames(storeId)[itemId];
}

export function saveHindiItemName(storeId: string, itemId: string, nameHi: string): void {
  if (typeof window === 'undefined' || !storeId || !itemId) return;
  const trimmed = nameHi.trim();
  if (!trimmed) return;

  try {
    const existing = getHindiItemNames(storeId);
    existing[itemId] = trimmed;
    window.localStorage.setItem(getStorageKey(storeId), JSON.stringify(existing));
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}
