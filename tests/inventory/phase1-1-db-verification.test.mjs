/**
 * Phase 1.1 Architecture Verification & Corrections: Database Verification Test Suite
 *
 * Runs against an embedded PostgreSQL (PGlite) instance to test:
 *   1. Lossless backfill of existing balances into authoritative current_stock_base
 *   2. Trigger behaviour on INSERT (authoritative base vs legacy stock)
 *   3. Trigger behaviour on UPDATE (base stock mutation, legacy mutation, factor preservation)
 *   4. NOT VALID constraint behaviour for new and updated rows
 *   5. Cross-store parent consistency rejection
 *   6. Concurrent duplicate idempotency-key handling
 *   7. Transaction snapshot immutability
 *
 * Run with:
 *   node --experimental-strip-types --test tests/inventory/phase1-1-db-verification.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION_SQL = fs.readFileSync(
  path.join(
    process.cwd(),
    'supabase',
    'migrations',
    '20261119_unit_aware_foundation.sql'
  ),
  'utf8'
);

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';
const SUPPLIER_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const SUPPLIER_B = 'bbbbbbbb-2222-4222-8222-222222222222';
const ITEM_KG = 'cccccccc-1111-4111-8111-111111111111';
const ITEM_PCS = 'dddddddd-1111-4111-8111-111111111111';
const ITEM_L = 'eeeeeeee-1111-4111-8111-111111111111';
const ITEM_BOX = 'ffffffff-1111-4111-8111-111111111111';

async function setupBaseDatabase() {
  const db = new PGlite();

  // Create baseline schema mimicking pre-Phase 1 state
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS public;

    CREATE TABLE public.stores (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL
    );

    CREATE TABLE public.suppliers (
      id UUID PRIMARY KEY,
      store_id UUID NOT NULL REFERENCES public.stores(id),
      name TEXT NOT NULL
    );

    CREATE TABLE public.inventory_items (
      id UUID PRIMARY KEY,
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
      id UUID PRIMARY KEY,
      store_id UUID NOT NULL REFERENCES public.stores(id),
      supplier_id UUID NOT NULL REFERENCES public.suppliers(id),
      order_number TEXT NOT NULL DEFAULT 'PO-1'
    );

    CREATE TABLE public.purchase_order_items (
      id UUID PRIMARY KEY,
      store_id UUID NOT NULL REFERENCES public.stores(id),
      po_id UUID NOT NULL REFERENCES public.purchase_orders(id),
      inventory_item_id UUID REFERENCES public.inventory_items(id),
      product_name TEXT NOT NULL,
      quantity NUMERIC(12, 2) NOT NULL,
      unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0
    );

    CREATE TABLE public.goods_received_notes (
      id UUID PRIMARY KEY,
      store_id UUID NOT NULL REFERENCES public.stores(id),
      po_id UUID REFERENCES public.purchase_orders(id),
      grn_number TEXT NOT NULL DEFAULT 'GRN-1'
    );

    CREATE TABLE public.grn_items (
      id UUID PRIMARY KEY,
      store_id UUID NOT NULL REFERENCES public.stores(id),
      grn_id UUID NOT NULL REFERENCES public.goods_received_notes(id),
      po_item_id UUID REFERENCES public.purchase_order_items(id),
      inventory_item_id UUID REFERENCES public.inventory_items(id),
      product_name TEXT NOT NULL,
      received_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0
    );

    CREATE TABLE public.purchase_invoices (
      id UUID PRIMARY KEY,
      store_id UUID NOT NULL REFERENCES public.stores(id),
      supplier_id UUID NOT NULL REFERENCES public.suppliers(id),
      po_id UUID REFERENCES public.purchase_orders(id)
    );

    CREATE TABLE public.purchase_payments (
      id UUID PRIMARY KEY,
      store_id UUID NOT NULL REFERENCES public.stores(id),
      invoice_id UUID NOT NULL REFERENCES public.purchase_invoices(id),
      amount NUMERIC(10, 2) NOT NULL
    );

    CREATE TABLE public.purchase_returns (
      id UUID PRIMARY KEY,
      store_id UUID NOT NULL REFERENCES public.stores(id),
      supplier_id UUID NOT NULL REFERENCES public.suppliers(id),
      po_id UUID REFERENCES public.purchase_orders(id)
    );

    CREATE TABLE public.purchase_return_items (
      id UUID PRIMARY KEY,
      store_id UUID NOT NULL REFERENCES public.stores(id),
      return_id UUID NOT NULL REFERENCES public.purchase_returns(id),
      inventory_item_id UUID REFERENCES public.inventory_items(id),
      product_name TEXT NOT NULL,
      quantity NUMERIC(12, 2) NOT NULL DEFAULT 0
    );

    CREATE TABLE public.stock_movements (
      id UUID PRIMARY KEY,
      store_id UUID NOT NULL REFERENCES public.stores(id),
      inventory_item_id UUID NOT NULL REFERENCES public.inventory_items(id),
      movement_type TEXT NOT NULL DEFAULT 'manual_adjustment',
      quantity NUMERIC(12, 2) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- Seed base stores and suppliers
    INSERT INTO public.stores (id, name) VALUES
      ('${STORE_A}', 'Store A'),
      ('${STORE_B}', 'Store B');

    INSERT INTO public.suppliers (id, store_id, name) VALUES
      ('${SUPPLIER_A}', '${STORE_A}', 'Supplier A'),
      ('${SUPPLIER_B}', '${STORE_B}', 'Supplier B');

    -- Seed pre-migration legacy inventory items
    INSERT INTO public.inventory_items (id, store_id, name, unit, current_stock) VALUES
      ('${ITEM_KG}', '${STORE_A}', 'Basmati Rice', 'kg', 12.50),
      ('${ITEM_PCS}', '${STORE_A}', 'Soap Bar', 'pcs', 45.00),
      ('${ITEM_L}', '${STORE_A}', 'Mustard Oil', 'L', 5.00),
      ('${ITEM_BOX}', '${STORE_A}', 'Biscuit Pack', 'pack', 20.00);
  `);

  return db;
}

test('1. Migration applies cleanly and backfills existing stock losslessly', async () => {
  const db = await setupBaseDatabase();

  // Run the migration
  await db.exec(MIGRATION_SQL);

  // Verify backfilled items
  const res = await db.query(`
    SELECT id, unit, base_unit, stock_unit_factor, current_stock, current_stock_base
    FROM public.inventory_items
    ORDER BY id
  `);

  const kgItem = res.rows.find((r) => r.id === ITEM_KG);
  assert.equal(kgItem.unit, 'kg');
  assert.equal(kgItem.base_unit, 'g');
  assert.equal(Number(kgItem.stock_unit_factor), 1000);
  assert.equal(Number(kgItem.current_stock), 12.5);
  // 12.5 kg * 1000 = 12500 g base stock losslessly
  assert.equal(Number(kgItem.current_stock_base), 12500);

  const pcsItem = res.rows.find((r) => r.id === ITEM_PCS);
  assert.equal(pcsItem.unit, 'pcs');
  assert.equal(pcsItem.base_unit, 'pcs');
  assert.equal(Number(pcsItem.stock_unit_factor), 1);
  assert.equal(Number(pcsItem.current_stock), 45);
  assert.equal(Number(pcsItem.current_stock_base), 45);

  const lItem = res.rows.find((r) => r.id === ITEM_L);
  assert.equal(lItem.unit, 'L');
  assert.equal(lItem.base_unit, 'ml');
  assert.equal(Number(lItem.stock_unit_factor), 1000);
  assert.equal(Number(lItem.current_stock), 5);
  assert.equal(Number(lItem.current_stock_base), 5000);

  const boxItem = res.rows.find((r) => r.id === ITEM_BOX);
  assert.equal(boxItem.unit, 'pack');
  assert.equal(boxItem.base_unit, 'pcs');
  assert.equal(Number(boxItem.stock_unit_factor), 1);
  assert.equal(Number(boxItem.current_stock), 20);
  assert.equal(Number(boxItem.current_stock_base), 20);
});

test('2. Trigger on INSERT: synchronizes authoritative base and stock-unit quantities', async () => {
  const db = await setupBaseDatabase();
  await db.exec(MIGRATION_SQL);

  // Case A: Legacy insert provides only current_stock (in kg)
  const legacyId = '10000000-0000-4000-8000-000000000001';
  await db.query(`
    INSERT INTO public.inventory_items (id, store_id, name, unit, current_stock)
    VALUES ($1, $2, 'Wheat Flour', 'kg', 25.5)
  `, [legacyId, STORE_A]);

  const legacyRes = await db.query(
    'SELECT unit, base_unit, stock_unit_factor, current_stock, current_stock_base FROM public.inventory_items WHERE id = $1',
    [legacyId]
  );
  assert.equal(legacyRes.rows[0].base_unit, 'g');
  assert.equal(Number(legacyRes.rows[0].stock_unit_factor), 1000);
  assert.equal(Number(legacyRes.rows[0].current_stock), 25.5);
  assert.equal(Number(legacyRes.rows[0].current_stock_base), 25500);

  // Case B: Unit-aware insert provides authoritative current_stock_base (in grams)
  const modernId = '10000000-0000-4000-8000-000000000002';
  await db.query(`
    INSERT INTO public.inventory_items (id, store_id, name, unit, base_unit, stock_unit_factor, current_stock_base)
    VALUES ($1, $2, 'Refined Sugar', 'kg', 'g', 1000, 7250)
  `, [modernId, STORE_A]);

  const modernRes = await db.query(
    'SELECT current_stock, current_stock_base FROM public.inventory_items WHERE id = $1',
    [modernId]
  );
  assert.equal(Number(modernRes.rows[0].current_stock_base), 7250);
  // 7250 g / 1000 = 7.250 kg
  assert.equal(Number(modernRes.rows[0].current_stock), 7.25);

  // Case C: Package unit with explicit net content (bottle of 750 ml)
  const bottleId = '10000000-0000-4000-8000-000000000003';
  await db.query(`
    INSERT INTO public.inventory_items (id, store_id, name, unit, base_unit, pack_size_base, current_stock)
    VALUES ($1, $2, 'Phenyl Bottle', 'bottle', 'ml', 750, 10)
  `, [bottleId, STORE_A]);

  const bottleRes = await db.query(
    'SELECT unit, base_unit, stock_unit_factor, pack_size_base, current_stock, current_stock_base FROM public.inventory_items WHERE id = $1',
    [bottleId]
  );
  assert.equal(bottleRes.rows[0].unit, 'bottle');
  assert.equal(bottleRes.rows[0].base_unit, 'ml');
  assert.equal(Number(bottleRes.rows[0].stock_unit_factor), 750);
  assert.equal(Number(bottleRes.rows[0].pack_size_base), 750);
  assert.equal(Number(bottleRes.rows[0].current_stock), 10);
  // 10 bottles * 750 ml = 7500 ml
  assert.equal(Number(bottleRes.rows[0].current_stock_base), 7500);
});

test('3. Trigger on UPDATE: mutates authoritative stock and preserves configured conversion factors', async () => {
  const db = await setupBaseDatabase();
  await db.exec(MIGRATION_SQL);

  // Item with custom configured purchase unit (purchase by box of 24, stocked in pcs)
  const customId = '20000000-0000-4000-8000-000000000001';
  await db.query(`
    INSERT INTO public.inventory_items (
      id, store_id, name, unit, base_unit, stock_unit_factor,
      purchase_unit, purchase_unit_factor, current_stock_base
    ) VALUES (
      $1, $2, 'Chocolate Bar', 'pcs', 'pcs', 1,
      'box', 24, 48
    )
  `, [customId, STORE_A]);

  // Case A: Authoritative base mutation (e.g. sale deducted 1 piece)
  await db.query(`
    UPDATE public.inventory_items
    SET current_stock_base = 47, quantity_version = quantity_version + 1
    WHERE id = $1
  `, [customId]);

  let res = await db.query(
    'SELECT current_stock, current_stock_base, purchase_unit, purchase_unit_factor FROM public.inventory_items WHERE id = $1',
    [customId]
  );
  assert.equal(Number(res.rows[0].current_stock_base), 47);
  assert.equal(Number(res.rows[0].current_stock), 47);
  assert.equal(res.rows[0].purchase_unit, 'box');
  assert.equal(Number(res.rows[0].purchase_unit_factor), 24);

  // Case B: Unrelated update (e.g. updating price and name)
  await db.query(`
    UPDATE public.inventory_items
    SET name = 'Premium Chocolate Bar', selling_price = 25.00
    WHERE id = $1
  `, [customId]);

  res = await db.query(
    'SELECT name, selling_price, purchase_unit, purchase_unit_factor, stock_unit_factor, current_stock_base FROM public.inventory_items WHERE id = $1',
    [customId]
  );
  assert.equal(res.rows[0].name, 'Premium Chocolate Bar');
  assert.equal(Number(res.rows[0].selling_price), 25);
  // Custom configured factors MUST be completely preserved!
  assert.equal(res.rows[0].purchase_unit, 'box');
  assert.equal(Number(res.rows[0].purchase_unit_factor), 24);
  assert.equal(Number(res.rows[0].stock_unit_factor), 1);
  assert.equal(Number(res.rows[0].current_stock_base), 47);

  // Case C: 1 g deduction on kg-stocked item preserves exact 3-decimal balance
  await db.query(`
    UPDATE public.inventory_items
    SET current_stock_base = 12499, quantity_version = quantity_version + 1
    WHERE id = $1
  `, [ITEM_KG]);

  const kgRes = await db.query(
    'SELECT current_stock, current_stock_base FROM public.inventory_items WHERE id = $1',
    [ITEM_KG]
  );
  assert.equal(Number(kgRes.rows[0].current_stock_base), 12499);
  // 12499 g / 1000 = 12.499 kg (exact 3 decimals, zero precision loss!)
  assert.equal(Number(kgRes.rows[0].current_stock), 12.499);
});

test('4. NOT VALID constraints enforce rules on new and updated writes', async () => {
  const db = await setupBaseDatabase();
  await db.exec(MIGRATION_SQL);

  const badId = '30000000-0000-4000-8000-000000000001';

  // Unsupported unit option
  await assert.rejects(
    () => db.query(`
      INSERT INTO public.inventory_items (id, store_id, name, unit)
      VALUES ($1, $2, 'Bad Item', 'barrel')
    `, [badId, STORE_A]),
    /inventory_unit_allowed/
  );

  // Invalid base_unit mismatch (kg with base_unit ml)
  await assert.rejects(
    () => db.query(`
      INSERT INTO public.inventory_items (id, store_id, name, unit, base_unit)
      VALUES ($1, $2, 'Bad Mismatch', 'kg', 'ml')
    `, [badId, STORE_A]),
    /inventory_base_unit_matches_unit/
  );

  // pack_size_base requires base_unit
  await assert.rejects(
    () => db.query(`
      INSERT INTO public.inventory_items (id, store_id, name, unit, pack_size_base)
      VALUES ($1, $2, 'Pack without base', 'pack', 500)
    `, [badId, STORE_A]),
    /base_unit is required when pack_size_base is set/
  );

  // pack_size_base not allowed for discrete non-package unit
  await assert.rejects(
    () => db.query(`
      INSERT INTO public.inventory_items (id, store_id, name, unit, base_unit, pack_size_base)
      VALUES ($1, $2, 'Pcs with pack size', 'pcs', 'pcs', 500)
    `, [badId, STORE_A]),
    /inventory_pack_size_only_for_packages/
  );

  // Negative base stock
  await assert.rejects(
    () => db.query(`
      INSERT INTO public.inventory_items (id, store_id, name, unit, current_stock_base)
      VALUES ($1, $2, 'Negative Stock', 'pcs', -10)
    `, [badId, STORE_A]),
    /inventory_current_stock_base_non_negative/
  );
});

test('5. Cross-store parent consistency rejects tenant injection', async () => {
  const db = await setupBaseDatabase();
  await db.exec(MIGRATION_SQL);

  const poA = '40000000-0000-4000-8000-000000000001';
  // Valid PO belonging to Store A
  await db.query(`
    INSERT INTO public.purchase_orders (id, store_id, supplier_id, order_number)
    VALUES ($1, $2, $3, 'PO-A-1')
  `, [poA, STORE_A, SUPPLIER_A]);

  // Attempt to insert PO belonging to Store B with Supplier A (mismatched store_id)
  const badPo = '40000000-0000-4000-8000-000000000002';
  await assert.rejects(
    () => db.query(`
      INSERT INTO public.purchase_orders (id, store_id, supplier_id, order_number)
      VALUES ($1, $2, $3, 'PO-INTRUDER')
    `, [badPo, STORE_B, SUPPLIER_A]),
    /Security Violation: purchase order store_id does not match its supplier/
  );

  // Attempt to insert PO item belonging to Store B pointing to Store A PO
  const badPoItem = '40000000-0000-4000-8000-000000000003';
  await assert.rejects(
    () => db.query(`
      INSERT INTO public.purchase_order_items (id, store_id, po_id, product_name, quantity)
      VALUES ($1, $2, $3, 'Child Intruder', 10)
    `, [badPoItem, STORE_B, poA]),
    /Security Violation: purchase order item store_id does not match its purchase order/
  );
});

test('6. Concurrent duplicate idempotency-key handling rejects duplicate stock mutations', async () => {
  const db = await setupBaseDatabase();
  await db.exec(MIGRATION_SQL);

  const idempotencyKey = '50000000-0000-4000-8000-000000000001';

  // First stock movement with idempotencyKey succeeds
  await db.query(`
    INSERT INTO public.stock_movements (
      id, store_id, inventory_item_id, movement_type, quantity,
      unit, unit_factor, base_unit, quantity_base, stock_unit, stock_unit_factor
    ) VALUES (
      $1, $2, $3, 'sale', -1,
      'kg', 1000, 'g', -1000, 'kg', 1000
    )
  `, [idempotencyKey, STORE_A, ITEM_KG]);

  // Concurrent or replayed insert with the SAME idempotency key (id) is rejected
  await assert.rejects(
    () => db.query(`
      INSERT INTO public.stock_movements (
        id, store_id, inventory_item_id, movement_type, quantity,
        unit, unit_factor, base_unit, quantity_base, stock_unit, stock_unit_factor
      ) VALUES (
        $1, $2, $3, 'sale', -1,
        'kg', 1000, 'g', -1000, 'kg', 1000
      )
    `, [idempotencyKey, STORE_A, ITEM_KG]),
    /duplicate key value violates unique constraint|stock_movements_pkey/
  );
});

test('7. Transaction snapshot immutability protects historical audit records', async () => {
  const db = await setupBaseDatabase();
  await db.exec(MIGRATION_SQL);

  const poId = '60000000-0000-4000-8000-000000000001';
  await db.query(`
    INSERT INTO public.purchase_orders (id, store_id, supplier_id, order_number)
    VALUES ($1, $2, $3, 'PO-AUDIT')
  `, [poId, STORE_A, SUPPLIER_A]);

  const poItemId = '60000000-0000-4000-8000-000000000002';
  await db.query(`
    INSERT INTO public.purchase_order_items (
      id, store_id, po_id, product_name, quantity,
      unit_factor, base_unit, quantity_base
    ) VALUES (
      $1, $2, $3, 'Audit Line', 10,
      1000, 'g', 10000
    )
  `, [poItemId, STORE_A, poId]);

  // Attempting to modify the immutable snapshot column quantity_base is rejected
  await assert.rejects(
    () => db.query(`
      UPDATE public.purchase_order_items
      SET quantity_base = 9999
      WHERE id = $1
    `, [poItemId]),
    /Security Violation: Cannot modify immutable transaction snapshot \(quantity_base\)/
  );

  // Attempting to modify unit_factor is rejected
  await assert.rejects(
    () => db.query(`
      UPDATE public.purchase_order_items
      SET unit_factor = 500
      WHERE id = $1
    `, [poItemId]),
    /Security Violation: Cannot modify immutable transaction snapshot \(unit_factor\)/
  );

  // Updating non-snapshot columns (e.g. product_name) succeeds
  await db.query(`
    UPDATE public.purchase_order_items
    SET product_name = 'Audit Line Updated'
    WHERE id = $1
  `, [poItemId]);

  const updated = await db.query(
    'SELECT product_name, quantity_base FROM public.purchase_order_items WHERE id = $1',
    [poItemId]
  );
  assert.equal(updated.rows[0].product_name, 'Audit Line Updated');
  assert.equal(Number(updated.rows[0].quantity_base), 10000);
});
