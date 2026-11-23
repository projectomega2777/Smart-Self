/**
 * inr-arithmetic-regression.test.mjs
 *
 * KiranaAssist — Phase 4.4.1.2 INR Financial Arithmetic & Integrity Regression Suite
 *
 * Exhaustive regression tests for Workstream A:
 * - Canonical monetary representation (integer paise)
 * - Rounding policy: Commercial Round Half Away From Zero (matching PostgreSQL numeric ROUND)
 * - Exact boundary conditions: ₹0.01, ₹0.05, ₹100.00, ₹1,25,000.00, ₹12,34,567.89
 * - Elimination of IEEE 754 drift (0.1 + 0.2, repeated addition/subtraction)
 * - Quantity * unit price, discounts, refunds
 * - Midpoint rounding behavior (0.005 -> 1 paise; -0.005 -> -1 paise)
 * - Boundary safety: Number.isSafeInteger enforcement, MAX_SAFE_INTEGER, rejection of unsafe integers
 * - Input validation: non-finite inputs (NaN, Infinity, -Infinity), negative quantities/prices
 * - Strict contract of calculateLineTotalPaise() returning integer paise
 * - Round-trip conversion lossless guarantees
 */

import test from 'node:test';
import assert from 'node:assert/strict';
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
  multiplyMoney,
  calculateLineTotalPaise,
  calculateLineTotalRupees,
} from '../../src/lib/currency.ts';

test('INR Financial Arithmetic & Integrity Regression Suite (Workstream A)', async (t) => {
  await t.test('1. Constants & Configuration Integrity', () => {
    assert.equal(CURRENCY_CODE, 'INR');
    assert.equal(CURRENCY_SYMBOL, '₹');
    assert.equal(DEFAULT_CURRENCY_LOCALE, 'en-IN');
  });

  await t.test('2. Boundary Values & Canonical INR Presentation', () => {
    // ₹0.01 and ₹0.05
    assert.equal(formatINR(0.01), '₹0.01');
    assert.equal(toPaise(0.01), 1);
    assert.equal(fromPaise(1), 0.01);

    assert.equal(formatINR(0.05), '₹0.05');
    assert.equal(toPaise(0.05), 5);
    assert.equal(fromPaise(5), 0.05);

    // ₹100.00
    assert.equal(formatINR(100.0), '₹100.00');
    assert.equal(toPaise(100.0), 10000);
    assert.equal(fromPaise(10000), 100.0);

    // ₹1,25,000.00 (lakh format)
    assert.equal(formatINR(125000), '₹1,25,000.00');
    assert.equal(toPaise(125000), 12500000);
    assert.equal(fromPaise(12500000), 125000);

    // ₹12,34,567.89 (Indian grouping format: crore/lakh/thousand)
    assert.equal(formatINR(1234567.89), '₹12,34,567.89');
    assert.equal(toPaise(1234567.89), 123456789);
    assert.equal(fromPaise(123456789), 1234567.89);

    // Parity with formatCurrency and formatPaise
    assert.equal(formatCurrency(1234567.89), '₹12,34,567.89');
    assert.equal(formatPaise(123456789), '₹12,34,567.89');
  });

  await t.test('3. Elimination of IEEE 754 Floating-Point Drift', () => {
    // Classical float drift: 0.1 + 0.2 === 0.30000000000000004
    const floatDrift = 0.1 + 0.2;
    assert.notEqual(floatDrift, 0.3);

    // Resolved via toPaise & addMoney
    const sumPaise = toPaise(0.1) + toPaise(0.2); // 10 + 20 = 30 paise
    assert.equal(sumPaise, 30);
    assert.equal(fromPaise(sumPaise), 0.3);
    assert.equal(addMoney(0.1, 0.2), 0.3);
    assert.equal(formatINR(addMoney(0.1, 0.2)), '₹0.30');

    // Repeated addition: 0.1 added 10 times should equal exactly 1.0 (100 paise)
    let accumulated = 0;
    for (let i = 0; i < 10; i++) {
      accumulated = addMoney(accumulated, 0.1);
    }
    assert.equal(accumulated, 1.0);
    assert.equal(toPaise(accumulated), 100);

    // Repeated subtraction: 1.0 minus 0.1 ten times should equal exactly 0
    let subtracted = 1.0;
    for (let i = 0; i < 10; i++) {
      subtracted = subtractMoney(subtracted, 0.1);
    }
    assert.equal(subtracted, 0.0);
    assert.equal(toPaise(subtracted), 0);
  });

  await t.test('4. Commercial Round Half Away From Zero (Midpoint Rounding Parity with PostgreSQL)', () => {
    // 0.005 -> 0.01 (1 paise)
    assert.equal(roundHalfAwayFromZero(0.5), 1);
    assert.equal(toPaise(0.005), 1);
    assert.equal(fromPaise(toPaise(0.005)), 0.01);

    // Negative midpoint (for refunds/compensations): -0.005 -> -0.01 (-1 paise)
    assert.equal(roundHalfAwayFromZero(-0.5), -1);
    assert.equal(toPaise(-0.005), -1);
    assert.equal(fromPaise(toPaise(-0.005)), -0.01);

    // Standard non-midpoint rounding
    assert.equal(toPaise(10.004), 1000); // 10.00
    assert.equal(toPaise(10.006), 1001); // 10.01
    assert.equal(toPaise(10.005), 1001); // 10.01
  });

  await t.test('5. Quantity × Unit Price, Discounts, and Line Total Integer Contract', () => {
    // 3 items @ ₹10.25 = ₹30.75 = 3075 paise
    const totalPaise1 = calculateLineTotalPaise(3, 10.25, 0);
    assert.equal(totalPaise1, 3075);
    assert.equal(typeof totalPaise1, 'number');
    assert.ok(Number.isSafeInteger(totalPaise1));
    assert.equal(calculateLineTotalRupees(3, 10.25, 0), 30.75);

    // 2 items @ ₹50.00 with ₹5.00 discount = ₹95.00 = 9500 paise
    const totalPaise2 = calculateLineTotalPaise(2, 50.0, 5.0);
    assert.equal(totalPaise2, 9500);
    assert.equal(calculateLineTotalRupees(2, 50.0, 5.0), 95.0);

    // Fractional quantity: 1.750 kg @ ₹65.50/kg = 114.625 -> ₹114.63 = 11463 paise
    const totalPaise3 = calculateLineTotalPaise(1.75, 65.5, 0);
    assert.equal(totalPaise3, 11463);
    assert.equal(calculateLineTotalRupees(1.75, 65.5, 0), 114.63);

    // Discount exceeding total floors at 0 paise
    const totalPaise4 = calculateLineTotalPaise(1, 10.0, 15.0);
    assert.equal(totalPaise4, 0);
    assert.equal(calculateLineTotalRupees(1, 10.0, 15.0), 0.0);
  });

  await t.test('6. Multiplication via Integer Paise', () => {
    // 10.25 * 3 = 30.75
    assert.equal(multiplyMoney(10.25, 3), 30.75);
    // 15.99 * 2 = 31.98
    assert.equal(multiplyMoney(15.99, 2), 31.98);
    // 33.33 * 3 = 99.99
    assert.equal(multiplyMoney(33.33, 3), 99.99);
    // Fractional multiplication with rounding: 10.00 * 0.175 = 1.75
    assert.equal(multiplyMoney(10.0, 0.175), 1.75);
  });

  await t.test('7. Large Safe Values and Safe Integer Boundary Enforcement', () => {
    // ₹10,00,00,000 (10 crore = 100 million INR = 10,000,000,000 paise)
    const largeINR = 100000000;
    const largePaise = toPaise(largeINR);
    assert.equal(largePaise, 10000000000);
    assert.ok(Number.isSafeInteger(largePaise));
    assert.equal(fromPaise(largePaise), largeINR);

    // Boundary check near MAX_SAFE_INTEGER
    // MAX_SAFE_INTEGER = 9007199254740991 paise (approx ₹90,071,992,547,409.91)
    const maxSafePaise = Number.MAX_SAFE_INTEGER;
    const maxRupees = fromPaise(maxSafePaise);
    assert.equal(toPaise(maxRupees), maxSafePaise);

    // Reject unsafe integer inputs
    assert.throws(
      () => toPaise(Number.MAX_SAFE_INTEGER), // 9e15 * 100 overflows MAX_SAFE_INTEGER
      (err) => err instanceof RangeError && err.message.includes('safe integer')
    );

    assert.throws(
      () => fromPaise(Number.MAX_SAFE_INTEGER + 10),
      (err) => err instanceof TypeError && err.message.includes('safe integer')
    );
  });

  await t.test('8. Fail-Closed Validation: Reject Non-Finite, Invalid, and Prohibited Inputs', () => {
    // NaN rejection
    assert.throws(() => toPaise(Number.NaN), (err) => err instanceof TypeError);
    assert.throws(() => fromPaise(Number.NaN), (err) => err instanceof TypeError);
    assert.throws(() => addMoney(Number.NaN, 10), (err) => err instanceof TypeError);
    assert.throws(() => multiplyMoney(10, Number.NaN), (err) => err instanceof TypeError);

    // Infinity rejection
    assert.throws(() => toPaise(Infinity), (err) => err instanceof TypeError);
    assert.throws(() => toPaise(-Infinity), (err) => err instanceof TypeError);
    assert.throws(() => fromPaise(Infinity), (err) => err instanceof TypeError);
    assert.throws(() => multiplyMoney(Infinity, 2), (err) => err instanceof TypeError);

    // Null and undefined rejection in transactional arithmetic
    assert.throws(() => toPaise(null), (err) => err instanceof TypeError);
    assert.throws(() => toPaise(undefined), (err) => err instanceof TypeError);
    assert.throws(() => fromPaise(null), (err) => err instanceof TypeError);
    assert.throws(() => fromPaise(undefined), (err) => err instanceof TypeError);

    // Negative quantities/prices in line total calculations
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

  await t.test('9. Safe Presentation-Layer Fallbacks', () => {
    // Presentation formatters formatINR and formatCurrency safely return fallback
    assert.equal(formatINR(null), '₹0.00');
    assert.equal(formatINR(undefined), '₹0.00');
    assert.equal(formatINR(Number.NaN), '₹0.00');
    assert.equal(formatINR(Infinity), '₹0.00');
    assert.equal(formatINR(-Infinity), '₹0.00');

    // Custom fallback option
    assert.equal(formatINR(null, { fallback: '—' }), '—');
    assert.equal(formatINR(undefined, { fallback: 'N/A' }), 'N/A');

    // formatCurrency parity
    assert.equal(formatCurrency(null), '₹0.00');
    assert.equal(formatCurrency(undefined), '₹0.00');
    assert.equal(formatCurrency(Number.NaN), '₹0.00');
  });

  await t.test('10. Conversion Lossless Round Trips', () => {
    const testCases = [0.01, 0.05, 0.99, 1.0, 10.25, 99.99, 100.0, 1250.5, 125000.0, 1234567.89];
    for (const rupee of testCases) {
      const paise = toPaise(rupee);
      const roundTripped = fromPaise(paise);
      assert.equal(roundTripped, rupee);
      assert.equal(toPaise(roundTripped), paise);
    }
  });
});
