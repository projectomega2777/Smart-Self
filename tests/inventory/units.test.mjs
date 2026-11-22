/**
 * Phase 1 — unit conversion foundation.
 *
 * Covers the approved contract:
 *   mass -> g (kg = 1000), volume -> ml (L = 1000), count -> pcs,
 *   package units convert only with an explicit pack size,
 *   cross-dimension conversion is refused,
 *   precision loss is an error unless the caller opts into rounding,
 *   identity defaults preserve existing product behaviour.
 *
 * Run with:
 *   node --experimental-strip-types --test tests/inventory/units.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertConvertible,
  convert,
  createUnitSnapshot,
  defaultBaseUnitFor,
  deriveUnitFields,
  fromBase,
  isBaseUnit,
  isPackageUnit,
  itemQuantityFromBase,
  itemQuantityToBase,
  resolveItemUnits,
  resolveUnit,
  toBase,
  validateUnitConfiguration,
  UnitConfigurationError,
  UnitConversionError,
  UnitDimensionError,
  UnitPrecisionError,
  UnknownUnitError,
} from '../../src/lib/units.ts';
import {
  InvalidUnitError,
  canonicalUnit,
  normalizeUnit,
  normalizeUnitSafe,
  requireUnit,
} from '../../src/lib/categories.ts';
import {
  InsufficientStockError,
  InvalidStockQuantityError,
  StaleStockVersionError,
  planStockMovement,
  stockPlanSnapshot,
} from '../../src/lib/stock-plan.ts';

function makeItem(overrides = {}) {
  return {
    id: 'item-1',
    store_id: 'store-1',
    name: 'Test item',
    category: 'Other',
    current_stock: 10,
    min_stock_threshold: 1,
    unit: 'pcs',
    cost_price: 10,
    selling_price: 12,
    expiry_date: '2027-01-01',
    ...overrides,
  };
}

function makeCommand(overrides = {}) {
  return {
    id: 'cmd-1',
    storeId: 'store-1',
    itemId: 'item-1',
    movementType: 'manual_adjustment',
    direction: 'in',
    inputUnit: 'pcs',
    inputQuantity: 1,
    occurredAt: '2026-11-19T10:00:00.000Z',
    ...overrides,
  };
}

// ─── Unit labels ─────────────────────────────────────────────────────────────

test('strict unit normalization canonicalizes labels and rejects unknowns', () => {
  assert.equal(normalizeUnit('KG'), 'kg');
  assert.equal(normalizeUnit('Ltr'), 'L');
  assert.equal(normalizeUnit('gram'), 'g');
  assert.equal(normalizeUnit('piece'), 'pcs');
  assert.equal(normalizeUnit('packets'), 'pack');
  assert.equal(normalizeUnit('bottle'), 'bottle');
  assert.equal(normalizeUnit('bottles'), 'bottle');
  assert.equal(normalizeUnit(undefined), 'pcs');
  assert.equal(normalizeUnit(''), 'pcs');

  assert.throws(() => normalizeUnit('dozen'), InvalidUnitError);
  assert.throws(() => normalizeUnit('barrel'), InvalidUnitError);
});

test('tolerant helpers never throw and never imply a conversion', () => {
  assert.equal(normalizeUnitSafe('dozen'), 'pcs');
  assert.equal(normalizeUnitSafe('KG'), 'kg');
  assert.equal(canonicalUnit('dozen'), null);
  assert.equal(canonicalUnit('ml'), 'ml');

  assert.equal(requireUnit(''), 'pcs');
  assert.equal(requireUnit('kg'), 'kg');
  assert.equal(requireUnit('bottle'), 'bottle');
  assert.throws(() => requireUnit('barrel', 'purchase_unit'), (error) => {
    assert.ok(error instanceof InvalidUnitError);
    assert.equal(error.field, 'purchase_unit');
    assert.match(error.message, /purchase_unit/);
    return true;
  });

  // `dozen` is deliberately unmapped: turning it into `pcs` would change a
  // count of 12 into 1.
  assert.equal(canonicalUnit('dozen'), null);
});

// ─── Resolution matrix ───────────────────────────────────────────────────────

test('resolves universal units to their canonical base', () => {
  const cases = [
    ['kg', 'mass', 'g', 1000],
    ['g', 'mass', 'g', 1],
    ['L', 'volume', 'ml', 1000],
    ['ml', 'volume', 'ml', 1],
    ['pcs', 'count', 'pcs', 1],
  ];

  for (const [unit, dimension, baseUnit, factor] of cases) {
    const resolved = resolveUnit(unit);
    assert.equal(resolved.unit, unit);
    assert.equal(resolved.dimension, dimension);
    assert.equal(resolved.baseUnit, baseUnit);
    assert.equal(resolved.factorToBase, factor);
    assert.equal(resolved.isPackage, false);
    assert.equal(resolved.hasExplicitFactor, true);
  }
});

test('package units are counts unless an explicit pack size is configured', () => {
  for (const unit of ['pack', 'box', 'bag', 'pouch', 'cup', 'bottle']) {
    const bare = resolveUnit(unit);
    assert.equal(bare.dimension, 'count');
    assert.equal(bare.baseUnit, 'pcs');
    assert.equal(bare.factorToBase, 1);
    assert.equal(bare.isPackage, true);
    assert.equal(bare.hasExplicitFactor, false);

    const sized = resolveUnit(unit, { packSizeBase: 500, baseUnit: 'g' });
    assert.equal(sized.dimension, 'mass');
    assert.equal(sized.baseUnit, 'g');
    assert.equal(sized.factorToBase, 500);
    assert.equal(sized.isPackage, true);
    assert.equal(sized.hasExplicitFactor, true);
  }

  assert.throws(() => resolveUnit('barrel'), UnknownUnitError);
  assert.equal(defaultBaseUnitFor('kg'), 'g');
  assert.equal(defaultBaseUnitFor('ml'), 'ml');
  assert.equal(defaultBaseUnitFor('pack'), 'pcs');
  assert.equal(defaultBaseUnitFor('bottle'), 'pcs');
  assert.equal(isBaseUnit('g'), true);
  assert.equal(isBaseUnit('kg'), false);
  assert.equal(isPackageUnit('box'), true);
  assert.equal(isPackageUnit('bottle'), true);
  assert.equal(isPackageUnit('pcs'), false);
});

test('a pack size requires a base unit and vice versa', () => {
  assert.throws(
    () => resolveUnit('pack', { packSizeBase: 500 }),
    UnitConfigurationError
  );
  assert.throws(
    () => resolveUnit('pack', { baseUnit: 'g' }),
    UnitConfigurationError
  );
  assert.throws(
    () => resolveUnit('pack', { packSizeBase: 0, baseUnit: 'g' }),
    UnitConfigurationError
  );
  assert.throws(
    () => resolveUnit('pack', { packSizeBase: -5, baseUnit: 'g' }),
    UnitConfigurationError
  );
});

// ─── Conversion matrix ───────────────────────────────────────────────────────

test('converts inside one dimension without changing the value', () => {
  assert.equal(toBase(2.5, 'kg'), 2500);
  assert.equal(toBase(250, 'g'), 250);
  assert.equal(toBase(1.25, 'L'), 1250);
  assert.equal(toBase(750, 'ml'), 750);
  assert.equal(toBase(7, 'pcs'), 7);

  assert.equal(fromBase(2500, 'kg'), 2.5);
  assert.equal(fromBase(1500, 'L'), 1.5);
  assert.equal(fromBase(750, 'ml'), 750);

  assert.equal(convert(0.5, 'kg', 'g'), 500);
  assert.equal(convert(500, 'g', 'kg'), 0.5);
  assert.equal(convert(250, 'ml', 'L'), 0.25);
  assert.equal(convert(1, 'L', 'ml'), 1000);
  assert.equal(convert(3, 'pcs', 'pcs'), 3);
});

test('converts package units only with an explicit net content', () => {
  assert.equal(convert(1, 'pack', 'g', { packSizeBase: 100, baseUnit: 'g' }), 100);
  assert.equal(
    convert(2, 'pack', 'pcs', { packSizeBase: 12, baseUnit: 'pcs' }),
    24
  );
  assert.equal(
    convert(24, 'pcs', 'pack', { packSizeBase: 12, baseUnit: 'pcs' }),
    2
  );
  assert.equal(
    convert(1.5, 'box', 'ml', { packSizeBase: 200, baseUnit: 'ml' }),
    300
  );
});

test('refuses dimension and ambiguous package conversions', () => {
  assert.throws(() => convert(1, 'kg', 'ml'), UnitDimensionError);
  assert.throws(() => convert(1, 'L', 'pcs'), UnitDimensionError);

  // A pack without a declared size is a count of packs, not of pieces. The
  // conversion must fail rather than assume "1 pack = 1 pcs".
  assert.throws(() => convert(1, 'pack', 'pcs'), UnitConversionError);
  assert.throws(() => convert(1, 'box', 'pack'), UnitConversionError);
  assert.throws(() => convert(1, 'pcs', 'pouch'), UnitConversionError);

  const pack = resolveUnit('pack');
  const pcs = resolveUnit('pcs');
  assert.throws(() => assertConvertible(pack, pcs), UnitConversionError);
  assert.doesNotThrow(() => assertConvertible(pcs, pcs));
});

test('never rounds silently when the result cannot be stored', () => {
  // 1.2345678 kg = 1234.5678 g, which needs four decimals in NUMERIC(18,3).
  assert.throws(
    () => toBase(1.2345678, 'kg'),
    (error) => {
      assert.ok(error instanceof UnitPrecisionError);
      assert.equal(error.decimals, 3);
      return true;
    }
  );

  // 1 g expressed in kg is 0.001, which cannot be stored in 2 decimals.
  assert.throws(() => fromBase(1, 'kg', {}, { decimals: 2 }), UnitPrecisionError);

  // Explicit opt-in to display rounding is allowed.
  assert.equal(toBase(1.2345678, 'kg', {}, { strict: false }), 1234.568);
  assert.equal(fromBase(1, 'kg', {}, { decimals: 2, strict: false }), 0);
});

// ─── Item configuration ──────────────────────────────────────────────────────

test('identity defaults preserve today\'s product behaviour', () => {
  const kg = deriveUnitFields({ unit: 'kg' });
  assert.deepEqual(kg, {
    unit: 'kg',
    base_unit: 'g',
    stock_unit_factor: 1000,
    purchase_unit: 'kg',
    purchase_unit_factor: 1000,
    sale_unit: 'kg',
    sale_unit_factor: 1000,
    pack_size_base: null,
  });

  for (const [unit, base, factor] of [
    ['g', 'g', 1],
    ['L', 'ml', 1000],
    ['ml', 'ml', 1],
    ['pcs', 'pcs', 1],
  ]) {
    const fields = deriveUnitFields({ unit });
    assert.equal(fields.base_unit, base);
    assert.equal(fields.stock_unit_factor, factor);
    assert.equal(fields.purchase_unit, unit);
    assert.equal(fields.purchase_unit_factor, factor);
    assert.equal(fields.sale_unit, unit);
    assert.equal(fields.sale_unit_factor, factor);
  }

  const pack = deriveUnitFields({ unit: 'pack' });
  assert.equal(pack.base_unit, 'pcs');
  assert.equal(pack.stock_unit_factor, 1);
  assert.equal(pack.pack_size_base, null);
});

test('package conversion uses only explicit configuration', () => {
  const sized = deriveUnitFields({
    unit: 'box',
    pack_size_base: 500,
    base_unit: 'g',
  });
  assert.equal(sized.base_unit, 'g');
  assert.equal(sized.stock_unit_factor, 500);
  assert.equal(sized.purchase_unit_factor, 500);
  assert.equal(sized.sale_unit_factor, 500);
  assert.equal(sized.pack_size_base, 500);

  assert.throws(
    () => deriveUnitFields({ unit: 'pack', pack_size_base: 500 }),
    UnitConfigurationError
  );
  assert.throws(
    () => deriveUnitFields({ unit: 'pcs', pack_size_base: 500 }),
    UnitConfigurationError
  );
  assert.throws(
    () => deriveUnitFields({ unit: 'kg', base_unit: 'ml' }),
    UnitConfigurationError
  );
  assert.throws(() => deriveUnitFields({ unit: 'dozen' }), InvalidUnitError);
});

test('resolveItemUnits applies pack size precedence over stale factors', () => {
  const kg = resolveItemUnits(makeItem({ unit: 'kg', current_stock: 10 }));
  assert.equal(kg.stock.factorToBase, 1000);
  assert.equal(kg.sale.unit, 'kg');

  const sized = resolveItemUnits(
    makeItem({
      unit: 'box',
      pack_size_base: 500,
      base_unit: 'g',
      stock_unit_factor: 250,
      sale_unit: 'g',
      sale_unit_factor: 1,
    })
  );
  // The explicit pack size wins over an inconsistent stored factor.
  assert.equal(sized.stock.factorToBase, 500);
  assert.equal(sized.sale.unit, 'g');
  assert.equal(sized.sale.factorToBase, 1);

  // Legacy package rows without a pack size may still carry an explicit
  // factor. It is used, but only because no pack size exists.
  const legacy = resolveItemUnits(
    makeItem({ unit: 'pack', stock_unit_factor: 6 })
  );
  assert.equal(legacy.stock.factorToBase, 6);
  assert.equal(legacy.stock.hasExplicitFactor, true);

  assert.equal(
    itemQuantityToBase(2, 'kg', makeItem({ unit: 'kg' })),
    2000
  );
  assert.equal(
    itemQuantityFromBase(2000, 'kg', makeItem({ unit: 'kg' })),
    2
  );
});

test('validateUnitConfiguration reports issues without throwing', () => {
  assert.deepEqual(validateUnitConfiguration({ unit: 'kg' }), []);
  assert.deepEqual(
    validateUnitConfiguration({
      unit: 'pack',
      pack_size_base: 12,
      base_unit: 'pcs',
    }),
    []
  );

  const missingSize = validateUnitConfiguration({ unit: 'pack', base_unit: 'g' });
  assert.ok(
    missingSize.some((issue) => issue.field === 'pack_size_base'),
    'pack with a non-count base unit must require a pack size'
  );

  const wrongBase = validateUnitConfiguration({ unit: 'kg', base_unit: 'ml' });
  assert.ok(wrongBase.length > 0);

  const unknown = validateUnitConfiguration({ unit: 'dozen' });
  assert.equal(unknown[0].field, 'unit');

  const negativeSize = validateUnitConfiguration({
    unit: 'pack',
    pack_size_base: -1,
    base_unit: 'pcs',
  });
  assert.ok(negativeSize.some((issue) => issue.field === 'pack_size_base'));
});

test('createUnitSnapshot records the immutable transaction facts', () => {
  const snapshot = createUnitSnapshot(2, 'kg');
  assert.deepEqual(snapshot, {
    unit: 'kg',
    unit_factor: 1000,
    base_unit: 'g',
    dimension: 'mass',
    quantity: 2,
    quantity_base: 2000,
  });

  const packed = createUnitSnapshot(3, 'pack', {
    packSizeBase: 100,
    baseUnit: 'ml',
  });
  assert.equal(packed.unit_factor, 100);
  assert.equal(packed.quantity_base, 300);
});

// ─── Stock movement planning (no writes) ─────────────────────────────────────

test('plans a kg-stocked sale in grams without losing precision', () => {
  const item = makeItem({ unit: 'kg', current_stock: 10, quantity_version: 4 });
  const plan = planStockMovement(
    item,
    makeCommand({
      direction: 'out',
      inputUnit: 'g',
      inputQuantity: 500,
      movementType: 'sale',
      referenceType: 'sale',
      referenceId: 'sale-1',
      expectedVersion: 4,
    })
  );

  assert.equal(plan.inputFactor, 1);
  assert.equal(plan.baseUnit, 'g');
  assert.equal(plan.quantityBase, -500);
  assert.equal(plan.currentStockBase, 10000);
  assert.equal(plan.nextStockBase, 9500);
  assert.equal(plan.stockDelta, -0.5);
  assert.equal(plan.stockUnit, 'kg');
  assert.equal(plan.stockUnitFactor, 1000);
  assert.equal(plan.nextStock, 9.5);
  assert.equal(plan.versionBefore, 4);
  assert.equal(plan.versionAfter, 5);

  assert.deepEqual(stockPlanSnapshot(plan), {
    unit: 'g',
    unit_factor: 1,
    base_unit: 'g',
    quantity_base: -500,
    stock_unit: 'kg',
    stock_unit_factor: 1000,
  });
});

test('rejects overselling instead of clamping stock at zero', () => {
  const item = makeItem({ current_stock: 2 });
  assert.throws(
    () =>
      planStockMovement(
        item,
        makeCommand({ direction: 'out', inputQuantity: 3 })
      ),
    (error) => {
      assert.ok(error instanceof InsufficientStockError);
      assert.equal(error.availableBase, 2);
      assert.equal(error.requestedBase, 3);
      return true;
    }
  );

  const exact = planStockMovement(
    item,
    makeCommand({ direction: 'out', inputQuantity: 2 })
  );
  assert.equal(exact.nextStock, 0);
  assert.equal(exact.nextStockBase, 0);
});

test('rejects invalid quantities, missing keys and stale versions', () => {
  const item = makeItem({ quantity_version: 3 });

  assert.throws(
    () => planStockMovement(item, makeCommand({ inputQuantity: 0 })),
    InvalidStockQuantityError
  );
  assert.throws(
    () => planStockMovement(item, makeCommand({ inputQuantity: Number.NaN })),
    InvalidStockQuantityError
  );
  assert.throws(
    () => planStockMovement(item, makeCommand({ inputQuantity: -2 })),
    InvalidStockQuantityError
  );
  assert.throws(() => planStockMovement(item, makeCommand({ id: '  ' })));
  assert.throws(
    () => planStockMovement(item, makeCommand({ expectedVersion: 2 })),
    StaleStockVersionError
  );
});

test('refuses cross-count input and unrepresentable stock deltas', () => {
  // pcs-stocked item, 1 pack is not 1 piece without a declared pack size.
  assert.throws(
    () =>
      planStockMovement(
        makeItem({ unit: 'pcs', current_stock: 10 }),
        makeCommand({ direction: 'out', inputUnit: 'pack', inputQuantity: 1 })
      ),
    UnitConversionError
  );

  // 0.1 g out of a kg-stocked item is 0.0001 kg (4 decimals in kg), which
  // the 3-decimal stock model cannot represent. Refuse rather than silently round.
  assert.throws(
    () =>
      planStockMovement(
        makeItem({ unit: 'kg', current_stock: 10 }),
        makeCommand({ direction: 'out', inputUnit: 'g', inputQuantity: 0.1 })
      ),
    UnitPrecisionError
  );
});

test('plans 1 g sale of a kg-stocked item losslessly with 3 decimal places', () => {
  const kgItem = makeItem({
    unit: 'kg',
    current_stock: 10,
    current_stock_base: 10000,
    quantity_version: 2,
  });
  const plan = planStockMovement(
    kgItem,
    makeCommand({
      direction: 'out',
      inputUnit: 'g',
      inputQuantity: 1,
      movementType: 'sale',
    })
  );
  assert.equal(plan.quantityBase, -1);
  assert.equal(plan.stockDelta, -0.001);
  assert.equal(plan.currentStockBase, 10000);
  assert.equal(plan.nextStockBase, 9999);
  assert.equal(plan.nextStock, 9.999);
});

test('dimensional conversions: kg <-> g, L <-> ml, and pcs identity', () => {
  // kg to g
  assert.equal(convert(2.5, 'kg', 'g'), 2500);
  assert.equal(convert(0.001, 'kg', 'g'), 1);

  // g to kg
  assert.equal(convert(500, 'g', 'kg'), 0.5);
  assert.equal(convert(1, 'g', 'kg'), 0.001);
  assert.equal(convert(125, 'g', 'kg'), 0.125);

  // L to ml
  assert.equal(convert(1.5, 'L', 'ml'), 1500);
  assert.equal(convert(0.001, 'L', 'ml'), 1);

  // ml to L
  assert.equal(convert(250, 'ml', 'L'), 0.25);
  assert.equal(convert(1, 'ml', 'L'), 0.001);
  assert.equal(convert(750, 'ml', 'L'), 0.75);

  // pcs identity
  assert.equal(convert(5, 'pcs', 'pcs'), 5);
  assert.equal(convert(1, 'pcs', 'pcs'), 1);
});

test('package conversions with and without explicit net content', () => {
  // With explicit net content
  assert.equal(
    convert(2, 'pack', 'g', { packSizeBase: 500, baseUnit: 'g' }),
    1000
  );
  assert.equal(
    convert(500, 'g', 'pack', { packSizeBase: 500, baseUnit: 'g' }),
    1
  );
  assert.equal(
    convert(1, 'bottle', 'ml', { packSizeBase: 750, baseUnit: 'ml' }),
    750
  );
  assert.equal(
    convert(750, 'ml', 'bottle', { packSizeBase: 750, baseUnit: 'ml' }),
    1
  );
  assert.equal(
    convert(2, 'box', 'pcs', { packSizeBase: 24, baseUnit: 'pcs' }),
    48
  );

  // Without net content: cannot convert to base/other units
  assert.throws(
    () => convert(1, 'pack', 'pcs'),
    UnitConversionError
  );
  assert.throws(
    () => convert(1, 'bottle', 'ml'),
    UnitDimensionError
  );
  assert.throws(
    () => convert(1, 'pack', 'g'),
    UnitDimensionError
  );
});

test('unrelated item updates preserve configured conversion factors', () => {
  const original = {
    unit: 'pcs',
    base_unit: 'pcs',
    stock_unit_factor: 1,
    purchase_unit: 'box',
    purchase_unit_factor: 24,
    sale_unit: 'pcs',
    sale_unit_factor: 1,
    pack_size_base: null,
  };

  const derived = deriveUnitFields(original);
  assert.equal(derived.purchase_unit, 'box');
  assert.equal(derived.purchase_unit_factor, 24);
  assert.equal(derived.stock_unit_factor, 1);

  // An update modifying selling_price and name keeps the configured unit fields
  const updatedItem = {
    ...original,
    name: 'Updated Name',
    selling_price: 99.99,
  };
  const derivedAfterUpdate = deriveUnitFields(updatedItem);
  assert.equal(derivedAfterUpdate.purchase_unit, 'box');
  assert.equal(derivedAfterUpdate.purchase_unit_factor, 24);
  assert.equal(derivedAfterUpdate.stock_unit_factor, 1);
  assert.equal(derivedAfterUpdate.sale_unit_factor, 1);
});

test('is deterministic for offline replay with one idempotency key', () => {
  const item = makeItem({ unit: 'pack', pack_size_base: 12, base_unit: 'pcs' });
  const command = makeCommand({ inputUnit: 'pack', inputQuantity: 2 });

  const first = planStockMovement(item, command);
  const replay = planStockMovement(item, command);

  assert.equal(first.idempotencyKey, 'cmd-1');
  assert.deepEqual(first, replay);
  assert.equal(first.quantityBase, 24);
  assert.equal(first.nextStock, 12);
});
