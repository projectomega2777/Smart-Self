/**
 * Live Counter → BillingModal handoff regressions.
 *
 * Covers:
 *   - package stock billed in pieces (2 pcs of a 12-pc pack) must price and
 *     deduct instead of throwing a 3-decimal precision error;
 *   - genuinely ambiguous package configurations still fail closed;
 *   - only the lines actually billed are removed from a customer card, so a
 *     skipped row is never silently dropped.
 *
 * Run with:
 *   node --experimental-strip-types --test tests/inventory/live-counter-billing.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { PricingEngine } from '../../src/lib/pricing-engine.ts';
import { removeBilledItemsFromSlot } from '../../src/lib/live-counter-store.ts';

const storeId = '22222222-2222-4222-8222-222222222222';

function packItem(overrides = {}) {
  return {
    id: 'item-pack',
    store_id: storeId,
    name: 'Bisleri 1L',
    category: 'Beverages',
    current_stock: 10,
    min_stock_threshold: 2,
    unit: 'pack',
    base_unit: 'pcs',
    pack_size_base: 12,
    stock_unit_factor: 12,
    purchase_unit: 'pack',
    purchase_unit_factor: 12,
    sale_unit: 'pcs',
    sale_unit_factor: 1,
    current_stock_base: 120,
    cost_price: 15,
    selling_price: 20,
    ...overrides,
  };
}

function slotState(items) {
  return {
    activeSlotIndex: 1,
    slots: [
      { id: 'customer-1', index: 1, label: 'Customer 1', items, updatedAt: 1 },
      { id: 'customer-2', index: 2, label: 'Customer 2', items: [], updatedAt: 1 },
    ],
  };
}

function line(overrides) {
  return {
    id: 'li-1',
    itemId: 'item-pack',
    name: 'Bisleri 1L',
    quantity: 1,
    unit: 'pcs',
    quantityBase: 1,
    unitPrice: 20,
    total: 20,
    addedAt: 1,
    ...overrides,
  };
}

test('prices 2 pcs of a 12-pc pack without a stock-precision abort', () => {
  const result = PricingEngine.evaluateLinePrice(2, 'pcs', packItem(), {
    userRole: 'owner',
  });

  assert.equal(result.quantityBase, 2);
  assert.equal(result.total, 40);
  // 2 / 12 = 0.1666… is rounded for the display/legacy stock field only.
  assert.equal(result.stockDelta, 0.167);
  assert.equal(result.stockUnit, 'pack');
  assert.equal(result.stockUnitFactor, 12);
});

test('still rejects a package stock unit with no pack size', () => {
  const item = packItem({
    pack_size_base: undefined,
    stock_unit_factor: undefined,
    purchase_unit_factor: undefined,
    sale_unit_factor: undefined,
    current_stock_base: 10,
  });

  assert.throws(
    () => PricingEngine.evaluateLinePrice(1, 'pcs', item, { userRole: 'owner' }),
    /pack size/i
  );
});

test('removes only the billed item/unit pair from the customer card', () => {
  const state = slotState([
    line({ id: 'li-1', itemId: 'item-a', unit: 'pcs' }),
    line({ id: 'li-2', itemId: 'item-ghost', unit: 'pcs', quantity: 2, total: 40 }),
  ]);

  const next = removeBilledItemsFromSlot(
    state,
    1,
    new Set(['item-a|pcs'])
  );

  assert.deepEqual(
    next.slots[0].items.map((li) => li.itemId),
    ['item-ghost']
  );
  assert.equal(next.slots[0].items[0].quantity, 2);
  assert.deepEqual(next.slots[1], state.slots[1]);
});

test('keeps same item billed under a different unit', () => {
  const state = slotState([
    line({ id: 'li-1', itemId: 'item-a', unit: 'pcs' }),
    line({ id: 'li-2', itemId: 'item-a', unit: 'pack', quantity: 1 }),
  ]);

  const next = removeBilledItemsFromSlot(
    state,
    1,
    new Set(['item-a|pcs'])
  );

  assert.deepEqual(
    next.slots[0].items.map((li) => li.unit),
    ['pack']
  );
});

test('is a no-op when no billed keys are supplied', () => {
  const state = slotState([line({})]);
  assert.equal(removeBilledItemsFromSlot(state, 1, new Set()), state);
});
