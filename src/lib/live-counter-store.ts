import type { BillingStockMatch } from './voice/billing-command.ts';
import { createUuid } from './uuid.ts';
import { roundHalfAwayFromZero } from './currency.ts';

export interface LiveCounterItem {
  id: string;
  itemId: string;
  name: string;
  quantity: number;
  unit: string;
  quantityBase: number;
  unitPrice: number;
  total: number;
  addedAt: number;
  matchReason?: string;
}

export interface LiveCustomerSlot {
  id: string;
  index: number; // 1-based: 1, 2, 3...
  label: string;
  items: LiveCounterItem[];
  updatedAt: number;
}

export interface LiveCounterState {
  activeSlotIndex: number;
  slots: LiveCustomerSlot[];
}

const STORAGE_KEY = 'smartself_live_counter_v1';
const CHANNEL_NAME = 'smartself-live-counter';
const MAX_SLOTS = 8;

function makeSlot(index: number): LiveCustomerSlot {
  return {
    id: `customer-${index}`,
    index,
    label: `Customer ${index}`,
    items: [],
    updatedAt: Date.now(),
  };
}

export function createInitialLiveCounterState(): LiveCounterState {
  return {
    activeSlotIndex: 1,
    slots: [makeSlot(1), makeSlot(2)],
  };
}

export function loadLiveCounterState(): LiveCounterState {
  if (typeof window === 'undefined') {
    return createInitialLiveCounterState();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialLiveCounterState();
    const parsed = JSON.parse(raw) as LiveCounterState;
    if (!parsed || !Array.isArray(parsed.slots) || parsed.slots.length === 0) {
      return createInitialLiveCounterState();
    }
    return {
      activeSlotIndex:
        typeof parsed.activeSlotIndex === 'number' && parsed.activeSlotIndex >= 1
          ? parsed.activeSlotIndex
          : 1,
      slots: parsed.slots,
    };
  } catch {
    return createInitialLiveCounterState();
  }
}

let sharedChannel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!sharedChannel) {
    sharedChannel = new BroadcastChannel(CHANNEL_NAME);
  }
  return sharedChannel;
}

export function saveLiveCounterState(state: LiveCounterState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
  try {
    getChannel()?.postMessage({ type: 'state_updated', state });
  } catch {
    // Ignore broadcast errors
  }
}

export function subscribeLiveCounter(
  onUpdate: (next: LiveCounterState) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const ch = getChannel();
  const handleChannel = (event: MessageEvent) => {
    if (event.data?.type === 'state_updated' && event.data?.state) {
      onUpdate(event.data.state as LiveCounterState);
    }
  };
  ch?.addEventListener('message', handleChannel);

  const handleStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      onUpdate(loadLiveCounterState());
    }
  };
  window.addEventListener('storage', handleStorage);

  return () => {
    ch?.removeEventListener('message', handleChannel);
    window.removeEventListener('storage', handleStorage);
  };
}

export function ensureCustomerSlot(
  state: LiveCounterState,
  slotIndex: number
): LiveCounterState {
  const clamped = Math.max(1, Math.min(MAX_SLOTS, slotIndex));
  const exists = state.slots.some((s) => s.index === clamped);
  if (exists) {
    return { ...state, activeSlotIndex: clamped };
  }
  const nextSlots = [...state.slots];
  const maxExisting = nextSlots.reduce((acc, s) => Math.max(acc, s.index), 0);
  for (let i = maxExisting + 1; i <= clamped; i += 1) {
    nextSlots.push(makeSlot(i));
  }
  return {
    activeSlotIndex: clamped,
    slots: nextSlots,
  };
}

export function createNextCustomerSlot(
  state: LiveCounterState,
  forceNew = false
): LiveCounterState {
  if (!forceNew) {
    // Prefer an empty existing slot != activeSlotIndex, otherwise add a new slot
    const emptyAfter = state.slots.find(
      (s) => s.index !== state.activeSlotIndex && s.items.length === 0
    );
    if (emptyAfter) {
      return { ...state, activeSlotIndex: emptyAfter.index };
    }
  }
  if (state.slots.length < MAX_SLOTS) {
    const nextIdx =
      state.slots.reduce((acc, s) => Math.max(acc, s.index), 0) + 1;
    return {
      activeSlotIndex: nextIdx,
      slots: [...state.slots, makeSlot(nextIdx)],
    };
  }
  return state;
}

export function addMatchToCustomerSlot(
  state: LiveCounterState,
  slotIndex: number,
  match: BillingStockMatch
): LiveCounterState {
  const ensured = ensureCustomerSlot(state, slotIndex);
  const unitPrice = roundHalfAwayFromZero(match.item.selling_price ?? 0);
  const now = Date.now();

  const nextSlots = ensured.slots.map((slot) => {
    if (slot.index !== ensured.activeSlotIndex) return slot;

    const existingIdx = slot.items.findIndex(
      (li) => li.itemId === match.item.id && li.unit === match.unit
    );

    if (existingIdx >= 0) {
      const updatedItems = slot.items.map((li, idx) => {
        if (idx !== existingIdx) return li;
        const nextQty = Math.round((li.quantity + match.quantity) * 1000) / 1000;
        const nextBase =
          Math.round((li.quantityBase + match.quantityBase) * 1000) / 1000;
        return {
          ...li,
          quantity: nextQty,
          quantityBase: nextBase,
          total: roundHalfAwayFromZero(nextQty * li.unitPrice),
          addedAt: now,
          matchReason: match.matchReason,
        };
      });
      return { ...slot, items: updatedItems, updatedAt: now };
    }

    const newItem: LiveCounterItem = {
      id: createUuid(),
      itemId: match.item.id,
      name: match.item.name,
      quantity: match.quantity,
      unit: match.unit,
      quantityBase: match.quantityBase,
      unitPrice,
      total: roundHalfAwayFromZero(match.quantity * unitPrice),
      addedAt: now,
      matchReason: match.matchReason,
    };

    return {
      ...slot,
      items: [...slot.items, newItem],
      updatedAt: now,
    };
  });

  return {
    ...ensured,
    slots: nextSlots,
  };
}

export function updateSlotItemQuantity(
  state: LiveCounterState,
  slotIndex: number,
  lineId: string,
  delta: number
): LiveCounterState {
  const nextSlots = state.slots.map((slot) => {
    if (slot.index !== slotIndex) return slot;
    const updatedItems = slot.items
      .map((li) => {
        if (li.id !== lineId) return li;
        const nextQty = Math.round((li.quantity + delta) * 1000) / 1000;
        if (nextQty <= 0) return null;
        const factor = li.quantity > 0 ? li.quantityBase / li.quantity : 1;
        return {
          ...li,
          quantity: nextQty,
          quantityBase: Math.round(nextQty * factor * 1000) / 1000,
          total: roundHalfAwayFromZero(nextQty * li.unitPrice),
        };
      })
      .filter((x): x is LiveCounterItem => x !== null);
    return { ...slot, items: updatedItems, updatedAt: Date.now() };
  });

  return { ...state, slots: nextSlots };
}

export function removeSlotItem(
  state: LiveCounterState,
  slotIndex: number,
  lineId: string
): LiveCounterState {
  const nextSlots = state.slots.map((slot) => {
    if (slot.index !== slotIndex) return slot;
    return {
      ...slot,
      items: slot.items.filter((li) => li.id !== lineId),
      updatedAt: Date.now(),
    };
  });
  return { ...state, slots: nextSlots };
}

export function clearCustomerSlot(
  state: LiveCounterState,
  slotIndex: number
): LiveCounterState {
  const nextSlots = state.slots.map((slot) =>
    slot.index === slotIndex
      ? { ...slot, items: [], updatedAt: Date.now() }
      : slot
  );
  return { ...state, slots: nextSlots };
}

/**
 * Remove only the lines that were actually billed. When the billing modal
 * skips a row (missing item or invalid unit), that row must stay on the
 * customer's live-counter card so it is not silently lost.
 */
export function removeBilledItemsFromSlot(
  state: LiveCounterState,
  slotIndex: number,
  billedKeys: ReadonlySet<string>
): LiveCounterState {
  if (billedKeys.size === 0) return state;
  const nextSlots = state.slots.map((slot) => {
    if (slot.index !== slotIndex) return slot;
    const remaining = slot.items.filter(
      (li) => !billedKeys.has(`${li.itemId}|${li.unit}`)
    );
    if (remaining.length === slot.items.length) return slot;
    return { ...slot, items: remaining, updatedAt: Date.now() };
  });
  return { ...state, slots: nextSlots };
}
