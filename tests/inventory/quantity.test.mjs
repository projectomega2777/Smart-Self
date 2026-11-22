/**
 * Fractional inventory quantity tests.
 *
 * Run with:
 *   node --experimental-strip-types --test tests/inventory/quantity.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStockDelta,
  clampQuantity,
  formatQuantity,
  healthyQuantity,
  normalizeQuantity,
  sumQuantities,
} from '../../src/lib/quantity.ts';

test('adds fractional stock without rounding (required matrix)', () => {
  assert.equal(applyStockDelta(10, 1.5), 11.5);
  assert.equal(applyStockDelta(10, 2.5), 12.5);
  assert.equal(applyStockDelta(12.5, -0.5), 12);
  assert.equal(applyStockDelta(1, 0.25), 1.25);
});

test('integer quantities keep working exactly', () => {
  assert.equal(applyStockDelta(10, 1), 11);
  assert.equal(applyStockDelta(10, -3), 7);
  assert.equal(applyStockDelta(0, 5), 5);
  assert.equal(applyStockDelta(5, -5), 0);
});

test('insufficient stock clamps at zero instead of going negative', () => {
  assert.equal(applyStockDelta(1, -2), 0);
  assert.equal(applyStockDelta(0.5, -1), 0);
  assert.equal(applyStockDelta(0, -1), 0);
  assert.equal(clampQuantity(-4.2), 0);
});

test('no floating point accumulation error', () => {
  let stock = 0;
  for (let i = 0; i < 10; i += 1) {
    stock = applyStockDelta(stock, 0.1);
  }
  assert.equal(stock, 1);
  assert.equal(applyStockDelta(0.1, 0.2), 0.3);
  assert.equal(sumQuantities([0.1, 0.2, 0.3]), 0.6);
});

test('normalizes strings and non-finite input at write boundaries', () => {
  assert.equal(normalizeQuantity('1.5'), 1.5);
  assert.equal(normalizeQuantity('0.25'), 0.25);
  assert.equal(normalizeQuantity(''), 0);
  assert.equal(normalizeQuantity('abc'), 0);
  assert.equal(normalizeQuantity(Number.NaN), 0);
  assert.equal(normalizeQuantity(Number.POSITIVE_INFINITY), 0);
  // More than two decimals rounds to the database scale, never drifts.
  assert.equal(normalizeQuantity(1.006), 1.01);
});

test('formats quantities naturally', () => {
  assert.equal(formatQuantity(2), '2');
  assert.equal(formatQuantity(2.0), '2');
  assert.equal(formatQuantity(1.5), '1.5');
  assert.equal(formatQuantity(0.5), '0.5');
  assert.equal(formatQuantity(0.25), '0.25');
  assert.equal(formatQuantity('12'), '12');
});

test('GRN healthy quantity subtracts damage safely', () => {
  assert.equal(healthyQuantity(5, 0.5), 4.5);
  assert.equal(healthyQuantity(1.25, 0.25), 1);
  assert.equal(healthyQuantity(1, 2), 0);
  assert.equal(healthyQuantity('2.5', '0.5'), 2);
});

test('ledger movements always balance the inventory balance', () => {
  const openingStock = 10;
  const movements = [1.5, 2.5, -0.5, 0.25];

  let balance = openingStock;
  for (const movement of movements) {
    balance = applyStockDelta(balance, movement);
  }

  const ledgerNet = sumQuantities(movements);
  assert.equal(balance, 13.75);
  assert.equal(sumQuantities([openingStock, ledgerNet]), balance);
});

test('fractional GRN receipt: received 2.5 with 0.25 damaged adds 2.25', () => {
  const ordered = 10;
  const previouslyReceived = 0;
  const received = 2.5;
  const damaged = 0.25;

  const healthy = healthyQuantity(received, damaged);
  const nextReceived = normalizeQuantity(previouslyReceived + received);
  const nextStock = applyStockDelta(ordered, healthy);

  assert.equal(healthy, 2.25);
  assert.equal(nextReceived, 2.5);
  assert.equal(nextStock, 12.25);
});
