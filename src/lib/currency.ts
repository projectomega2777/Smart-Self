/**
 * KiranaAssist — Centralized INR Currency Standardization & Arithmetic Engine
 *
 * Requirements:
 * - ISO Currency Code: 'INR'
 * - Currency Symbol: '₹'
 * - Default Locale: 'en-IN'
 * - Canonical Display Format: '₹1,23,456.78'
 * - Integer Paise Math: Eliminates floating-point accumulation errors in financial operations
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
 * Format any numeric value into standard Indian Rupees (e.g., 125000 -> "₹1,25,000.00").
 * Handles null, undefined, non-finite values safely by returning "₹0.00".
 */
export function formatINR(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return '₹0.00';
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
 * Exact integer paise arithmetic helpers:
 * Prevents IEEE 754 floating-point drift (e.g. 0.1 + 0.2 !== 0.3).
 */

/**
 * Convert rupee amount to integer paise.
 */
export function toPaise(rupees: number | null | undefined): number {
  if (typeof rupees !== 'number' || !Number.isFinite(rupees)) return 0;
  return Math.round(rupees * 100);
}

/**
 * Convert integer paise back to rupee amount with 2 decimal places.
 */
export function fromPaise(paise: number | null | undefined): number {
  if (typeof paise !== 'number' || !Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

/**
 * Exact monetary addition: (a + b) in paise.
 */
export function addMoney(a: number, b: number): number {
  return fromPaise(toPaise(a) + toPaise(b));
}

/**
 * Exact monetary subtraction: (a - b) in paise.
 */
export function subtractMoney(a: number, b: number): number {
  return fromPaise(toPaise(a) - toPaise(b));
}

/**
 * Exact monetary multiplication: (amount * factor) rounded to nearest paise.
 */
export function multiplyMoney(amount: number, factor: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(factor)) return 0;
  return Math.round(amount * factor * 100) / 100;
}

/**
 * Calculate line item total in paise: (qty * unitPrice) - discount.
 */
export function calculateLineTotalPaise(
  quantity: number,
  unitPrice: number,
  discount: number = 0
): number {
  const gross = Math.round(quantity * toPaise(unitPrice));
  const disc = toPaise(discount);
  return Math.max(0, fromPaise(gross - disc));
}
