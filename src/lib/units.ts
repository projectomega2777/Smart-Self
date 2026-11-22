/**
 * Unit conversion foundation.
 *
 * The database keeps one human-facing **stock unit** per inventory item
 * (`inventory_items.unit`). This module adds the canonical arithmetic layer:
 *
 *   mass    -> base `g`   (kg = 1000)
 *   volume  -> base `ml`  (L  = 1000)
 *   count   -> base `pcs` (pcs = 1, packages need an explicit pack size)
 *
 * Rules:
 *   * Never convert across dimensions (kg -> ml is an error, not a guess).
 *   * Never infer a pack size from a product name. A package unit converts
 *     only when the item has an explicit `pack_size_base` and `base_unit`.
 *   * Never silently round a value that cannot be represented at the target
 *     precision. Callers may opt into display rounding explicitly.
 *   * Factor arithmetic uses decimal-safe scaled integers.
 *
 * This module is deliberately pure: no React, no Supabase, no storage.
 */

import {
  canonicalUnit,
  normalizeUnit,
  type UnitOption,
} from './categories.ts';

export const BASE_UNITS = ['g', 'ml', 'pcs'] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

export type Dimension = 'mass' | 'volume' | 'count';

/** Base quantities are stored with three decimal places (grams/ml/pieces). */
export const BASE_QUANTITY_DECIMALS = 3;
/** Conversion factors are stored with six decimal places. */
export const FACTOR_DECIMALS = 6;
/** Default result precision for converted quantities. */
export const DEFAULT_QUANTITY_DECIMALS = 3;

const PACKAGE_UNITS: ReadonlySet<UnitOption> = new Set<UnitOption>([
  'pack',
  'box',
  'bag',
  'pouch',
  'cup',
  'bottle',
]);

const EPSILON = 1e-9;

// ─── Errors ──────────────────────────────────────────────────────────────────

export class UnitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnitError';
  }
}

export class UnknownUnitError extends UnitError {
  readonly value: string;

  constructor(value?: string | null) {
    super(`Unknown unit "${value ?? ''}"`);
    this.name = 'UnknownUnitError';
    this.value = value ?? '';
  }
}

export class UnitConfigurationError extends UnitError {
  constructor(message: string) {
    super(message);
    this.name = 'UnitConfigurationError';
  }
}

export class UnitDimensionError extends UnitError {
  readonly from: UnitResolution;
  readonly to: UnitResolution;

  constructor(from: UnitResolution, to: UnitResolution) {
    super(
      `Cannot convert ${from.unit} (${from.dimension}) to ${to.unit} (${to.dimension})`
    );
    this.name = 'UnitDimensionError';
    this.from = from;
    this.to = to;
  }
}

export class UnitConversionError extends UnitError {
  constructor(message: string) {
    super(message);
    this.name = 'UnitConversionError';
  }
}

export class UnitPrecisionError extends UnitError {
  readonly value: number;
  readonly decimals: number;

  constructor(value: number, decimals: number, unit: string) {
    super(
      `Value ${value} ${unit} needs more than ${decimals} decimal place(s) and cannot be stored without rounding`
    );
    this.name = 'UnitPrecisionError';
    this.value = value;
    this.decimals = decimals;
  }
}

// ─── Resolutions ─────────────────────────────────────────────────────────────

export interface UnitContext {
  /** Explicit net content of one package unit, in `baseUnit`. */
  packSizeBase?: number | null;
  /** Canonical base unit for a package unit (g, ml or pcs). */
  baseUnit?: BaseUnit | null;
}

export interface UnitResolution {
  unit: UnitOption;
  dimension: Dimension;
  baseUnit: BaseUnit;
  factorToBase: number;
  /** pack, box, bag, pouch, cup */
  isPackage: boolean;
  /**
   * True when `factorToBase` is universal (kg/g/L/ml/pcs) or comes from an
   * explicit per-item pack size. Cross-count conversion is refused when a
   * package unit lacks this.
   */
  hasExplicitFactor: boolean;
}

export interface ConversionOptions {
  /** Result decimal places. Defaults to 3. */
  decimals?: number;
  /** Throw instead of rounding when the exact result is not representable. */
  strict?: boolean;
}

export interface UnitSnapshot {
  unit: UnitOption;
  unit_factor: number;
  base_unit: BaseUnit;
  dimension: Dimension;
  quantity: number;
  quantity_base: number;
}

// ─── Basic helpers ───────────────────────────────────────────────────────────

export function isBaseUnit(value: unknown): value is BaseUnit {
  return (
    typeof value === 'string' &&
    (BASE_UNITS as readonly string[]).includes(value)
  );
}

export function isPackageUnit(unit: string): boolean {
  const canonical = canonicalUnit(unit);
  return canonical ? PACKAGE_UNITS.has(canonical) : false;
}

export function dimensionOfBaseUnit(baseUnit: BaseUnit): Dimension {
  if (baseUnit === 'g') return 'mass';
  if (baseUnit === 'ml') return 'volume';
  return 'count';
}

export function defaultBaseUnitFor(unit: string): BaseUnit {
  const canonical = canonicalUnit(unit);
  if (canonical === 'kg' || canonical === 'g') return 'g';
  if (canonical === 'L' || canonical === 'ml') return 'ml';
  return 'pcs';
}

function requireFinitePositive(value: unknown, label: string): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new UnitConfigurationError(`${label} must be a positive number`);
  }
  return num;
}

function roundToDecimals(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Math.sign(value) * EPSILON) * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function hasAtMostDecimals(value: number, decimals: number): boolean {
  const factor = 10 ** decimals;
  const scaled = value * factor;
  return Math.abs(scaled - Math.round(scaled)) <= 1e-5;
}

function ensureFinite(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new UnitError(`${label} must be a finite number`);
  }
  return value;
}

// ─── Resolution ──────────────────────────────────────────────────────────────

/**
 * Resolve a unit label into its dimension, base unit and factor.
 *
 * Package units (`pack`, `box`, ...) are count units unless the caller
 * supplies both `packSizeBase` and `baseUnit`. A package without an explicit
 * size is still a valid count unit, but it cannot be converted to `pcs`
 * because the pack size is unknown.
 */
export function resolveUnit(
  unit: string | null | undefined,
  context: UnitContext = {}
): UnitResolution {
  const canonical = canonicalUnit(unit);
  if (!canonical) throw new UnknownUnitError(unit);

  const packageUnit = PACKAGE_UNITS.has(canonical);
  const rawPackSize = context.packSizeBase;
  const explicitBase = context.baseUnit;
  const packSize =
    rawPackSize === null || rawPackSize === undefined
      ? null
      : requireFinitePositive(rawPackSize, 'packSizeBase');

  if (packageUnit) {
    if (packSize !== null && !explicitBase) {
      throw new UnitConfigurationError(
        `Unit "${canonical}" has a pack size but no base unit; set base_unit to g, ml or pcs`
      );
    }
    if (packSize === null && explicitBase && explicitBase !== 'pcs') {
      throw new UnitConfigurationError(
        `Unit "${canonical}" declares base unit "${explicitBase}" but has no pack_size_base`
      );
    }

    if (packSize !== null && explicitBase) {
      if (!isBaseUnit(explicitBase)) {
        throw new UnitConfigurationError(
          `Invalid base_unit "${explicitBase}" for "${canonical}"`
        );
      }
      return {
        unit: canonical,
        dimension: dimensionOfBaseUnit(explicitBase),
        baseUnit: explicitBase,
        factorToBase: packSize,
        isPackage: true,
        hasExplicitFactor: true,
      };
    }

    // A package with no declared net content is a count of packages.
    return {
      unit: canonical,
      dimension: 'count',
      baseUnit: 'pcs',
      factorToBase: 1,
      isPackage: true,
      hasExplicitFactor: false,
    };
  }

  switch (canonical) {
    case 'kg':
      return {
        unit: canonical,
        dimension: 'mass',
        baseUnit: 'g',
        factorToBase: 1000,
        isPackage: false,
        hasExplicitFactor: true,
      };
    case 'g':
      return {
        unit: canonical,
        dimension: 'mass',
        baseUnit: 'g',
        factorToBase: 1,
        isPackage: false,
        hasExplicitFactor: true,
      };
    case 'L':
      return {
        unit: canonical,
        dimension: 'volume',
        baseUnit: 'ml',
        factorToBase: 1000,
        isPackage: false,
        hasExplicitFactor: true,
      };
    case 'ml':
      return {
        unit: canonical,
        dimension: 'volume',
        baseUnit: 'ml',
        factorToBase: 1,
        isPackage: false,
        hasExplicitFactor: true,
      };
    case 'pcs':
      return {
        unit: canonical,
        dimension: 'count',
        baseUnit: 'pcs',
        factorToBase: 1,
        isPackage: false,
        hasExplicitFactor: true,
      };
    default:
      // UNIT_OPTIONS is exhaustive above; this protects future additions.
      throw new UnknownUnitError(canonical);
  }
}

/**
 * Throws when two resolutions cannot be converted safely.
 */
export function assertConvertible(
  from: UnitResolution,
  to: UnitResolution
): void {
  if (from.dimension !== to.dimension || from.baseUnit !== to.baseUnit) {
    throw new UnitDimensionError(from, to);
  }

  if (from.dimension === 'count' && from.unit !== to.unit) {
    if (!from.hasExplicitFactor || !to.hasExplicitFactor) {
      throw new UnitConversionError(
        `Cannot convert ${from.unit} to ${to.unit}: an explicit pack size is required for package units`
      );
    }
  }
}

// ─── Conversion ──────────────────────────────────────────────────────────────

/**
 * Convert a quantity in `unit` to the canonical base unit.
 */
export function toBase(
  quantity: number,
  unit: string,
  context: UnitContext = {},
  options: ConversionOptions = {}
): number {
  ensureFinite(quantity, 'quantity');
  const resolution = resolveUnit(unit, context);
  const exact = quantity * resolution.factorToBase;
  const decimals = options.decimals ?? BASE_QUANTITY_DECIMALS;
  const strict = options.strict ?? true;

  if (strict && !hasAtMostDecimals(exact, decimals)) {
    throw new UnitPrecisionError(exact, decimals, resolution.baseUnit);
  }

  return roundToDecimals(exact, decimals);
}

/**
 * Convert a base-unit quantity back into `unit`.
 */
export function fromBase(
  baseQuantity: number,
  unit: string,
  context: UnitContext = {},
  options: ConversionOptions = {}
): number {
  ensureFinite(baseQuantity, 'baseQuantity');
  const resolution = resolveUnit(unit, context);
  const exact = baseQuantity / resolution.factorToBase;
  const decimals = options.decimals ?? DEFAULT_QUANTITY_DECIMALS;
  const strict = options.strict ?? true;

  if (strict && !hasAtMostDecimals(exact, decimals)) {
    throw new UnitPrecisionError(exact, decimals, resolution.unit);
  }

  return roundToDecimals(exact, decimals);
}

/**
 * Convert between two units of the same dimension.
 *
 * @example
 * convert(0.5, 'kg', 'g')   // 500
 * convert(250, 'ml', 'L')   // 0.25
 * convert(1, 'pack', 'g', { packSizeBase: 100, baseUnit: 'g' }) // 100
 */
export function convert(
  quantity: number,
  fromUnit: string,
  toUnit: string,
  context: UnitContext = {},
  options: ConversionOptions = {}
): number {
  ensureFinite(quantity, 'quantity');

  const from = resolveUnit(fromUnit, context);
  const to = resolveUnit(toUnit, context);
  assertConvertible(from, to);

  const exactBase = quantity * from.factorToBase;
  const exactTarget = exactBase / to.factorToBase;
  const decimals = options.decimals ?? DEFAULT_QUANTITY_DECIMALS;
  const strict = options.strict ?? true;

  if (strict && !hasAtMostDecimals(exactBase, BASE_QUANTITY_DECIMALS)) {
    throw new UnitPrecisionError(
      exactBase,
      BASE_QUANTITY_DECIMALS,
      from.baseUnit
    );
  }
  if (strict && !hasAtMostDecimals(exactTarget, decimals)) {
    throw new UnitPrecisionError(exactTarget, decimals, to.unit);
  }

  return roundToDecimals(exactTarget, decimals);
}

// ─── Item configuration ──────────────────────────────────────────────────────

/**
 * Structural subset of an inventory item used by unit resolution. Kept
 * separate from `types.ts` so this module stays pure and import-safe.
 */
export interface InventoryUnitFields {
  unit?: string | null;
  base_unit?: BaseUnit | null;
  stock_unit_factor?: number | null;
  purchase_unit?: string | null;
  purchase_unit_factor?: number | null;
  sale_unit?: string | null;
  sale_unit_factor?: number | null;
  pack_size_base?: number | null;
}

export interface DerivedUnitFields {
  unit: UnitOption;
  base_unit: BaseUnit;
  stock_unit_factor: number;
  purchase_unit: UnitOption;
  purchase_unit_factor: number;
  sale_unit: UnitOption;
  sale_unit_factor: number;
  pack_size_base: number | null;
}

export interface ItemUnitResolution {
  fields: DerivedUnitFields;
  stock: UnitResolution;
  purchase: UnitResolution;
  sale: UnitResolution;
}

function validPackSize(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

function deriveFactor(
  unit: UnitOption,
  baseUnit: BaseUnit,
  packSize: number | null,
  storedFactor?: number | null
): number {
  if (PACKAGE_UNITS.has(unit)) {
    if (packSize !== null) return packSize;
    if (
      storedFactor !== null &&
      storedFactor !== undefined &&
      Number.isFinite(storedFactor) &&
      storedFactor > 0
    ) {
      return storedFactor;
    }
    return 1;
  }

  return resolveUnit(unit, { baseUnit, packSizeBase: packSize }).factorToBase;
}

/**
 * Fill identity/default conversion metadata for an item.
 *
 * Existing products get identity conversions:
 *   kg -> base g, factor 1000
 *   L  -> base ml, factor 1000
 *   g/ml/pcs -> factor 1
 *   pack/box/... without a pack size -> count, factor 1
 *
 * A package with an explicit `pack_size_base` converts using that size.
 */
export function deriveUnitFields(
  item: InventoryUnitFields
): DerivedUnitFields {
  const unit = normalizeUnit(item.unit);
  const packSize = validPackSize(item.pack_size_base);
  const packageUnit = PACKAGE_UNITS.has(unit);

  const declaredBase = isBaseUnit(item.base_unit) ? item.base_unit : null;
  if (packageUnit && packSize !== null && !declaredBase) {
    throw new UnitConfigurationError(
      `Unit "${unit}" has a pack size but no base unit; set base_unit to g, ml or pcs`
    );
  }
  if (!packageUnit && declaredBase && declaredBase !== defaultBaseUnitFor(unit)) {
    throw new UnitConfigurationError(
      `Unit "${unit}" must use base unit "${defaultBaseUnitFor(unit)}", not "${declaredBase}"`
    );
  }
  if (!packageUnit && packSize !== null) {
    throw new UnitConfigurationError(
      `pack_size_base is only valid for package units, not "${unit}"`
    );
  }

  const baseUnit: BaseUnit = declaredBase ?? defaultBaseUnitFor(unit);

  // Universal units have fixed canonical factors. Package units may carry an
  // explicit size/factor.
  const stockFactor = deriveFactor(
    unit,
    baseUnit,
    packSize,
    item.stock_unit_factor
  );

  const purchaseUnit = normalizeUnit(item.purchase_unit ?? unit);
  const saleUnit = normalizeUnit(item.sale_unit ?? unit);

  return {
    unit,
    base_unit: baseUnit,
    stock_unit_factor: stockFactor,
    purchase_unit: purchaseUnit,
    purchase_unit_factor: deriveFactor(
      purchaseUnit,
      baseUnit,
      packSize,
      item.purchase_unit_factor
    ),
    sale_unit: saleUnit,
    sale_unit_factor: deriveFactor(
      saleUnit,
      baseUnit,
      packSize,
      item.sale_unit_factor
    ),
    pack_size_base: packSize,
  };
}

function applyStoredPackageFactor(
  resolution: UnitResolution,
  storedFactor?: number | null
): UnitResolution {
  if (!resolution.isPackage) return resolution;
  // An explicit pack size is authoritative. A stored factor only fills the gap
  // for legacy package rows that were configured before pack sizes existed.
  if (resolution.hasExplicitFactor) return resolution;
  if (
    storedFactor === null ||
    storedFactor === undefined ||
    !Number.isFinite(storedFactor) ||
    storedFactor <= 0
  ) {
    return resolution;
  }
  return {
    ...resolution,
    factorToBase: storedFactor,
    hasExplicitFactor: true,
  };
}

/**
 * Resolve the stock, purchase and sale units for an item, including stored
 * package factors. Use this instead of reading `item.unit` arithmetic
 * directly.
 */
export function resolveItemUnits(item: InventoryUnitFields): ItemUnitResolution {
  const fields = deriveUnitFields(item);

  const stock = applyStoredPackageFactor(
    resolveUnit(fields.unit, {
      packSizeBase: fields.pack_size_base,
      baseUnit: fields.base_unit,
    }),
    item.stock_unit_factor
  );
  const purchase = applyStoredPackageFactor(
    resolveUnit(fields.purchase_unit, {
      packSizeBase: fields.pack_size_base,
      baseUnit: fields.base_unit,
    }),
    item.purchase_unit_factor
  );
  const sale = applyStoredPackageFactor(
    resolveUnit(fields.sale_unit, {
      packSizeBase: fields.pack_size_base,
      baseUnit: fields.base_unit,
    }),
    item.sale_unit_factor
  );

  return { fields, stock, purchase, sale };
}

/**
 * Convert a quantity expressed in any configured unit of this item into its
 * stock unit.
 */
export function convertItemQuantity(
  quantity: number,
  fromUnit: string,
  toUnit: string,
  item: InventoryUnitFields,
  options: ConversionOptions = {}
): number {
  const { fields } = resolveItemUnits(item);
  return convert(
    quantity,
    fromUnit,
    toUnit,
    {
      packSizeBase: fields.pack_size_base,
      baseUnit: fields.base_unit,
    },
    options
  );
}

/**
 * Convert a quantity to base units using the item's configuration.
 */
export function itemQuantityToBase(
  quantity: number,
  unit: string,
  item: InventoryUnitFields,
  options: ConversionOptions = {}
): number {
  const { fields } = resolveItemUnits(item);
  return toBase(
    quantity,
    unit,
    {
      packSizeBase: fields.pack_size_base,
      baseUnit: fields.base_unit,
    },
    options
  );
}

/**
 * Convert base units back to a unit using the item's configuration.
 */
export function itemQuantityFromBase(
  baseQuantity: number,
  unit: string,
  item: InventoryUnitFields,
  options: ConversionOptions = {}
): number {
  const { fields } = resolveItemUnits(item);
  return fromBase(
    baseQuantity,
    unit,
    {
      packSizeBase: fields.pack_size_base,
      baseUnit: fields.base_unit,
    },
    options
  );
}

/**
 * Build the immutable unit snapshot that transaction lines should store.
 */
export function createUnitSnapshot(
  quantity: number,
  unit: string,
  context: UnitContext = {},
  options: ConversionOptions = {}
): UnitSnapshot {
  const resolution = resolveUnit(unit, context);
  const quantityBase = toBase(quantity, unit, context, options);

  return {
    unit: resolution.unit,
    unit_factor: resolution.factorToBase,
    base_unit: resolution.baseUnit,
    dimension: resolution.dimension,
    quantity,
    quantity_base: quantityBase,
  };
}

// ─── Validation ──────────────────────────────────────────────────────────────

export interface UnitConfigurationIssue {
  field: string;
  message: string;
}

/**
 * Non-throwing configuration audit for an item. Useful at save time and in
 * migration dry-runs.
 */
export function validateUnitConfiguration(
  item: InventoryUnitFields
): UnitConfigurationIssue[] {
  const issues: UnitConfigurationIssue[] = [];

  let fields: DerivedUnitFields;
  try {
    fields = deriveUnitFields(item);
  } catch (error) {
    return [
      {
        field: 'unit',
        message: error instanceof Error ? error.message : 'Invalid unit',
      },
    ];
  }

  if (
    item.pack_size_base !== null &&
    item.pack_size_base !== undefined &&
    (!Number.isFinite(Number(item.pack_size_base)) ||
      Number(item.pack_size_base) <= 0)
  ) {
    issues.push({
      field: 'pack_size_base',
      message: 'Pack size must be a positive number',
    });
  }

  if (
    isPackageUnit(fields.unit) &&
    fields.base_unit !== 'pcs' &&
    fields.pack_size_base === null
  ) {
    issues.push({
      field: 'pack_size_base',
      message: `Unit "${fields.unit}" uses base unit "${fields.base_unit}" but has no pack size`,
    });
  }

  if (
    !isPackageUnit(fields.unit) &&
    item.stock_unit_factor !== null &&
    item.stock_unit_factor !== undefined &&
    Number.isFinite(Number(item.stock_unit_factor)) &&
    Number(item.stock_unit_factor) > 0 &&
    Math.abs(Number(item.stock_unit_factor) - fields.stock_unit_factor) > EPSILON
  ) {
    issues.push({
      field: 'stock_unit_factor',
      message: `Unit "${fields.unit}" has a fixed factor of ${fields.stock_unit_factor}`,
    });
  }

  const dimensions = new Set<Dimension>();
  for (const [field, unit] of [
    ['unit', fields.unit],
    ['purchase_unit', fields.purchase_unit],
    ['sale_unit', fields.sale_unit],
  ] as const) {
    try {
      dimensions.add(
        resolveUnit(unit, {
          packSizeBase: fields.pack_size_base,
          baseUnit: fields.base_unit,
        }).dimension
      );
    } catch (error) {
      issues.push({
        field,
        message: error instanceof Error ? error.message : 'Invalid unit',
      });
    }
  }

  if (dimensions.size > 1) {
    issues.push({
      field: 'sale_unit',
      message:
        'Stock, purchase and sale units must share one dimension (mass, volume or count)',
    });
  }

  return issues;
}
