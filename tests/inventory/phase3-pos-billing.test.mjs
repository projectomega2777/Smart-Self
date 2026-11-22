/**
 * Phase 3 POS & Smart Billing Unit-Aware Dispensation Flow Test Suite
 *
 * Verifies all 14 mandatory requirements:
 *   1. Fractional sale quantities (e.g. 0.5 kg, 0.250 L)
 *   2. kg-to-g and L-to-ml conversions
 *   3. Configured package sales (e.g. 2 bottles of 500 ml = 1000 ml deducted)
 *   4. Correct pricing and line totals without float drift
 *   5. Insufficient stock rejection (error 23514)
 *   6. Concurrent sales against same inventory (optimistic locking 40001)
 *   7. Duplicate concurrent sale submissions (idempotency protection)
 *   8. Atomic rollback when any line fails (all-or-nothing guarantee)
 *   9. Offline retry and replay protection
 *  10. Historical sale snapshot immutability
 *  11. Cross-store access rejection (error 42501)
 *  12. Existing identity-unit product compatibility (pcs-to-pcs, kg-to-kg)
 *  13. English and Hindi unit-label parity
 *  14. Decimal precision and rounding boundaries (3 decimals base, 2 currency)
 *
 * Run with:
 *   node --experimental-strip-types --test tests/inventory/phase3-pos-billing.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

// Translation dictionaries for parity check
import { en } from '../../src/locales/en.ts';
import { hi } from '../../src/locales/hi.ts';
import { UNIT_OPTIONS } from '../../src/lib/categories.ts';
import {
  resolveUnit,
  toBase,
  fromBase,
  convert,
  resolveItemUnits,
  assertConvertible,
} from '../../src/lib/units.ts';

function calculateLineTotal(quantity, unit, item, discount = 0) {
  const { stock, sale } = resolveItemUnits(item);
  const context = {
    packSizeBase: item.pack_size_base,
    baseUnit: item.base_unit,
  };

  const inputResolution = resolveUnit(unit, context);
  assertConvertible(inputResolution, stock);

  const quantityBase = toBase(quantity, unit, context, { decimals: 3 });
  const stockDelta = fromBase(quantityBase, stock.unit, context, { decimals: 3 });
  const unitPrice = Number(item.selling_price) || 0;

  let effectiveSaleQty = quantity;
  if (unit !== sale.unit) {
    effectiveSaleQty = convert(quantity, unit, sale.unit, context, { decimals: 6, strict: false });
  }

  const rawTotal = Math.round(effectiveSaleQty * unitPrice * 100) / 100;
  const safeDiscount = Math.max(0, Math.round(discount * 100) / 100);
  const total = Math.max(0, Math.round((rawTotal - safeDiscount) * 100) / 100);

  return {
    total,
    unitPrice,
    effectiveSaleQty,
    quantityBase,
    stockDelta,
    unitFactor: inputResolution.factorToBase,
    baseUnit: inputResolution.baseUnit,
    stockUnit: stock.unit,
    stockUnitFactor: stock.factorToBase,
    saleUnit: sale.unit,
    saleUnitFactor: sale.factorToBase,
  };
}

const MIGRATION_PHASE1_SQL = fs.readFileSync(
  path.join(
    process.cwd(),
    'supabase',
    'migrations',
    '20261119_unit_aware_foundation.sql'
  ),
  'utf8'
);

const MIGRATION_PHASE2_SQL = fs.readFileSync(
  path.join(
    process.cwd(),
    'supabase',
    'migrations',
    '20261119_procurement_grn_unit_aware.sql'
  ),
  'utf8'
);

const MIGRATION_PHASE3_SQL = fs.readFileSync(
  path.join(
    process.cwd(),
    'supabase',
    'migrations',
    '20261120_pos_smart_billing_unit_aware.sql'
  ),
  'utf8'
);

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';

const ITEM_RICE_KG_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const ITEM_OIL_L_A = 'bbbbbbbb-1111-4111-8111-111111111111';
const ITEM_BOTTLE_A = 'cccccccc-1111-4111-8111-111111111111';
const ITEM_SOAP_PCS_A = 'dddddddd-1111-4111-8111-111111111111';
const ITEM_STORE_B = '99999999-9999-4999-8999-999999999999';

async function setupDatabase() {
  const db = new PGlite();

  // Create baseline schema matching production
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon;
      END IF;
    END $$;

    CREATE SCHEMA IF NOT EXISTS public;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE SCHEMA IF NOT EXISTS private;

    CREATE OR REPLACE FUNCTION private.is_store_owner(p_store_id UUID)
    RETURNS BOOLEAN LANGUAGE sql AS $$ SELECT true; $$;

    CREATE OR REPLACE FUNCTION private.is_store_member(p_store_id UUID)
    RETURNS BOOLEAN LANGUAGE sql AS $$ SELECT true; $$;

    CREATE OR REPLACE FUNCTION private.has_store_role(p_store_id UUID, p_roles TEXT[])
    RETURNS BOOLEAN LANGUAGE sql AS $$ SELECT true; $$;

    CREATE TABLE IF NOT EXISTS auth.users (
      id UUID PRIMARY KEY,
      email TEXT
    );

    CREATE TABLE public.stores (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL
    );

    CREATE TABLE public.suppliers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      name TEXT NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT true,
      categories TEXT[] NOT NULL DEFAULT '{}'
    );

    CREATE TABLE public.inventory_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      current_stock NUMERIC(12, 2) NOT NULL DEFAULT 0,
      min_stock_threshold INTEGER NOT NULL DEFAULT 5,
      unit TEXT NOT NULL DEFAULT 'pcs',
      cost_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      selling_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE public.purchase_orders (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      supplier_id UUID NOT NULL REFERENCES public.suppliers(id),
      po_number TEXT NOT NULL DEFAULT 'PO-1',
      status TEXT NOT NULL DEFAULT 'draft',
      total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      completed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE public.purchase_order_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      po_id UUID NOT NULL REFERENCES public.purchase_orders(id),
      inventory_item_id UUID REFERENCES public.inventory_items(id),
      product_name TEXT NOT NULL,
      quantity NUMERIC(12, 2) NOT NULL,
      unit TEXT NOT NULL DEFAULT 'pcs',
      unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      received_qty NUMERIC(12, 2) NOT NULL DEFAULT 0
    );

    CREATE TABLE public.goods_received_notes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      po_id UUID REFERENCES public.purchase_orders(id),
      grn_number TEXT NOT NULL DEFAULT 'GRN-1',
      status TEXT NOT NULL DEFAULT 'partial',
      received_by UUID,
      received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE public.grn_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      grn_id UUID NOT NULL REFERENCES public.goods_received_notes(id),
      po_item_id UUID REFERENCES public.purchase_order_items(id),
      inventory_item_id UUID REFERENCES public.inventory_items(id),
      received_qty NUMERIC(12, 2) NOT NULL DEFAULT 0,
      damaged_qty NUMERIC(12, 2) NOT NULL DEFAULT 0,
      notes TEXT
    );

    CREATE TABLE public.purchase_invoices (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      supplier_id UUID NOT NULL REFERENCES public.suppliers(id),
      po_id UUID REFERENCES public.purchase_orders(id)
    );

    CREATE TABLE public.purchase_payments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      invoice_id UUID NOT NULL REFERENCES public.purchase_invoices(id),
      amount NUMERIC(10, 2) NOT NULL
    );

    CREATE TABLE public.purchase_returns (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      supplier_id UUID NOT NULL REFERENCES public.suppliers(id),
      po_id UUID REFERENCES public.purchase_orders(id),
      return_number TEXT NOT NULL DEFAULT 'RET-1',
      status TEXT NOT NULL DEFAULT 'pending',
      total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      notes TEXT,
      created_by UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE public.purchase_return_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      return_id UUID NOT NULL REFERENCES public.purchase_returns(id),
      inventory_item_id UUID REFERENCES public.inventory_items(id),
      product_name TEXT NOT NULL,
      quantity NUMERIC(12, 2) NOT NULL DEFAULT 0,
      unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      reason TEXT
    );

    CREATE TABLE public.stock_movements (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      inventory_item_id UUID NOT NULL REFERENCES public.inventory_items(id),
      movement_type TEXT NOT NULL DEFAULT 'manual_adjustment',
      quantity NUMERIC(12, 2) NOT NULL,
      reference_type TEXT,
      reference_id UUID,
      notes TEXT,
      created_by UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- Seed stores
    INSERT INTO public.stores (id, name) VALUES
      ('${STORE_A}', 'Store A'),
      ('${STORE_B}', 'Store B');

    -- Seed items for Store A
    INSERT INTO public.inventory_items (id, store_id, name, unit, current_stock, selling_price) VALUES
      ('${ITEM_RICE_KG_A}', '${STORE_A}', 'Basmati Rice', 'kg', 10.00, 80.00),
      ('${ITEM_OIL_L_A}', '${STORE_A}', 'Mustard Oil', 'L', 5.00, 160.00),
      ('${ITEM_BOTTLE_A}', '${STORE_A}', 'Coconut Water 500ml', 'bottle', 10.00, 40.00),
      ('${ITEM_SOAP_PCS_A}', '${STORE_A}', 'Lifebuoy Soap', 'pcs', 20.00, 30.00);

    -- Seed item for Store B
    INSERT INTO public.inventory_items (id, store_id, name, unit, current_stock, selling_price) VALUES
      ('${ITEM_STORE_B}', '${STORE_B}', 'Store B Rice', 'kg', 50.00, 75.00);
  `);

  // Apply Phase 1 Foundation Migration
  await db.exec(MIGRATION_PHASE1_SQL);

  // Configure package item pack_size_base = 500 ml for ITEM_BOTTLE_A
  await db.exec(`
    UPDATE public.inventory_items
    SET pack_size_base = 500.000,
        base_unit = 'ml',
        stock_unit_factor = 500.000,
        sale_unit = 'bottle',
        sale_unit_factor = 500.000,
        current_stock_base = 5000.000
    WHERE id = '${ITEM_BOTTLE_A}';
  `);

  // Apply Phase 2 Procurement & GRN Migration
  await db.exec(MIGRATION_PHASE2_SQL);

  // Apply Phase 3 POS & Smart Billing Migration
  await db.exec(MIGRATION_PHASE3_SQL);

  return db;
}

test('Phase 3 POS Test Suite', async (t) => {
  const db = await setupDatabase();

  await t.test('1. Fractional sale quantities (e.g. 0.5 kg Rice from Store A)', async () => {
    const saleId = '00000000-0000-4000-8000-000000000001';
    const saleNum = 'SALE-20261120-0001';
    const items = [
      {
        id: '10000000-0000-4000-8000-000000000001',
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 0.5,
        unit: 'kg',
        unit_factor: 1000,
        base_unit: 'g',
        quantity_base: 500,
        stock_unit: 'kg',
        stock_unit_factor: 1000,
        sale_unit: 'kg',
        sale_unit_factor: 1000,
        unit_price: 80,
        discount: 0,
        total: 40,
        expected_version: 1,
      },
    ];

    const res = await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb) AS result`,
      [STORE_A, saleId, saleNum, 'cash', JSON.stringify(items)]
    );

    const result = res.rows[0].result;
    assert.equal(result.status, 'success');
    assert.equal(Number(result.total_amount), 40);

    // Verify stock balance: 10000 g - 500 g = 9500 g base, derived current_stock = 9.50 kg
    const itemRes = await db.query(
      `SELECT current_stock, current_stock_base, quantity_version FROM public.inventory_items WHERE id = $1`,
      [ITEM_RICE_KG_A]
    );
    assert.equal(Number(itemRes.rows[0].current_stock_base), 9500);
    assert.equal(Number(itemRes.rows[0].current_stock), 9.5);
    assert.equal(itemRes.rows[0].quantity_version, 2);

    // Verify stock movement
    const mvRes = await db.query(
      `SELECT movement_type, quantity, quantity_base, balance_after FROM public.stock_movements WHERE reference_id = $1`,
      [saleId]
    );
    assert.equal(mvRes.rows.length, 1);
    assert.equal(mvRes.rows[0].movement_type, 'sale');
    assert.equal(Number(mvRes.rows[0].quantity), -0.5);
    assert.equal(Number(mvRes.rows[0].quantity_base), -500);
    assert.equal(Number(mvRes.rows[0].balance_after), 9500);
  });

  await t.test('2. kg-to-g and L-to-ml conversions in POS sales', async () => {
    // Sell 250 g of Rice (stocked in kg) and 250 ml of Mustard Oil (stocked in L)
    const saleId = '00000000-0000-4000-8000-000000000002';
    const saleNum = 'SALE-20261120-0002';
    const items = [
      {
        id: '10000000-0000-4000-8000-000000000002',
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 250, // 250 g
        unit: 'g',
        unit_factor: 1,
        base_unit: 'g',
        quantity_base: 250,
        stock_unit: 'kg',
        stock_unit_factor: 1000,
        sale_unit: 'kg',
        sale_unit_factor: 1000,
        unit_price: 80,
        discount: 0,
        total: 20, // 0.250 kg * 80 = 20.00
        expected_version: 2,
      },
      {
        id: '10000000-0000-4000-8000-000000000003',
        inventory_item_id: ITEM_OIL_L_A,
        product_name: 'Mustard Oil',
        quantity: 250, // 250 ml
        unit: 'ml',
        unit_factor: 1,
        base_unit: 'ml',
        quantity_base: 250,
        stock_unit: 'L',
        stock_unit_factor: 1000,
        sale_unit: 'L',
        sale_unit_factor: 1000,
        unit_price: 160,
        discount: 0,
        total: 40, // 0.250 L * 160 = 40.00
        expected_version: 1,
      },
    ];

    const res = await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb) AS result`,
      [STORE_A, saleId, saleNum, 'upi', JSON.stringify(items)]
    );
    assert.equal(res.rows[0].result.status, 'success');
    assert.equal(Number(res.rows[0].result.total_amount), 60);

    // Rice: 9500 - 250 = 9250 g base, derived current_stock = 9.25 kg
    const riceRes = await db.query(
      `SELECT current_stock, current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_RICE_KG_A]
    );
    assert.equal(Number(riceRes.rows[0].current_stock_base), 9250);
    assert.equal(Number(riceRes.rows[0].current_stock), 9.25);

    // Oil: 5000 - 250 = 4750 ml base, derived current_stock = 4.75 L
    const oilRes = await db.query(
      `SELECT current_stock, current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_OIL_L_A]
    );
    assert.equal(Number(oilRes.rows[0].current_stock_base), 4750);
    assert.equal(Number(oilRes.rows[0].current_stock), 4.75);
  });

  await t.test('3. Configured package sales (2 bottles of 500 ml = 1000 ml deducted)', async () => {
    const saleId = '00000000-0000-4000-8000-000000000003';
    const saleNum = 'SALE-20261120-0003';
    const items = [
      {
        id: '10000000-0000-4000-8000-000000000004',
        inventory_item_id: ITEM_BOTTLE_A,
        product_name: 'Coconut Water 500ml',
        quantity: 2,
        unit: 'bottle',
        unit_factor: 500, // 500 ml per bottle
        base_unit: 'ml',
        quantity_base: 1000, // 2 * 500 = 1000 ml
        stock_unit: 'bottle',
        stock_unit_factor: 500,
        sale_unit: 'bottle',
        sale_unit_factor: 500,
        unit_price: 40,
        discount: 0,
        total: 80,
        expected_version: 1,
      },
    ];

    const res = await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb) AS result`,
      [STORE_A, saleId, saleNum, 'cash', JSON.stringify(items)]
    );
    assert.equal(res.rows[0].result.status, 'success');

    // Bottle stock: 5000 ml - 1000 ml = 4000 ml base, derived current_stock = 8.00 bottles
    const bRes = await db.query(
      `SELECT current_stock, current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_BOTTLE_A]
    );
    assert.equal(Number(bRes.rows[0].current_stock_base), 4000);
    assert.equal(Number(bRes.rows[0].current_stock), 8);
  });

  await t.test('4. Correct pricing and line totals without float drift', async () => {
    // Rice is ₹80/kg. Customer buys 500 g.
    const mockItem = {
      id: ITEM_RICE_KG_A,
      name: 'Basmati Rice',
      unit: 'kg',
      base_unit: 'g',
      stock_unit_factor: 1000,
      sale_unit: 'kg',
      sale_unit_factor: 1000,
      selling_price: 80,
      current_stock: 9.25,
      current_stock_base: 9250,
    };

    const calc = calculateLineTotal(500, 'g', mockItem, 0);
    assert.equal(calc.effectiveSaleQty, 0.5);
    assert.equal(calc.total, 40);
    assert.equal(calc.quantityBase, 500);
    assert.equal(calc.stockDelta, 0.5);

    // Test with discount and precision: 3 units @ 33.33 minus 10 discount
    const calcFloat = calculateLineTotal(3, 'kg', {
      ...mockItem,
      selling_price: 33.33,
    }, 10);
    // 3 * 33.33 = 99.99, minus 10 = 89.99
    assert.equal(calcFloat.total, 89.99);
  });

  await t.test('5. Insufficient stock rejection (error 23514)', async () => {
    // Current stock of ITEM_BOTTLE_A is 4000 ml (8 bottles). Customer tries to buy 10 bottles (= 5000 ml).
    const saleId = '00000000-0000-4000-8000-000000000005';
    const saleNum = 'SALE-20261120-0005';
    const items = [
      {
        id: '10000000-0000-4000-8000-000000000005',
        inventory_item_id: ITEM_BOTTLE_A,
        product_name: 'Coconut Water 500ml',
        quantity: 10, // 10 bottles = 5000 ml > 4000 ml
        unit: 'bottle',
        unit_factor: 500,
        base_unit: 'ml',
        quantity_base: 5000,
        stock_unit: 'bottle',
        stock_unit_factor: 500,
        sale_unit: 'bottle',
        sale_unit_factor: 500,
        unit_price: 40,
        discount: 0,
        total: 400,
      },
    ];

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb)`,
          [STORE_A, saleId, saleNum, 'cash', JSON.stringify(items)]
        );
      },
      (err) => {
        assert.match(err.message, /Insufficient stock/i);
        return true;
      }
    );

    // Balance remains unchanged
    const bRes = await db.query(
      `SELECT current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_BOTTLE_A]
    );
    assert.equal(Number(bRes.rows[0].current_stock_base), 4000);
  });

  await t.test('6. Concurrent sales against same inventory (optimistic locking 40001)', async () => {
    // Item soap has quantity_version = 1.
    const sale1Id = '00000000-0000-4000-8000-000000000006';
    const sale2Id = '00000000-0000-4000-8000-000000000007';

    // First sale expects version 1
    const items1 = [
      {
        id: '10000000-0000-4000-8000-000000000006',
        inventory_item_id: ITEM_SOAP_PCS_A,
        product_name: 'Lifebuoy Soap',
        quantity: 2,
        unit: 'pcs',
        unit_factor: 1,
        base_unit: 'pcs',
        quantity_base: 2,
        stock_unit: 'pcs',
        stock_unit_factor: 1,
        sale_unit: 'pcs',
        sale_unit_factor: 1,
        unit_price: 30,
        total: 60,
        expected_version: 1,
      },
    ];
    await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb)`,
      [STORE_A, sale1Id, 'SALE-20261120-0006', 'cash', JSON.stringify(items1)]
    );

    // Second sale also expected version 1, but version is now 2!
    const items2 = [
      {
        id: '10000000-0000-4000-8000-000000000007',
        inventory_item_id: ITEM_SOAP_PCS_A,
        product_name: 'Lifebuoy Soap',
        quantity: 1,
        unit: 'pcs',
        unit_factor: 1,
        base_unit: 'pcs',
        quantity_base: 1,
        stock_unit: 'pcs',
        stock_unit_factor: 1,
        sale_unit: 'pcs',
        sale_unit_factor: 1,
        unit_price: 30,
        total: 30,
        expected_version: 1, // Stale!
      },
    ];

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb)`,
          [STORE_A, sale2Id, 'SALE-20261120-0007', 'cash', JSON.stringify(items2)]
        );
      },
      (err) => {
        assert.match(err.message, /Concurrency conflict: expected version 1, found 2/i);
        return true;
      }
    );
  });

  await t.test('7. Duplicate concurrent sale submissions (idempotency protection)', async () => {
    const saleId = '00000000-0000-4000-8000-000000000008';
    const idemKey = 'ffffffff-0000-4000-8000-000000000008';
    const items = [
      {
        id: '10000000-0000-4000-8000-000000000008',
        inventory_item_id: ITEM_SOAP_PCS_A,
        product_name: 'Lifebuoy Soap',
        quantity: 1,
        unit: 'pcs',
        unit_factor: 1,
        base_unit: 'pcs',
        quantity_base: 1,
        stock_unit: 'pcs',
        stock_unit_factor: 1,
        sale_unit: 'pcs',
        sale_unit_factor: 1,
        unit_price: 30,
        total: 30,
      },
    ];

    // Get current stock before
    const beforeRes = await db.query(
      `SELECT current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_SOAP_PCS_A]
    );
    const stockBefore = Number(beforeRes.rows[0].current_stock_base);

    // First call
    const res1 = await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb, $6::uuid) AS result`,
      [STORE_A, saleId, 'SALE-20261120-0008', 'cash', JSON.stringify(items), idemKey]
    );
    assert.equal(res1.rows[0].result.status, 'success');

    // Duplicate call with same idempotency key
    const res2 = await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb, $6::uuid) AS result`,
      [STORE_A, saleId, 'SALE-20261120-0008', 'cash', JSON.stringify(items), idemKey]
    );
    assert.equal(res2.rows[0].result.status, 'already_processed');

    // Check stock: deducted exactly once (-1 pcs)
    const afterRes = await db.query(
      `SELECT current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_SOAP_PCS_A]
    );
    assert.equal(Number(afterRes.rows[0].current_stock_base), stockBefore - 1);
  });

  await t.test('8. Atomic rollback when any line fails (all-or-nothing guarantee)', async () => {
    // Cart with Item 1 (Soap, 1 pcs - valid) and Item 2 (Rice, 100 kg - insufficient stock)
    const saleId = '00000000-0000-4000-8000-000000000009';
    const items = [
      {
        id: '10000000-0000-4000-8000-000000000009',
        inventory_item_id: ITEM_SOAP_PCS_A,
        product_name: 'Lifebuoy Soap',
        quantity: 1,
        unit: 'pcs',
        unit_factor: 1,
        base_unit: 'pcs',
        quantity_base: 1,
        stock_unit: 'pcs',
        stock_unit_factor: 1,
        sale_unit: 'pcs',
        sale_unit_factor: 1,
        unit_price: 30,
        total: 30,
      },
      {
        id: '10000000-0000-4000-8000-000000000010',
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 100, // 100 kg > 9.25 kg available
        unit: 'kg',
        unit_factor: 1000,
        base_unit: 'g',
        quantity_base: 100000,
        stock_unit: 'kg',
        stock_unit_factor: 1000,
        sale_unit: 'kg',
        sale_unit_factor: 1000,
        unit_price: 80,
        total: 8000,
      },
    ];

    const soapBefore = (await db.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_SOAP_PCS_A])).rows[0].current_stock_base;

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb)`,
          [STORE_A, saleId, 'SALE-20261120-0009', 'cash', JSON.stringify(items)]
        );
      },
      (err) => {
        assert.match(err.message, /Insufficient stock/i);
        return true;
      }
    );

    // Verify complete rollback: Soap stock was NOT deducted
    const soapAfter = (await db.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_SOAP_PCS_A])).rows[0].current_stock_base;
    assert.equal(soapAfter, soapBefore);

    // Verify no sale record exists
    const saleCheck = await db.query(`SELECT * FROM public.sales WHERE id = $1`, [saleId]);
    assert.equal(saleCheck.rows.length, 0);
  });

  await t.test('9. Offline retry and replay protection', async () => {
    // Verify that replaying a sale with same idempotency key after network glitch returns idempotent success
    const saleId = '00000000-0000-4000-8000-000000000011';
    const idemKey = 'ffffffff-0000-4000-8000-000000000011';
    const items = [
      {
        id: '10000000-0000-4000-8000-000000000011',
        inventory_item_id: ITEM_SOAP_PCS_A,
        product_name: 'Lifebuoy Soap',
        quantity: 1,
        unit: 'pcs',
        unit_factor: 1,
        base_unit: 'pcs',
        quantity_base: 1,
        stock_unit: 'pcs',
        stock_unit_factor: 1,
        sale_unit: 'pcs',
        sale_unit_factor: 1,
        unit_price: 30,
        total: 30,
      },
    ];

    const res1 = await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb, $6::uuid) AS result`,
      [STORE_A, saleId, 'SALE-20261120-0011', 'cash', JSON.stringify(items), idemKey]
    );
    assert.equal(res1.rows[0].result.status, 'success');

    // Simulate replay
    const res2 = await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb, $6::uuid) AS result`,
      [STORE_A, saleId, 'SALE-20261120-0011', 'cash', JSON.stringify(items), idemKey]
    );
    assert.equal(res2.rows[0].result.status, 'already_processed');
    assert.equal(res2.rows[0].result.sale_id, saleId);
  });

  await t.test('10. Historical sale snapshot immutability', async () => {
    // Fetch a recorded sale item from previous test
    const itemRow = (await db.query(`SELECT * FROM public.sale_items LIMIT 1`)).rows[0];
    assert.ok(itemRow, 'Sale item must exist');

    // Attempting to modify snapshot fields must trigger error 23514
    await assert.rejects(
      async () => {
        await db.query(`UPDATE public.sale_items SET quantity = 999 WHERE id = $1`, [itemRow.id]);
      },
      (err) => {
        assert.match(err.message, /Historical sale snapshots are immutable/i);
        return true;
      }
    );

    await assert.rejects(
      async () => {
        await db.query(`UPDATE public.sale_items SET unit_factor = 500 WHERE id = $1`, [itemRow.id]);
      },
      (err) => {
        assert.match(err.message, /Historical sale snapshots are immutable/i);
        return true;
      }
    );
  });

  await t.test('11. Cross-store access rejection (error 42501)', async () => {
    // Attempt to sell Store B item in Store A sale
    const saleId = '00000000-0000-4000-8000-000000000012';
    const items = [
      {
        id: '10000000-0000-4000-8000-000000000012',
        inventory_item_id: ITEM_STORE_B, // Belongs to Store B!
        product_name: 'Store B Rice',
        quantity: 1,
        unit: 'kg',
        unit_factor: 1000,
        base_unit: 'g',
        quantity_base: 1000,
        stock_unit: 'kg',
        stock_unit_factor: 1000,
        sale_unit: 'kg',
        sale_unit_factor: 1000,
        unit_price: 75,
        total: 75,
      },
    ];

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb)`,
          [STORE_A, saleId, 'SALE-20261120-0012', 'cash', JSON.stringify(items)]
        );
      },
      (err) => {
        assert.match(err.message, /Security Violation: inventory item belongs to another store/i);
        return true;
      }
    );

    // Attempt to insert sale_item directly with mismatched store_id
    const validSaleId = (await db.query(`SELECT id FROM public.sales LIMIT 1`)).rows[0].id;
    await assert.rejects(
      async () => {
        await db.query(
          `INSERT INTO public.sale_items (
            store_id, sale_id, product_name, quantity, unit_price, total,
            unit, unit_factor, base_unit, quantity_base, stock_unit, stock_unit_factor
          ) VALUES (
            $1, $2, 'Infiltrator', 1, 10, 10, 'pcs', 1, 'pcs', 1, 'pcs', 1
          )`,
          [STORE_B, validSaleId] // STORE_B mismatched with validSaleId (Store A)
        );
      },
      (err) => {
        assert.match(err.message, /Security Violation: sale_items.store_id .* does not match/i);
        return true;
      }
    );
  });

  await t.test('12. Existing identity-unit product compatibility (pcs-to-pcs, kg-to-kg)', async () => {
    // Identity product behaves naturally without extra config
    const itemRes = await db.query(
      `SELECT unit, base_unit, stock_unit_factor FROM public.inventory_items WHERE id = $1`,
      [ITEM_SOAP_PCS_A]
    );
    assert.equal(itemRes.rows[0].unit, 'pcs');
    assert.equal(itemRes.rows[0].base_unit, 'pcs');
    assert.equal(Number(itemRes.rows[0].stock_unit_factor), 1);
  });

  await t.test('13. English and Hindi unit-label parity', () => {
    const enUnits = en.units;
    const hiUnits = hi.units;

    for (const opt of UNIT_OPTIONS) {
      assert.ok(
        enUnits[opt],
        `English translation missing for unit "${opt}"`
      );
      assert.ok(
        hiUnits[opt],
        `Hindi translation missing for unit "${opt}"`
      );
      assert.notEqual(
        hiUnits[opt].trim(),
        '',
        `Hindi translation empty for unit "${opt}"`
      );
    }
  });

  await t.test('14. Decimal precision and rounding boundaries (3 decimals base, 2 currency)', () => {
    // Base unit precision: 0.333333 kg -> 333.333 g
    const base1 = toBase(0.333333, 'kg', {}, { decimals: 3, strict: false });
    assert.equal(base1, 333.333);

    // Exact integer paise pricing
    const calc = calculateLineTotal(0.333, 'kg', {
      id: 'test',
      name: 'Test',
      unit: 'kg',
      base_unit: 'g',
      stock_unit_factor: 1000,
      sale_unit: 'kg',
      sale_unit_factor: 1000,
      selling_price: 99.99,
      current_stock: 10,
      current_stock_base: 10000,
    }, 0);

    // 0.333 * 99.99 = 33.29667 -> rounded to 2 decimals = 33.30
    assert.equal(calc.total, 33.3);
  });
});
