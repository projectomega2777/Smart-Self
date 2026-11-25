/**
 * inr-arithmetic-regression.test.mjs
 *
 * KiranaAssist — Phase 4.4.1.3 INR Financial Arithmetic & Integrity Regression Suite
 *
 * Exhaustive regression tests for Remediation A:
 * - Canonical monetary representation (integer paise)
 * - Deterministic BigInt decimal parsing & Commercial Round Half Away From Zero
 *   matching PostgreSQL ROUND(numeric, 2)
 * - Midpoint rounding cases: 1.005, -1.005, 0.005, -0.005, 2.675, -2.675, 1.015, 1.025, 1.035
 * - Zero and negative-zero normalization
 * - Large safe amounts & RangeError on unsafe integer / exponent overflow (e.g., 1e308)
 * - Rejection of invalid numeric strings, NaN, Infinity, null, undefined
 * - Multiplication midpoint cases, line-item totals, discounts, taxes, negative adjustments
 * - Integration in PricingEngine and SalesService (no Math.round(...*100)/100 bypasses)
 * - Direct parity verification against PostgreSQL ROUND(numeric, 2) via PGlite
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import {
  CURRENCY_CODE,
  CURRENCY_SYMBOL,
  DEFAULT_CURRENCY_LOCALE,
  roundHalfAwayFromZero,
  formatINR,
  formatCurrency,
  formatPaise,
  toPaise,
  fromPaise,
  addMoney,
  subtractMoney,
  sumMoney,
  sumPaise,
  multiplyMoney,
  multiplyPaiseByDecimal,
  scalePaiseByRatio,
  calculateLineTotalPaise,
  calculateLineTotalRupees,
} from '../../src/lib/currency.ts';
import { PricingEngine } from '../../src/lib/pricing-engine.ts';

test('INR Financial Arithmetic & Integrity Regression Suite (Remediation A)', async (t) => {
  await t.test('1. Constants & Configuration Integrity', () => {
    assert.equal(CURRENCY_CODE, 'INR');
    assert.equal(CURRENCY_SYMBOL, '₹');
    assert.equal(DEFAULT_CURRENCY_LOCALE, 'en-IN');
  });

  await t.test('2. Boundary Values & Canonical INR Presentation', () => {
    assert.equal(formatINR(0.01), '₹0.01');
    assert.equal(toPaise(0.01), 1);
    assert.equal(fromPaise(1), 0.01);

    assert.equal(formatINR(0.05), '₹0.05');
    assert.equal(toPaise(0.05), 5);
    assert.equal(fromPaise(5), 0.05);

    assert.equal(formatINR(100.0), '₹100.00');
    assert.equal(toPaise(100.0), 10000);
    assert.equal(fromPaise(10000), 100.0);

    assert.equal(formatINR(125000), '₹1,25,000.00');
    assert.equal(toPaise(125000), 12500000);
    assert.equal(fromPaise(12500000), 125000);

    assert.equal(formatINR(1234567.89), '₹12,34,567.89');
    assert.equal(toPaise(1234567.89), 123456789);
    assert.equal(fromPaise(123456789), 1234567.89);

    assert.equal(formatCurrency(1234567.89), '₹12,34,567.89');
    assert.equal(formatPaise(123456789), '₹12,34,567.89');
  });

  await t.test('3. Elimination of IEEE 754 Floating-Point Drift', () => {
    const floatDrift = 0.1 + 0.2;
    assert.notEqual(floatDrift, 0.3);

    const sumP = toPaise(0.1) + toPaise(0.2);
    assert.equal(sumP, 30);
    assert.equal(fromPaise(sumP), 0.3);
    assert.equal(addMoney(0.1, 0.2), 0.3);
    assert.equal(sumMoney([0.1, 0.2]), 0.3);
    assert.equal(formatINR(addMoney(0.1, 0.2)), '₹0.30');

    let accumulated = 0;
    for (let i = 0; i < 10; i++) {
      accumulated = addMoney(accumulated, 0.1);
    }
    assert.equal(accumulated, 1.0);
    assert.equal(toPaise(accumulated), 100);

    let subtracted = 1.0;
    for (let i = 0; i < 10; i++) {
      subtracted = subtractMoney(subtracted, 0.1);
    }
    assert.equal(subtracted, 0.0);
    assert.equal(toPaise(subtracted), 0);
  });

  await t.test('4. Commercial Round Half Away From Zero & PostgreSQL ROUND(numeric, 2) Parity', async () => {
    const midpointCases = [
      [1.005, 101, '1.01'],
      [-1.005, -101, '-1.01'],
      [0.005, 1, '0.01'],
      [-0.005, -1, '-0.01'],
      [2.675, 268, '2.68'],
      [-2.675, -268, '-2.68'],
      [1.015, 102, '1.02'],
      [1.025, 103, '1.03'],
      [1.035, 104, '1.04'],
      [10.004, 1000, '10.00'],
      [10.005, 1001, '10.01'],
      [10.006, 1001, '10.01'],
      [-10.005, -1001, '-10.01'],
      [0, 0, '0.00'],
    ];

    const db = new PGlite();
    try {
      for (const [val, expectedPaise, expectedPgText] of midpointCases) {
        assert.equal(toPaise(val), expectedPaise, `toPaise(${val}) failed`);
        assert.equal(toPaise(String(val)), expectedPaise, `toPaise("${val}") failed`);
        const pgRes = await db.query(`SELECT ROUND($1::numeric, 2)::text AS rounded`, [String(val)]);
        assert.equal(pgRes.rows[0].rounded, expectedPgText, `PostgreSQL parity mismatch for ${val}`);
        assert.equal(
          fromPaise(toPaise(val)).toFixed(2),
          Number(pgRes.rows[0].rounded).toFixed(2),
          `Client vs PostgreSQL mismatch for ${val}`
        );
      }
    } finally {
      await db.close();
    }

    assert.equal(roundHalfAwayFromZero(0.5), 1);
    assert.equal(roundHalfAwayFromZero(-0.5), -1);
    assert.equal(roundHalfAwayFromZero(1.5), 2);
    assert.equal(roundHalfAwayFromZero(-1.5), -2);
  });

  await t.test('5. Zero and Negative-Zero Normalization', () => {
    assert.ok(Object.is(roundHalfAwayFromZero(-0.1), 0));
    assert.ok(Object.is(roundHalfAwayFromZero(-0), 0));
    assert.ok(Object.is(toPaise(-0), 0));
    assert.ok(Object.is(toPaise('-0.001'), 0));
    assert.ok(Object.is(fromPaise(0), 0));
    assert.ok(Object.is(multiplyMoney(-0.01, 0.1), 0));
    assert.ok(Object.is(multiplyMoney(10, -0), 0));
    assert.equal(formatINR(-0), '₹0.00');
  });

  await t.test('6. Multiplication Midpoints, Discounts, Taxes, and Negative Adjustments', () => {
    // Multiplication midpoints
    assert.equal(multiplyMoney(1.005, 1), 1.01);
    assert.equal(multiplyMoney(-1.005, 1), -1.01);
    assert.equal(multiplyMoney(1.0, 1.005), 1.01);
    assert.equal(multiplyMoney(1.0, -1.005), -1.01);
    assert.equal(multiplyMoney(1.0, 1.015), 1.02);
    assert.equal(multiplyMoney(1.0, 1.025), 1.03);
    assert.equal(multiplyMoney(1.0, 1.035), 1.04);
    assert.equal(multiplyMoney(1.0, 2.675), 2.68);
    assert.equal(multiplyMoney(-1.0, 2.675), -2.68);
    assert.equal(multiplyPaiseByDecimal(100, 1.005), 101);
    assert.equal(multiplyPaiseByDecimal(-100, 1.005), -101);
    assert.equal(multiplyMoney(10.25, 3), 30.75);
    assert.equal(multiplyMoney(15.99, 2), 31.98);
    assert.equal(multiplyMoney(33.33, 3), 99.99);
    assert.equal(multiplyMoney(10.0, 0.175), 1.75);

    // Tax & discount calculations (e.g., 5% and 18% GST)
    assert.equal(multiplyMoney(10.1, 0.05), 0.51); // 1010 * 0.05 = 50.5 -> 51 paise
    assert.equal(multiplyMoney(10.05, 0.05), 0.5); // 1005 * 0.05 = 50.25 -> 50 paise
    assert.equal(multiplyMoney(55.55, 0.05), 2.78); // 5555 * 0.05 = 277.75 -> 278 paise
    assert.equal(addMoney(55.55, multiplyMoney(55.55, 0.05)), 58.33);

    // Negative adjustments (refunds / credit notes)
    assert.equal(addMoney(100.0, -1.005), 98.99);
    assert.equal(subtractMoney(0, 1.005), -1.01);
    assert.equal(sumMoney([10.0, -1.005, 0.005]), 9.0);
  });

  await t.test('7. Line-Item Totals & PricingEngine Integration', () => {
    assert.equal(calculateLineTotalPaise(1, 1.005, 0), 101);
    assert.equal(calculateLineTotalPaise(1.005, 1.0, 0), 101);
    assert.equal(calculateLineTotalPaise(1, 1.015, 0), 102);
    assert.equal(calculateLineTotalPaise(1.025, 1, 0), 103);
    assert.equal(calculateLineTotalPaise(1.035, 1, 0), 104);
    assert.equal(calculateLineTotalPaise(1, 2.675, 0), 268);

    const totalPaise1 = calculateLineTotalPaise(3, 10.25, 0);
    assert.equal(totalPaise1, 3075);
    assert.equal(calculateLineTotalRupees(3, 10.25, 0), 30.75);

    const totalPaise2 = calculateLineTotalPaise(2, 50.0, 5.0);
    assert.equal(totalPaise2, 9500);
    assert.equal(calculateLineTotalRupees(2, 50.0, 5.0), 95.0);

    const totalPaise3 = calculateLineTotalPaise(1.75, 65.5, 0);
    assert.equal(totalPaise3, 11463);
    assert.equal(calculateLineTotalRupees(1.75, 65.5, 0), 114.63);

    const totalPaise4 = calculateLineTotalPaise(1, 10.0, 15.0);
    assert.equal(totalPaise4, 0);

    // PricingEngine integration on midpoint price and fractional quantity
    const midpointItem = {
      id: 'item-mid-1',
      store_id: 'store-1',
      name: 'Midpoint Sugar',
      category: 'Staples',
      current_stock: 50,
      current_stock_base: 50000,
      min_stock_threshold: 5,
      unit: 'kg',
      base_unit: 'g',
      stock_unit_factor: 1000,
      sale_unit: 'kg',
      sale_unit_factor: 1000,
      cost_price: 40,
      selling_price: 100.05,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    // 0.250 kg (250 g) @ ₹100.05/kg = 25.0125 -> ₹25.01; with 0.005 discount (rounds to 0.01) -> ₹25.00
    const line1 = PricingEngine.evaluateLinePrice(250, 'g', midpointItem, {
      userRole: 'owner',
    });
    assert.equal(line1.total, 25.01);

    const lineWithMidpointDisc = PricingEngine.evaluateLinePrice(1, 'kg', {
      ...midpointItem,
      selling_price: 1.005,
      cost_price: 0.5,
    }, {
      discount: 0.005,
      userRole: 'owner',
    });
    assert.equal(lineWithMidpointDisc.unitPrice, 1.01);
    assert.equal(lineWithMidpointDisc.discount, 0.01);
    assert.equal(lineWithMidpointDisc.total, 1.0);

    // Ratio scaling helper check
    assert.equal(scalePaiseByRatio(100, 1, 3), 33);
    assert.equal(scalePaiseByRatio(200, 1, 3), 67);
  });

  await t.test('8. Large Safe Values and Safe Integer Overflow Enforcement (RangeError)', () => {
    const largeINR = 100000000;
    const largePaise = toPaise(largeINR);
    assert.equal(largePaise, 10000000000);
    assert.ok(Number.isSafeInteger(largePaise));
    assert.equal(fromPaise(largePaise), largeINR);

    const maxSafePaise = Number.MAX_SAFE_INTEGER;
    assert.equal(toPaise('90071992547409.91'), maxSafePaise);
    assert.equal(toPaise('-90071992547409.91'), -maxSafePaise);
    const largeExactRupees = fromPaise(9007199254740000);
    assert.equal(toPaise(largeExactRupees), 9007199254740000);
    const maxRupees = fromPaise(maxSafePaise);

    // Unsafe integer and extreme exponent overflows MUST throw RangeError (never TypeError)
    assert.throws(() => toPaise(1e308), (err) => err instanceof RangeError);
    assert.throws(() => toPaise(-1e308), (err) => err instanceof RangeError);
    assert.throws(() => toPaise('1e308'), (err) => err instanceof RangeError);
    assert.throws(() => toPaise('1e1000000000000000000'), (err) => err instanceof RangeError);
    assert.throws(() => toPaise(Number.MAX_SAFE_INTEGER), (err) => err instanceof RangeError);
    assert.throws(() => toPaise('90071992547409.92'), (err) => err instanceof RangeError);
    assert.throws(() => addMoney(maxRupees, 1), (err) => err instanceof RangeError);
    assert.throws(() => multiplyMoney(maxRupees, 2), (err) => err instanceof RangeError);
    assert.throws(() => sumPaise([maxSafePaise, 1]), (err) => err instanceof RangeError);
    assert.throws(() => fromPaise(Number.MAX_SAFE_INTEGER + 10), (err) => err instanceof TypeError);
  });

  await t.test('9. Fail-Closed Validation: Non-Finite, Invalid Strings, and Prohibited Inputs', () => {
    // NaN & Infinity
    assert.throws(() => toPaise(Number.NaN), (err) => err instanceof TypeError);
    assert.throws(() => fromPaise(Number.NaN), (err) => err instanceof TypeError);
    assert.throws(() => addMoney(Number.NaN, 10), (err) => err instanceof TypeError);
    assert.throws(() => multiplyMoney(10, Number.NaN), (err) => err instanceof TypeError);
    assert.throws(() => toPaise(Infinity), (err) => err instanceof TypeError);
    assert.throws(() => toPaise(-Infinity), (err) => err instanceof TypeError);
    assert.throws(() => fromPaise(Infinity), (err) => err instanceof TypeError);
    assert.throws(() => multiplyMoney(Infinity, 2), (err) => err instanceof TypeError);
    assert.throws(() => roundHalfAwayFromZero(Infinity), (err) => err instanceof TypeError);

    // Invalid numeric strings
    const badStrings = ['', '   ', 'abc', '₹100', '1,000.00', '12.34.56', 'NaN', 'Infinity', '-Infinity', '0x10', '1e', '+'];
    for (const bad of badStrings) {
      assert.throws(() => toPaise(bad), (err) => err instanceof TypeError, `Expected TypeError for "${bad}"`);
    }

    // Null & undefined
    assert.throws(() => toPaise(null), (err) => err instanceof TypeError);
    assert.throws(() => toPaise(undefined), (err) => err instanceof TypeError);
    assert.throws(() => fromPaise(null), (err) => err instanceof TypeError);
    assert.throws(() => fromPaise(undefined), (err) => err instanceof TypeError);

    // Negative quantities/prices/discounts in line total calculations
    assert.throws(
      () => calculateLineTotalPaise(-1, 10, 0),
      (err) => err instanceof RangeError && err.message.includes('quantity cannot be negative')
    );
    assert.throws(
      () => calculateLineTotalPaise(1, -10, 0),
      (err) => err instanceof RangeError && err.message.includes('unit price cannot be negative')
    );
    assert.throws(
      () => calculateLineTotalPaise(1, 10, -5),
      (err) => err instanceof RangeError && err.message.includes('discount cannot be negative')
    );
  });

  await t.test('10. Safe Presentation-Layer Fallbacks', () => {
    assert.equal(formatINR(null), '₹0.00');
    assert.equal(formatINR(undefined), '₹0.00');
    assert.equal(formatINR(Number.NaN), '₹0.00');
    assert.equal(formatINR(Infinity), '₹0.00');
    assert.equal(formatINR(-Infinity), '₹0.00');

    assert.equal(formatINR(null, { fallback: '—' }), '—');
    assert.equal(formatINR(undefined, { fallback: 'N/A' }), 'N/A');

    assert.equal(formatCurrency(null), '₹0.00');
    assert.equal(formatCurrency(undefined), '₹0.00');
    assert.equal(formatCurrency(Number.NaN), '₹0.00');
  });

  await t.test('11. Conversion Lossless Round Trips', () => {
    const testCases = [0.01, 0.05, 0.99, 1.0, 10.25, 99.99, 100.0, 1250.5, 125000.0, 1234567.89];
    for (const rupee of testCases) {
      const paise = toPaise(rupee);
      const roundTripped = fromPaise(paise);
      assert.equal(roundTripped, rupee);
      assert.equal(toPaise(roundTripped), paise);
    }
  });

  await t.test('12. SalesService Canonical Paise Summation & Line Integration', async () => {
    const storageMap = new Map();
    globalThis.localStorage = {
      getItem: (k) => storageMap.get(k) || null,
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
      clear: () => storageMap.clear(),
    };
    if (typeof globalThis.window === 'undefined') {
      globalThis.window = globalThis;
    }
    if (typeof globalThis.window.addEventListener !== 'function') {
      globalThis.window.addEventListener = () => {};
      globalThis.window.removeEventListener = () => {};
      globalThis.window.dispatchEvent = () => true;
    }
    if (!globalThis.window.location) {
      globalThis.window.location = { href: 'http://localhost:3000', pathname: '/', search: '' };
    }

    const { SalesService } = await import('../../src/lib/sales-service.ts');
    const { setSupabaseInstance } = await import('../../src/lib/supabase.ts');
    setSupabaseInstance(null);

    try {
      const itemA = {
        id: 'item-sales-mid-a',
        store_id: 'store-sales-mid',
        name: 'Item A',
        category: 'Groceries',
        current_stock: 100,
        current_stock_base: 100,
        min_stock_threshold: 5,
        unit: 'pcs',
        base_unit: 'pcs',
        stock_unit_factor: 1,
        sale_unit: 'pcs',
        sale_unit_factor: 1,
        cost_price: 0.05,
        selling_price: 0.1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      const itemB = { ...itemA, id: 'item-sales-mid-b', name: 'Item B', selling_price: 0.2 };
      const itemC = { ...itemA, id: 'item-sales-mid-c', name: 'Item C', cost_price: 0.5, selling_price: 1.005 };

      const { StorageService } = await import('../../src/lib/storage.ts');
      StorageService.setLocalItems([itemA, itemB, itemC], 'store-sales-mid');

      const sale = await SalesService.recordSale({
        store_id: 'store-sales-mid',
        payment_method: 'cash',
        user_role: 'owner',
        items: [
          { item_id: itemA.id, name: 'Item A', quantity: 1, unit_price: 0.1, total: 0.1 },
          { item_id: itemB.id, name: 'Item B', quantity: 1, unit_price: 0.2, total: 0.2 },
          { item_id: itemC.id, name: 'Item C', quantity: 1, unit_price: 1.005, total: 1.01 },
          { name: 'Custom Midpoint', quantity: 1, unit_price: 2.675, discount: 0.005 },
        ],
        total_amount: 0,
      });

      // 0.10 + 0.20 + 1.01 + (2.68 - 0.01) = 3.98 exact
      assert.equal(sale.items[2].unit_price, 1.01);
      assert.equal(sale.items[2].total, 1.01);
      assert.equal(sale.items[3].unit_price, 2.68);
      assert.equal(sale.items[3].discount, 0.01);
      assert.equal(sale.items[3].total, 2.67);
      assert.equal(sale.total_amount, 3.98);
    } finally {
      try {
        const { syncEngine } = await import('../../src/lib/sync-engine.ts');
        syncEngine.cleanup();
      } catch {}
    }
  });
});
