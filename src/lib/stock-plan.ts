/**
 * Stock movement planning (Phase 1 foundation).
 *
 * This module turns a unit-aware user action into an immutable plan:
 *
 *   input unit + quantity
 *     -> conversion factor + base quantity
 *     -> stock-unit delta
 *     -> resulting balance + version
 *
 * It deliberately performs **no writes**. Phase 2/5 will execute the plan
 * through an atomic server-side function; keeping the decision pure makes the
 * oversell rule, precision rule and idempotency key testable today.
 *
 * The command shape is also the future offline-queue payload. It carries the
 * idempotency key and the unit snapshot at the time the cashier acted, so a
 * replay after an item configuration change still means what the user saw.
 */

import type {
  InventoryItem,
  StockMovementType,
  StockReferenceType,
} from './types.ts';
import {
  assertConvertible,
  fromBase,
  resolveItemUnits,
  resolveUnit,
  toBase,
  type BaseUnit,
} from './units.ts';

export class InvalidStockQuantityError extends Error {
  readonly quantity: number;

  constructor(quantity: number) {
    super(`Stock quantity must be a finite positive number (received ${quantity})`);
    this.name = 'InvalidStockQuantityError';
    this.quantity = quantity;
  }
}

export class InsufficientStockError extends Error {
  readonly itemId: string;
  readonly availableBase: number;
  readonly requestedBase: number;
  readonly stockUnit: string;

  constructor(
    itemId: string,
    availableBase: number,
    requestedBase: number,
    stockUnit: string
  ) {
    super(
      `Insufficient stock for item ${itemId}: available ${availableBase} base units, requested ${requestedBase}`
    );
    this.name = 'InsufficientStockError';
    this.itemId = itemId;
    this.availableBase = availableBase;
    this.requestedBase = requestedBase;
    this.stockUnit = stockUnit;
  }
}

export class StaleStockVersionError extends Error {
  readonly expectedVersion: number;
  readonly actualVersion: number;

  constructor(expectedVersion: number, actualVersion: number) {
    super(
      `Stock version conflict: expected ${expectedVersion}, found ${actualVersion}`
    );
    this.name = 'StaleStockVersionError';
    this.expectedVersion = expectedVersion;
    this.actualVersion = actualVersion;
  }
}

export type StockDirection = 'in' | 'out';

/**
 * Future offline-queue command. `id` is the idempotency key and must be
 * generated once per user action, then reused for every retry.
 */
export interface StockMovementCommand {
  id: string;
  storeId: string;
  itemId: string;
  movementType: StockMovementType;
  direction: StockDirection;
  inputUnit: string;
  inputQuantity: number;
  occurredAt: string;
  expectedVersion?: number;
  referenceType?: StockReferenceType;
  referenceId?: string;
  notes?: string;
}

export interface StockMovementPlan {
  idempotencyKey: string;
  storeId: string;
  itemId: string;
  movementType: StockMovementType;
  direction: StockDirection;
  occurredAt: string;
  referenceType?: StockReferenceType;
  referenceId?: string;
  notes?: string;

  inputUnit: string;
  inputQuantity: number;
  inputFactor: number;
  baseUnit: BaseUnit;

  /** Signed base quantity: positive for stock in, negative for stock out. */
  quantityBase: number;
  /** Signed stock-unit quantity, at the configured stock precision. */
  stockDelta: number;
  stockUnit: string;
  stockUnitFactor: number;

  currentStock: number;
  currentStockBase: number;
  nextStock: number;
  nextStockBase: number;

  versionBefore: number;
  versionAfter: number;
}

export interface StockPlanOptions {
  /** Stock quantities use 3 decimal places (NUMERIC(18,3)). */
  stockDecimals?: number;
  /** Base quantities use 3 decimal places (NUMERIC(18,3)). */
  baseDecimals?: number;
}

function unitContext(item: InventoryItem) {
  const { fields } = resolveItemUnits(item);
  return {
    packSizeBase: fields.pack_size_base,
    baseUnit: fields.base_unit,
  };
}

function requirePositiveQuantity(quantity: number): number {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new InvalidStockQuantityError(quantity);
  }
  return quantity;
}

function requireIdempotencyKey(key: string): string {
  const trimmed = (key || '').trim();
  if (!trimmed) {
    throw new Error('Stock movement command requires an idempotency key');
  }
  return trimmed;
}

/**
 * Build a unit-aware, oversell-safe stock movement plan.
 *
 * Throws instead of clamping when:
 *   * input is not a positive finite number;
 *   * input and stock units are not convertible (dimension mismatch or
 *     package without an explicit size);
 *   * the requested quantity exceeds available stock for an outbound move;
 *   * the resulting stock-unit delta cannot be represented without rounding;
 *   * `expectedVersion` no longer matches the item.
 */
export function planStockMovement(
  item: InventoryItem,
  command: StockMovementCommand,
  options: StockPlanOptions = {}
): StockMovementPlan {
  const idempotencyKey = requireIdempotencyKey(command.id);
  const inputQuantity = requirePositiveQuantity(command.inputQuantity);
  const stockDecimals = options.stockDecimals ?? 3;
  const baseDecimals = options.baseDecimals ?? 3;

  const context = unitContext(item);
  const { stock } = resolveItemUnits(item);
  const input = resolveUnit(command.inputUnit, context);
  assertConvertible(input, stock);

  const expectedVersion = command.expectedVersion;
  const versionBefore = item.quantity_version ?? 1;
  if (
    expectedVersion !== undefined &&
    Number.isFinite(expectedVersion) &&
    expectedVersion !== versionBefore
  ) {
    throw new StaleStockVersionError(expectedVersion, versionBefore);
  }

  const quantityBasePositive = toBase(
    inputQuantity,
    input.unit,
    context,
    { decimals: baseDecimals }
  );
  const quantityBase =
    command.direction === 'in' ? quantityBasePositive : -quantityBasePositive;

  const currentStockBase =
    typeof item.current_stock_base === 'number' && Number.isFinite(item.current_stock_base)
      ? item.current_stock_base
      : toBase(
          item.current_stock,
          stock.unit,
          context,
          { decimals: baseDecimals }
        );
  const nextStockBase = currentStockBase + quantityBase;

  if (command.direction === 'out' && nextStockBase < -1e-9) {
    throw new InsufficientStockError(
      item.id,
      currentStockBase,
      quantityBasePositive,
      stock.unit
    );
  }

  // Reject negative stock rather than silently clamping it to zero.
  if (nextStockBase < -1e-9) {
    throw new InsufficientStockError(
      item.id,
      currentStockBase,
      quantityBasePositive,
      stock.unit
    );
  }

  const stockDelta = fromBase(quantityBase, stock.unit, context, {
    decimals: stockDecimals,
  });
  const nextStock = fromBase(nextStockBase, stock.unit, context, {
    decimals: stockDecimals,
  });

  return {
    idempotencyKey,
    storeId: command.storeId,
    itemId: command.itemId,
    movementType: command.movementType,
    direction: command.direction,
    occurredAt: command.occurredAt,
    referenceType: command.referenceType,
    referenceId: command.referenceId,
    notes: command.notes,

    inputUnit: input.unit,
    inputQuantity,
    inputFactor: input.factorToBase,
    baseUnit: input.baseUnit,

    quantityBase,
    stockDelta,
    stockUnit: stock.unit,
    stockUnitFactor: stock.factorToBase,

    currentStock: item.current_stock,
    currentStockBase,
    nextStock,
    nextStockBase,

    versionBefore,
    versionAfter: versionBefore + 1,
  };
}

/**
 * Snapshot fields ready to attach to a `StockMovement` row.
 */
export function stockPlanSnapshot(plan: StockMovementPlan) {
  return {
    unit: plan.inputUnit,
    unit_factor: plan.inputFactor,
    base_unit: plan.baseUnit,
    quantity_base: plan.quantityBase,
    stock_unit: plan.stockUnit,
    stock_unit_factor: plan.stockUnitFactor,
  };
}
