/**
 * Store-scoped learned voice aliases (`normalizedQuery -> itemId`).
 * Persisted in `localStorage` so when a shopkeeper picks an alternative match
 * from "Other matches", future utterances of that query prefer that item.
 */

const STORAGE_KEY_PREFIX = 'kirana_voice_aliases_';

function normalizeAliasQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

function getStorageKey(storeId: string): string {
  return `${STORAGE_KEY_PREFIX}${storeId}`;
}

/**
 * Return the saved `normalizedQuery -> itemId` map for the given store.
 * SSR-safe and resilient to storage errors or malformed JSON.
 */
export function getLearnedVoiceAliases(storeId: string): Record<string, string> {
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
      if (typeof v === 'string' && v.length > 0) {
        result[normalizeAliasQuery(k)] = v;
      }
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * Save a learned mapping from `query` to `itemId` for the given store.
 * SSR-safe and resilient to storage errors.
 */
export function saveLearnedVoiceAlias(
  storeId: string,
  query: string,
  itemId: string
): void {
  if (typeof window === 'undefined' || !storeId || !itemId) return;
  const normalizedQuery = normalizeAliasQuery(query);
  if (!normalizedQuery) return;

  try {
    const existing = getLearnedVoiceAliases(storeId);
    existing[normalizedQuery] = itemId;
    window.localStorage.setItem(getStorageKey(storeId), JSON.stringify(existing));
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}
