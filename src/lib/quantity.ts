/**
 * Decimal-safe stock quantity helpers.
 *
 * Stock quantities are stored as `NUMERIC(12, 2)` in PostgreSQL and as plain
 * JS numbers in the local cache. Every arithmetic path (manual quick add,
 * GRN, purchase returns, sales) funnels through these helpers so that
 * fractional stock never accumulates binary floating-point noise
 * (e.g. `0.1 + 0.2 === 0.30000000000000004`) and never silently rounds.
 *
 * Two decimal places match the database column scale, so a value accepted by
 * the UI is exactly the value persisted and reported.
 */

/** Number of decimal places supported by the stock columns. */
export const QUANTITY_SCALE = 100;

/**
 * Rounds a raw value to the supported precision and returns a normal number.
 * Non-finite input (empty input, `NaN`, `Infinity`) becomes `0`.
 */
export function normalizeQuantity(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 0;

  const scaled = Math.round(num * QUANTITY_SCALE);
  // Normalise `-0` to `0` so serialised rows never contain "-0".
  return scaled === 0 ? 0 : scaled / QUANTITY_SCALE;
}

/**
 * Normalises a value and clamps negatives to zero. Use for stock levels that
 * must never be negative.
 */
export function clampQuantity(value: unknown): number {
  return Math.max(0, normalizeQuantity(value));
}

/**
 * Applies a signed delta to a stock level without floating-point drift and
 * clamps the result at zero.
 *
 * `applyStockDelta(10, 1.5) === 11.5`
 * `applyStockDelta(12.5, -0.5) === 12`
 * `applyStockDelta(0, -1) === 0`
 */
export function applyStockDelta(current: unknown, delta: unknown): number {
  const base = normalizeQuantity(current);
  const change = normalizeQuantity(delta);
  const scaled =
    Math.round(base * QUANTITY_SCALE) + Math.round(change * QUANTITY_SCALE);
  return scaled <= 0 ? 0 : scaled / QUANTITY_SCALE;
}

/**
 * GRN "healthy" quantity: received minus damaged, never negative, exact to
 * two decimals.
 */
export function healthyQuantity(received: unknown, damaged: unknown = 0): number {
  return clampQuantity(
    normalizeQuantity(received) - normalizeQuantity(damaged)
  );
}

/**
 * Sums a list of quantities without floating-point drift.
 */
export function sumQuantities(values: Array<number | string>): number {
  const scaled = values.reduce<number>(
    (total, value) =>
      total + Math.round(normalizeQuantity(value) * QUANTITY_SCALE),
    0
  );
  return scaled === 0 ? 0 : scaled / QUANTITY_SCALE;
}

/**
 * Human-readable quantity: whole numbers stay whole (`2`, not `2.00`) and
 * fractions keep the shortest exact form (`1.5`, not `1.50`; `0.5`, not
 * `0.50`). Trailing zeros are dropped by normalisation.
 */
export function formatQuantity(value: unknown): string {
  return String(normalizeQuantity(value));
}
