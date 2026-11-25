/**
 * KiranaAssist — Centralized INR Currency Standardization & Arithmetic Engine
 *
 * Monetary Arithmetic & Integrity Policy (Phase 4.4.1.3):
 * 1. ISO Currency Code: 'INR'
 * 2. Currency Symbol: '₹'
 * 3. Default Locale: 'en-IN'
 * 4. Canonical Presentation: '₹1,23,456.78'
 * 5. Canonical Internal Representation: Exact integer paise (1 INR = 100 paise).
 *    All internal financial accumulation and calculation is executed in integer paise.
 *    Conversion to rupees occurs strictly at presentation or explicitly defined API boundaries.
 * 6. Accepted Input Precision & Decimal Parsing:
 *    - Supports finite JavaScript `number` values and strict decimal/scientific `string` literals.
 *    - Numbers are converted via `Number.prototype.toString()` (IEEE 754 shortest roundtrip decimal),
 *      then parsed into exact integer mantissas using `BigInt` — avoiding binary64 `* 100` float
 *      truncation (e.g., `1.005 * 100 === 100.49999999999999` is eliminated).
 *    - Note: Callers supplying arbitrary-precision values exceeding 15-17 significant digits should
 *      pass decimal strings so JavaScript `number` parsing does not pre-round the input.
 * 7. Rounding Policy (PostgreSQL `ROUND(numeric, 2)` Parity):
 *    - Standard Commercial Rounding: Half Away From Zero.
 *    - Midpoint rule: `0.005` rounds away from zero (`0.005 -> 0.01`, `-0.005 -> -0.01`,
 *      `1.005 -> 1.01`, `-1.005 -> -1.01`, `1.015 -> 1.02`, `1.025 -> 1.03`, `1.035 -> 1.04`,
 *      `2.675 -> 2.68`, `-2.675 -> -2.68`).
 *    - Negative zero (`-0`) is never returned by any rounding or conversion helper.
 *    - Same rounding rule applies uniformly to multiplication, ratios, discounts, taxes, and line totals.
 * 8. Overflow & Boundary Validation:
 *    - Strict verification with `Number.isSafeInteger()` and `BigInt` range bounds.
 *    - Any monetary value exceeding `Number.MAX_SAFE_INTEGER` paise (₹90,071,992,547,409.91)
 *      or overflowing safe integer bounds is rejected with `RangeError`.
 * 9. Validation & Fail-Closed Guardrails:
 *    - Financial transaction functions reject non-finite numbers (`NaN`, `Infinity`, `-Infinity`),
 *      malformed numeric strings, negative quantities/prices where prohibited, and `null`/`undefined`
 *      inputs by throwing explicit `TypeError` or `RangeError`.
 *    - Silent fallback to ₹0.00 is strictly prohibited for transaction arithmetic; fallback to ₹0.00 is
 *      restricted exclusively to presentation-only formatters (`formatINR`, `formatCurrency`, `formatPaise`).
 */

export const CURRENCY_CODE = 'INR';
export const CURRENCY_SYMBOL = '₹';
export const DEFAULT_CURRENCY_LOCALE = 'en-IN';

const BIGINT_ZERO = BigInt(0);
const BIGINT_ONE = BigInt(1);
const BIGINT_TWO = BigInt(2);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const DECIMAL_PATTERN = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/;

export type MonetaryInput = number | string;

interface ParsedDecimal {
  /** Signed integer mantissa such that value = coeff * 10^(-scale) */
  coeff: bigint;
  /** Number of decimal places (negative when exponent shifts left past integer digits) */
  scale: number;
  /** Count of significant digits in |coeff| */
  sigDigitsLen: number;
}

function pow10BigInt(exp: number): bigint {
  if (exp <= 0) return BIGINT_ONE;
  return BigInt('1' + '0'.repeat(exp));
}

function absBigInt(value: bigint): bigint {
  return value < BIGINT_ZERO ? -value : value;
}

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
 * Parse a finite number or strict decimal/scientific string into an exact BigInt representation
 * without binary floating-point scaling.
 */
function parseDecimal(input: MonetaryInput, contextLabel: string): ParsedDecimal {
  let str: string;

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new TypeError(`Invalid ${contextLabel}: expected finite number, received ${input}`);
    }
    str = Object.is(input, -0) || input === 0 ? '0' : input.toString();
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.length === 0) {
      throw new TypeError(`Invalid ${contextLabel}: expected numeric string, received empty string`);
    }
    str = trimmed;
  } else {
    throw new TypeError(`Invalid ${contextLabel}: expected number or numeric string, received ${input}`);
  }

  const match = DECIMAL_PATTERN.exec(str);
  if (!match) {
    throw new TypeError(`Invalid ${contextLabel}: malformed numeric string "${str}"`);
  }

  const isNegative = match[1] === '-';
  const intPart = match[2] ?? '';
  const fracPart = match[3] ?? match[4] ?? '';
  const expStr = match[5];

  const allDigits = intPart + fracPart;
  const firstNonZero = allDigits.search(/[1-9]/);
  if (firstNonZero === -1) {
    return { coeff: BIGINT_ZERO, scale: 0, sigDigitsLen: 0 };
  }

  let exp = 0;
  if (expStr !== undefined) {
    exp = Number(expStr);
    if (!Number.isSafeInteger(exp)) {
      if (exp > 0) {
        throw new RangeError(`${contextLabel} exceeds safe integer range: ${str}`);
      }
      return { coeff: BIGINT_ZERO, scale: 0, sigDigitsLen: 0 };
    }
  }

  const sigDigits = allDigits.slice(firstNonZero);
  const scale = fracPart.length - exp;
  if (!Number.isSafeInteger(scale)) {
    if (scale < 0) {
      throw new RangeError(`${contextLabel} exceeds safe integer range: ${str}`);
    }
    return { coeff: BIGINT_ZERO, scale: 0, sigDigitsLen: 0 };
  }

  const rawCoeff = BigInt(sigDigits);
  const coeff = isNegative ? -rawCoeff : rawCoeff;

  return {
    coeff,
    scale,
    sigDigitsLen: sigDigits.length,
  };
}

/**
 * Exact BigInt half-away-from-zero division: rounds `numerator / denominator` to nearest integer.
 * Guarantees denominator > 0 and never produces negative zero.
 */
function roundBigIntHalfAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  if (numerator === BIGINT_ZERO) {
    return BIGINT_ZERO;
  }
  const isNegative = numerator < BIGINT_ZERO;
  const absNum = isNegative ? -numerator : numerator;
  const quotient = absNum / denominator;
  const remainder = absNum % denominator;
  const roundedAbs = remainder * BIGINT_TWO >= denominator ? quotient + BIGINT_ONE : quotient;
  if (roundedAbs === BIGINT_ZERO) {
    return BIGINT_ZERO;
  }
  return isNegative ? -roundedAbs : roundedAbs;
}

/**
 * Scale a parsed decimal to `10^targetScale` and round half-away-from-zero to an exact safe integer.
 */
function scaleDecimalToSafeInt(
  parsed: ParsedDecimal,
  targetScale: number,
  overflowContext: string
): number {
  if (parsed.coeff === BIGINT_ZERO) {
    return 0;
  }

  // Value * 10^targetScale has magnitude in [10^(msbPow), 10^(msbPow + 1))
  const msbPow = parsed.sigDigitsLen - 1 - parsed.scale + targetScale;
  if (msbPow >= 16) {
    throw new RangeError(overflowContext);
  }
  if (msbPow < -1) {
    return 0;
  }

  const scaleDiff = parsed.scale - targetScale;
  let resultBig: bigint;

  if (scaleDiff <= 0) {
    resultBig = parsed.coeff * pow10BigInt(-scaleDiff);
  } else {
    resultBig = roundBigIntHalfAwayFromZero(parsed.coeff, pow10BigInt(scaleDiff));
  }

  if (absBigInt(resultBig) > MAX_SAFE_BIGINT) {
    throw new RangeError(overflowContext);
  }

  return resultBig === BIGINT_ZERO ? 0 : Number(resultBig);
}

/**
 * Half-away-from-zero rounding helper matching PostgreSQL ROUND(numeric, 0).
 * Accepts finite numbers or valid decimal strings; rejects non-finite/invalid inputs with TypeError
 * and safe-integer overflows with RangeError. Never returns -0.
 */
export function roundHalfAwayFromZero(num: MonetaryInput): number {
  const parsed = parseDecimal(num, 'rounding input');
  return scaleDecimalToSafeInt(
    parsed,
    0,
    `Rounded value exceeds safe integer range: ${num}`
  );
}

/**
 * Format any numeric value into standard Indian Rupees (e.g., 125000 -> "₹1,25,000.00").
 * Presentation-layer safe fallback: returns "₹0.00" for null, undefined, or non-finite inputs.
 */
export function formatINR(amount: number | null | undefined, options?: { fallback?: string }): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return options?.fallback ?? '₹0.00';
  }
  const normalized = amount === 0 ? 0 : amount;
  return inrFormatter.format(normalized);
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
  return formatINR(fromPaise(paise));
}

/**
 * Convert rupee amount (number or strict decimal string) to exact integer paise.
 * Uses deterministic BigInt decimal parsing and commercial half-away-from-zero rounding
 * matching PostgreSQL ROUND(numeric, 2).
 * Rejects non-finite/invalid inputs with TypeError and safe-integer overflow with RangeError.
 */
export function toPaise(rupees: MonetaryInput): number {
  const parsed = parseDecimal(rupees, 'monetary input for toPaise');
  return scaleDecimalToSafeInt(
    parsed,
    2,
    `Monetary amount exceeds safe integer range: ${rupees} INR`
  );
}

/**
 * Convert integer paise back to rupee amount with 2 decimal places.
 * Throws on non-integer or unsafe inputs to guarantee monetary precision.
 */
export function fromPaise(paise: number): number {
  if (typeof paise !== 'number' || !Number.isSafeInteger(paise)) {
    throw new TypeError(`Invalid paise input for fromPaise: expected safe integer, received ${paise}`);
  }
  return paise === 0 ? 0 : paise / 100;
}

/**
 * Multiply an exact integer paise value by an arbitrary finite decimal factor/quantity
 * using BigInt half-away-from-zero rounding, avoiding binary floating-point drift.
 */
export function multiplyPaiseByDecimal(paise: number, factor: MonetaryInput): number {
  if (typeof paise !== 'number' || !Number.isSafeInteger(paise)) {
    throw new TypeError(`Invalid paise input: expected safe integer, received ${paise}`);
  }
  const parsedFactor = parseDecimal(factor, 'multiplication factor');
  if (paise === 0 || parsedFactor.coeff === BIGINT_ZERO) {
    return 0;
  }

  const paiseBig = BigInt(paise);
  const absPaise = absBigInt(paiseBig);
  const paiseDigitsLen = absPaise.toString().length;

  const minResultPow = (paiseDigitsLen - 1) + (parsedFactor.sigDigitsLen - 1) - parsedFactor.scale;
  const maxResultPow = paiseDigitsLen + parsedFactor.sigDigitsLen - parsedFactor.scale;

  if (minResultPow >= 16) {
    throw new RangeError(`Monetary multiplication overflow: ${paise} paise * ${factor}`);
  }
  if (maxResultPow < -1) {
    return 0;
  }

  const rawProduct = paiseBig * parsedFactor.coeff;
  let resultBig: bigint;
  if (parsedFactor.scale <= 0) {
    resultBig = rawProduct * pow10BigInt(-parsedFactor.scale);
  } else {
    resultBig = roundBigIntHalfAwayFromZero(rawProduct, pow10BigInt(parsedFactor.scale));
  }

  if (absBigInt(resultBig) > MAX_SAFE_BIGINT) {
    throw new RangeError(`Monetary multiplication overflow: ${paise} paise * ${factor}`);
  }

  return resultBig === BIGINT_ZERO ? 0 : Number(resultBig);
}

/**
 * Scale an integer paise (or scaled integer) value by an exact decimal ratio (numerator / denominator)
 * using BigInt half-away-from-zero rounding.
 */
export function scalePaiseByRatio(
  paise: number,
  numerator: MonetaryInput,
  denominator: MonetaryInput
): number {
  if (typeof paise !== 'number' || !Number.isSafeInteger(paise)) {
    throw new TypeError(`Invalid paise input: expected safe integer, received ${paise}`);
  }
  const parsedNum = parseDecimal(numerator, 'ratio numerator');
  const parsedDen = parseDecimal(denominator, 'ratio denominator');

  if (parsedDen.coeff === BIGINT_ZERO) {
    throw new RangeError('Division by zero in monetary ratio calculation');
  }
  if (paise === 0 || parsedNum.coeff === BIGINT_ZERO) {
    return 0;
  }

  const absNum = absBigInt(parsedNum.coeff);
  const absDen = absBigInt(parsedDen.coeff);
  const paiseBig = BigInt(paise);
  const absPaise = absBigInt(paiseBig);

  const isNeg =
    (paiseBig < BIGINT_ZERO) !==
    ((parsedNum.coeff < BIGINT_ZERO) !== (parsedDen.coeff < BIGINT_ZERO));

  const scaleShift = parsedDen.scale - parsedNum.scale;
  const approxPow =
    (absPaise.toString().length - 1) +
    (parsedNum.sigDigitsLen - 1) -
    parsedDen.sigDigitsLen +
    scaleShift;

  if (approxPow >= 16) {
    throw new RangeError(`Monetary ratio overflow: ${paise} * (${numerator} / ${denominator})`);
  }
  if (approxPow < -2) {
    return 0;
  }

  let top = absPaise * absNum;
  let bottom = absDen;
  if (scaleShift > 0) {
    top *= pow10BigInt(scaleShift);
  } else if (scaleShift < 0) {
    bottom *= pow10BigInt(-scaleShift);
  }

  const roundedAbs = roundBigIntHalfAwayFromZero(top, bottom);
  if (roundedAbs > MAX_SAFE_BIGINT) {
    throw new RangeError(`Monetary ratio overflow: ${paise} * (${numerator} / ${denominator})`);
  }
  if (roundedAbs === BIGINT_ZERO) {
    return 0;
  }

  return Number(isNeg ? -roundedAbs : roundedAbs);
}

/**
 * Exact monetary addition: (a + b) executed in integer paise.
 * Returns rupee amount with 2 decimal places.
 */
export function addMoney(a: MonetaryInput, b: MonetaryInput): number {
  const aPaise = toPaise(a);
  const bPaise = toPaise(b);
  const sum = BigInt(aPaise) + BigInt(bPaise);
  if (absBigInt(sum) > MAX_SAFE_BIGINT) {
    throw new RangeError(`Monetary addition overflow: ${a} + ${b}`);
  }
  return fromPaise(sum === BIGINT_ZERO ? 0 : Number(sum));
}

/**
 * Exact monetary subtraction: (a - b) executed in integer paise.
 * Returns rupee amount with 2 decimal places.
 */
export function subtractMoney(a: MonetaryInput, b: MonetaryInput): number {
  const aPaise = toPaise(a);
  const bPaise = toPaise(b);
  const diff = BigInt(aPaise) - BigInt(bPaise);
  if (absBigInt(diff) > MAX_SAFE_BIGINT) {
    throw new RangeError(`Monetary subtraction overflow: ${a} - ${b}`);
  }
  return fromPaise(diff === BIGINT_ZERO ? 0 : Number(diff));
}

/**
 * Exact accumulation of integer paise amounts with safe integer overflow validation.
 */
export function sumPaise(paiseAmounts: ReadonlyArray<number>): number {
  let total = BIGINT_ZERO;
  for (const p of paiseAmounts) {
    if (typeof p !== 'number' || !Number.isSafeInteger(p)) {
      throw new TypeError(`Invalid paise element in sumPaise: expected safe integer, received ${p}`);
    }
    total += BigInt(p);
    if (absBigInt(total) > MAX_SAFE_BIGINT) {
      throw new RangeError(`Monetary summation overflow in sumPaise`);
    }
  }
  return total === BIGINT_ZERO ? 0 : Number(total);
}

/**
 * Exact summation of rupee amounts executed in integer paise.
 * Returns rupee amount with 2 decimal places.
 */
export function sumMoney(amounts: ReadonlyArray<MonetaryInput>): number {
  let total = BIGINT_ZERO;
  for (const amt of amounts) {
    const p = BigInt(toPaise(amt));
    total += p;
    if (absBigInt(total) > MAX_SAFE_BIGINT) {
      throw new RangeError(`Monetary summation overflow in sumMoney`);
    }
  }
  return fromPaise(total === BIGINT_ZERO ? 0 : Number(total));
}

/**
 * Exact monetary multiplication: (amount * factor) executed via integer paise
 * and deterministic BigInt half-away-from-zero rounding.
 * Returns rupee amount with 2 decimal places.
 */
export function multiplyMoney(amount: MonetaryInput, factor: MonetaryInput): number {
  const amountPaise = toPaise(amount);
  const productPaise = multiplyPaiseByDecimal(amountPaise, factor);
  return fromPaise(productPaise);
}

/**
 * Calculate line item total in canonical integer paise:
 * lineTotalPaise = max(0, round(quantity * unitPricePaise) - discountPaise)
 *
 * Strict contract: Returns INTEGER PAISE (e.g., 3 * ₹10.25 = 3075 paise).
 * Throws explicit errors for negative, malformed, non-finite, or overflowing arguments.
 */
export function calculateLineTotalPaise(
  quantity: MonetaryInput,
  unitPrice: MonetaryInput,
  discount: MonetaryInput = 0
): number {
  const parsedQty = parseDecimal(quantity, 'line quantity');
  if (parsedQty.coeff < BIGINT_ZERO) {
    throw new RangeError(`Line quantity cannot be negative: ${quantity}`);
  }

  const unitPricePaise = toPaise(unitPrice);
  if (unitPricePaise < 0) {
    throw new RangeError(`Line unit price cannot be negative: ${unitPrice}`);
  }

  const discountPaise = toPaise(discount);
  if (discountPaise < 0) {
    throw new RangeError(`Line discount cannot be negative: ${discount}`);
  }

  const grossPaise = multiplyPaiseByDecimal(unitPricePaise, quantity);
  if (grossPaise <= discountPaise) {
    return 0;
  }

  const net = BigInt(grossPaise) - BigInt(discountPaise);
  if (net > MAX_SAFE_BIGINT) {
    throw new RangeError(`Net line total exceeds safe integer range`);
  }

  return Number(net);
}

/**
 * Calculate line item total in Rupees:
 * Convenience wrapper returning rupees from calculateLineTotalPaise.
 */
export function calculateLineTotalRupees(
  quantity: MonetaryInput,
  unitPrice: MonetaryInput,
  discount: MonetaryInput = 0
): number {
  return fromPaise(calculateLineTotalPaise(quantity, unitPrice, discount));
}
