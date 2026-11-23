/**
 * KiranaAssist — Centralized INR Currency Standardization & Arithmetic Engine
 *
 * Monetary Arithmetic & Integrity Policy (Phase 4.4.1.2):
 * 1. ISO Currency Code: 'INR'
 * 2. Currency Symbol: '₹'
 * 3. Default Locale: 'en-IN'
 * 4. Canonical Presentation: '₹1,23,456.78'
 * 5. Canonical Internal Representation: Exact integer paise (1 INR = 100 paise).
 *    All internal financial accumulation and calculation is executed in integer paise.
 *    Conversion to rupees occurs strictly at presentation or explicitly defined API boundaries.
 * 6. Rounding Policy:
 *    - Standard Commercial Rounding: Half Away From Zero (matching PostgreSQL numeric ROUND).
 *    - Midpoint rule: 0.005 rounds away from zero (0.005 -> 0.01; -0.005 -> -0.01).
 *    - Same rounding rule applies uniformly to multiplication, discounts, taxes, and line totals.
 * 7. Overflow & Boundary Validation:
 *    - Strict verification with Number.isSafeInteger().
 *    - Any monetary value exceeding Number.MAX_SAFE_INTEGER (approx ₹90 trillion) is rejected with RangeError.
 * 8. Validation & Fail-Closed Guardrails:
 *    - Financial transaction functions reject non-finite numbers (NaN, Infinity), negative quantities/prices
 *      where prohibited, and null/undefined inputs by throwing explicit errors.
 *    - Silent fallback to ₹0.00 is strictly prohibited for transaction arithmetic; fallback to ₹0.00 is
 *      restricted exclusively to presentation-only formatters (formatINR, formatCurrency).
 */

export const CURRENCY_CODE = 'INR';
export const CURRENCY_SYMBOL = '₹';
export const DEFAULT_CURRENCY_LOCALE = 'en-IN';

/**
 * Standard Intl.NumberFormat instance configured for Indian Rupees with 2 decimal places.
 */
export const inrFormatter = new Intl.NumberFormat(DEFAULT_CURRENCY_LOCALE, {
  style: 'currency',
  currency: CURRENCY_CODE,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Half-away-from-zero rounding helper matching PostgreSQL ROUND(numeric, scale).
 * Ensures exact parity between client TypeScript calculations and PostgreSQL arithmetic.
 */
export function roundHalfAwayFromZero(num: number): number {
  if (!Number.isFinite(num)) {
    throw new TypeError(`Cannot round non-finite value: ${num}`);
  }
  const sign = num < 0 ? -1 : 1;
  return sign * Math.round(Math.abs(num));
}

/**
 * Format any numeric value into standard Indian Rupees (e.g., 125000 -> "₹1,25,000.00").
 * Presentation-layer safe fallback: returns "₹0.00" for null, undefined, or non-finite inputs.
 */
export function formatINR(amount: number | null | undefined, options?: { fallback?: string }): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return options?.fallback ?? '₹0.00';
  }
  return inrFormatter.format(amount);
}

/**
 * Canonical formatCurrency export used across all presentation layers.
 */
export function formatCurrency(amount: number | null | undefined): string {
  return formatINR(amount);
}

/**
 * Format an integer paise value directly into INR display currency.
 */
export function formatPaise(paise: number | null | undefined): string {
  if (typeof paise !== 'number' || !Number.isSafeInteger(paise)) {
    return '₹0.00';
  }
  return formatINR(paise / 100);
}

/**
 * Convert rupee amount to integer paise.
 * Validates safe integer boundaries and throws on non-finite, null, or out-of-range inputs.
 */
export function toPaise(rupees: number): number {
  if (typeof rupees !== 'number' || !Number.isFinite(rupees)) {
    throw new TypeError(`Invalid monetary input for toPaise: expected finite number, received ${rupees}`);
  }
  const paise = roundHalfAwayFromZero(rupees * 100);
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(`Monetary amount exceeds safe integer range: ${rupees} INR (${paise} paise)`);
  }
  return paise;
}

/**
 * Convert integer paise back to rupee amount with 2 decimal places.
 * Throws on non-integer or unsafe inputs to guarantee monetary precision.
 */
export function fromPaise(paise: number): number {
  if (typeof paise !== 'number' || !Number.isSafeInteger(paise)) {
    throw new TypeError(`Invalid paise input for fromPaise: expected safe integer, received ${paise}`);
  }
  return paise / 100;
}

/**
 * Exact monetary addition: (a + b) executed in integer paise.
 * Returns rupee amount with 2 decimal places.
 */
export function addMoney(a: number, b: number): number {
  const aPaise = toPaise(a);
  const bPaise = toPaise(b);
  const sumPaise = aPaise + bPaise;
  if (!Number.isSafeInteger(sumPaise)) {
    throw new RangeError(`Monetary addition overflow: ${a} + ${b}`);
  }
  return fromPaise(sumPaise);
}

/**
 * Exact monetary subtraction: (a - b) executed in integer paise.
 * Returns rupee amount with 2 decimal places.
 */
export function subtractMoney(a: number, b: number): number {
  const aPaise = toPaise(a);
  const bPaise = toPaise(b);
  const diffPaise = aPaise - bPaise;
  if (!Number.isSafeInteger(diffPaise)) {
    throw new RangeError(`Monetary subtraction overflow: ${a} - ${b}`);
  }
  return fromPaise(diffPaise);
}

/**
 * Exact monetary multiplication: (amount * factor) executed via integer paise.
 * Rounds to nearest paise using half-away-from-zero policy.
 * Returns rupee amount with 2 decimal places.
 */
export function multiplyMoney(amount: number, factor: number): number {
  if (typeof factor !== 'number' || !Number.isFinite(factor)) {
    throw new TypeError(`Invalid multiplication factor: expected finite number, received ${factor}`);
  }
  const amountPaise = toPaise(amount);
  const productPaise = roundHalfAwayFromZero(amountPaise * factor);
  if (!Number.isSafeInteger(productPaise)) {
    throw new RangeError(`Monetary multiplication overflow: ${amount} * ${factor}`);
  }
  return fromPaise(productPaise);
}

/**
 * Calculate line item total in canonical integer paise:
 * lineTotalPaise = max(0, round(quantity * unitPricePaise) - discountPaise)
 *
 * Strict contract: Returns INTEGER PAISE (e.g., 3 * ₹10.25 = 3075 paise).
 * Throws explicit errors for negative or non-finite arguments.
 */
export function calculateLineTotalPaise(
  quantity: number,
  unitPrice: number,
  discount: number = 0
): number {
  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) {
    throw new TypeError(`Invalid line quantity: expected finite number, received ${quantity}`);
  }
  if (quantity < 0) {
    throw new RangeError(`Line quantity cannot be negative: ${quantity}`);
  }
  if (typeof unitPrice !== 'number' || !Number.isFinite(unitPrice)) {
    throw new TypeError(`Invalid line unit price: expected finite number, received ${unitPrice}`);
  }
  if (unitPrice < 0) {
    throw new RangeError(`Line unit price cannot be negative: ${unitPrice}`);
  }
  if (typeof discount !== 'number' || !Number.isFinite(discount)) {
    throw new TypeError(`Invalid line discount: expected finite number, received ${discount}`);
  }
  if (discount < 0) {
    throw new RangeError(`Line discount cannot be negative: ${discount}`);
  }

  const unitPricePaise = toPaise(unitPrice);
  const discountPaise = toPaise(discount);
  const grossPaise = roundHalfAwayFromZero(quantity * unitPricePaise);

  if (!Number.isSafeInteger(grossPaise)) {
    throw new RangeError(`Gross line total exceeds safe integer range: quantity ${quantity} * price ${unitPrice}`);
  }

  const netPaise = Math.max(0, grossPaise - discountPaise);
  if (!Number.isSafeInteger(netPaise)) {
    throw new RangeError(`Net line total exceeds safe integer range`);
  }

  return netPaise;
}

/**
 * Calculate line item total in Rupees:
 * Convenience wrapper returning rupees from calculateLineTotalPaise.
 */
export function calculateLineTotalRupees(
  quantity: number,
  unitPrice: number,
  discount: number = 0
): number {
  return fromPaise(calculateLineTotalPaise(quantity, unitPrice, discount));
}
