/**
 * Phase 2 Procurement & GRN Unit-Aware Intake Flow Test Suite
 *
 * Verifies:
 *   1. Duplicate concurrent GRN submission (idempotency protection)
 *   2. Partial receiving across multiple sessions (session 1 partial, session 2 complete)
 *   3. Damaged quantities handling (damaged isolated from stock, damaged > received rejected)
 *   4. Fractional package conversions (e.g. 5 packs of 500g = 2500g = 2.5kg; 4 bottles of 750ml = 3L)
 *   5. Atomic commit and rollback on failure (all-or-nothing guarantee)
 *   6. Offline replay & idempotency key handling
 *   7. Concurrent stock changes (optimistic locking conflict on quantity_version)
 *   8. Cross-store access rejection (security tenant isolation)
 *   9. Purchase returns with negative stock prevention (insufficient stock rejected)
 *  10. English and Hindi unit labels parity
 *
 * Run with:
 *   node --experimental-strip-types --test tests/inventory/phase2-procurement-grn.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

// Translation dictionaries for parity check
import { en } from '../../src/locales/en.ts';
import { hi } from '../../src/locales/hi.ts';
import { UNIT_OPTIONS, normalizeUnit } from '../../src/lib/categories.ts';
import { resolveUnit, toBase, fromBase } from '../../src/lib/units.ts';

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

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';
const SUPPLIER_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const SUPPLIER_B = 'bbbbbbbb-2222-4222-8222-222222222222';

const ITEM_KG_A = 'cccccccc-1111-4111-8111-111111111111';
const ITEM_PCS_A = 'dddddddd-1111-4111-8111-111111111111';
const ITEM_L_A = 'eeeeeeee-1111-4111-8111-111111111111';
const ITEM_PACK_A = 'ffffffff-1111-4111-8111-111111111111';
const ITEM_STORE_B = '99999999-9999-4999-8999-999999999999';

async function setupDatabase() {
  const db = new PGlite();

  // Create baseline schema matching production
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS public;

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

    -- Seed stores and suppliers
    INSERT INTO public.stores (id, name) VALUES
      ('${STORE_A}', 'Store A'),
      ('${STORE_B}', 'Store B');

    INSERT INTO public.suppliers (id, store_id, name) VALUES
      ('${SUPPLIER_A}', '${STORE_A}', 'Supplier A (Store A)'),
      ('${SUPPLIER_B}', '${STORE_B}', 'Supplier B (Store B)');

    -- Seed initial items for Store A
    INSERT INTO public.inventory_items (id, store_id, name, unit, current_stock) VALUES
      ('${ITEM_KG_A}', '${STORE_A}', 'Basmati Rice', 'kg', 10.00),
      ('${ITEM_PCS_A}', '${STORE_A}', 'Soap Bar', 'pcs', 20.00),
      ('${ITEM_L_A}', '${STORE_A}', 'Mustard Oil', 'L', 5.00),
      ('${ITEM_PACK_A}', '${STORE_A}', 'Tata Salt 500g', 'pack', 15.00);

    -- Seed item for Store B
    INSERT INTO public.inventory_items (id, store_id, name, unit, current_stock) VALUES
      ('${ITEM_STORE_B}', '${STORE_B}', 'Store B Rice', 'kg', 50.00);
  `);

  // Apply Phase 1 Foundation Migration
  await db.exec(MIGRATION_PHASE1_SQL);

  // Configure package item pack_size_base = 500 g
  await db.exec(`
    UPDATE public.inventory_items
    SET pack_size_base = 500.000,
        base_unit = 'g',
        current_stock_base = 15.00 * 500.000
    WHERE id = '${ITEM_PACK_A}';
  `);

  // Apply Phase 2 Procurement & GRN Migration
  await db.exec(MIGRATION_PHASE2_SQL);

  return db;
}

test('Phase 2.1: Duplicate concurrent GRN submission (idempotency)', async () => {
  const db = await setupDatabase();

  const poId = '33333333-3333-4333-8333-333333333331';
  const poItemId = '44444444-4444-4444-8444-444444444441';
  const grnId = '55555555-5555-4555-8555-555555555551';

  // Create PO
  await db.exec(`
    INSERT INTO public.purchase_orders (id, store_id, supplier_id, po_number, status)
    VALUES ('${poId}', '${STORE_A}', '${SUPPLIER_A}', 'PO-IDEMP-01', 'submitted');

    INSERT INTO public.purchase_order_items (
      id, store_id, po_id, inventory_item_id, product_name, quantity, unit, unit_price,
      unit_factor, base_unit, quantity_base, stock_unit, stock_unit_factor
    ) VALUES (
      '${poItemId}', '${STORE_A}', '${poId}', '${ITEM_KG_A}', 'Basmati Rice', 10.00, 'kg', 80.00,
      1000, 'g', 10000, 'kg', 1000
    );
  `);

  const initialStock = await db.query(
    `SELECT current_stock_base, current_stock FROM public.inventory_items WHERE id = '${ITEM_KG_A}'`
  );
  assert.equal(Number(initialStock.rows[0].current_stock_base), 10000); // 10 kg = 10000 g

  const grnPayload = JSON.stringify([
    {
      po_item_id: poItemId,
      inventory_item_id: ITEM_KG_A,
      received_qty: 10,
      damaged_qty: 0,
      unit: 'kg',
      unit_factor: 1000,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000,
    },
  ]);

  // First submission
  const res1 = await db.query(`
    SELECT public.post_grn_receipt_atomic(
      '${STORE_A}'::uuid,
      '${grnId}'::uuid,
      '${poId}'::uuid,
      'GRN-IDEMP-01',
      NULL,
      'First intake',
      '${grnPayload}'::jsonb
    ) as result;
  `);

  const r1 = res1.rows[0].result;
  assert.equal(r1.status, 'success');
  assert.equal(r1.po_status, 'completed');

  // Verify stock incremented by 10 kg (10,000 g) -> total 20,000 g
  const stockAfter1 = await db.query(
    `SELECT current_stock_base, current_stock FROM public.inventory_items WHERE id = '${ITEM_KG_A}'`
  );
  assert.equal(Number(stockAfter1.rows[0].current_stock_base), 20000);
  assert.equal(Number(stockAfter1.rows[0].current_stock), 20.0);

  // Second duplicate concurrent submission with the same grn_id
  const res2 = await db.query(`
    SELECT public.post_grn_receipt_atomic(
      '${STORE_A}'::uuid,
      '${grnId}'::uuid,
      '${poId}'::uuid,
      'GRN-IDEMP-01',
      NULL,
      'Duplicate replay',
      '${grnPayload}'::jsonb
    ) as result;
  `);

  const r2 = res2.rows[0].result;
  assert.equal(r2.status, 'already_processed');
  assert.equal(r2.message, 'GRN has already been recorded');

  // Stock must NOT double-increment
  const stockAfter2 = await db.query(
    `SELECT current_stock_base, current_stock FROM public.inventory_items WHERE id = '${ITEM_KG_A}'`
  );
  assert.equal(Number(stockAfter2.rows[0].current_stock_base), 20000);
  assert.equal(Number(stockAfter2.rows[0].current_stock), 20.0);

  // Verify only 1 movement record exists for this GRN
  const movements = await db.query(
    `SELECT COUNT(*) as count FROM public.stock_movements WHERE reference_id = '${grnId}'`
  );
  assert.equal(Number(movements.rows[0].count), 1);
});

test('Phase 2.2: Partial receiving across multiple sessions', async () => {
  const db = await setupDatabase();

  const poId = '33333333-3333-4333-8333-333333333332';
  const poItemRiceId = '44444444-4444-4444-8444-444444444442';
  const poItemSoapId = '44444444-4444-4444-8444-444444444443';
  const grn1Id = '55555555-5555-4555-8555-555555555552';
  const grn2Id = '55555555-5555-4555-8555-555555555553';

  // PO: 10 kg Rice and 20 pcs Soap
  await db.exec(`
    INSERT INTO public.purchase_orders (id, store_id, supplier_id, po_number, status)
    VALUES ('${poId}', '${STORE_A}', '${SUPPLIER_A}', 'PO-PARTIAL-01', 'submitted');

    INSERT INTO public.purchase_order_items (
      id, store_id, po_id, inventory_item_id, product_name, quantity, unit, unit_price,
      unit_factor, base_unit, quantity_base, stock_unit, stock_unit_factor
    ) VALUES
      ('${poItemRiceId}', '${STORE_A}', '${poId}', '${ITEM_KG_A}', 'Basmati Rice', 10.00, 'kg', 80.00, 1000, 'g', 10000, 'kg', 1000),
      ('${poItemSoapId}', '${STORE_A}', '${poId}', '${ITEM_PCS_A}', 'Soap Bar', 20.00, 'pcs', 25.00, 1, 'pcs', 20, 'pcs', 1);
  `);

  // Session 1: Partial delivery (4 kg Rice, 10 pcs Soap)
  const session1Payload = JSON.stringify([
    {
      po_item_id: poItemRiceId,
      inventory_item_id: ITEM_KG_A,
      received_qty: 4,
      damaged_qty: 0,
      unit: 'kg',
      unit_factor: 1000,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000,
    },
    {
      po_item_id: poItemSoapId,
      inventory_item_id: ITEM_PCS_A,
      received_qty: 10,
      damaged_qty: 0,
      unit: 'pcs',
      unit_factor: 1,
      base_unit: 'pcs',
      stock_unit: 'pcs',
      stock_unit_factor: 1,
    },
  ]);

  const res1 = await db.query(`
    SELECT public.post_grn_receipt_atomic(
      '${STORE_A}'::uuid,
      '${grn1Id}'::uuid,
      '${poId}'::uuid,
      'GRN-SESSION-01',
      NULL,
      'Session 1 partial delivery',
      '${session1Payload}'::jsonb
    ) as result;
  `);

  const r1 = res1.rows[0].result;
  assert.equal(r1.status, 'success');
  assert.equal(r1.grn_status, 'partial');
  assert.equal(r1.po_status, 'partially_received');

  // Verify PO line received_qty
  const poLines1 = await db.query(
    `SELECT product_name, received_qty FROM public.purchase_order_items WHERE po_id = '${poId}' ORDER BY product_name`
  );
  assert.equal(Number(poLines1.rows[0].received_qty), 4); // Rice
  assert.equal(Number(poLines1.rows[1].received_qty), 10); // Soap

  // Verify stock after session 1 (initial: rice 10kg=10000g + 4000g = 14000g; soap 20 + 10 = 30)
  const stockRice1 = await db.query(
    `SELECT current_stock_base, current_stock FROM public.inventory_items WHERE id = '${ITEM_KG_A}'`
  );
  assert.equal(Number(stockRice1.rows[0].current_stock_base), 14000);
  assert.equal(Number(stockRice1.rows[0].current_stock), 14.0);

  const stockSoap1 = await db.query(
    `SELECT current_stock_base, current_stock FROM public.inventory_items WHERE id = '${ITEM_PCS_A}'`
  );
  assert.equal(Number(stockSoap1.rows[0].current_stock_base), 30);
  assert.equal(Number(stockSoap1.rows[0].current_stock), 30.0);

  // Session 2: Remaining delivery (6 kg Rice, 10 pcs Soap)
  const session2Payload = JSON.stringify([
    {
      po_item_id: poItemRiceId,
      inventory_item_id: ITEM_KG_A,
      received_qty: 6,
      damaged_qty: 0,
      unit: 'kg',
      unit_factor: 1000,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000,
    },
    {
      po_item_id: poItemSoapId,
      inventory_item_id: ITEM_PCS_A,
      received_qty: 10,
      damaged_qty: 0,
      unit: 'pcs',
      unit_factor: 1,
      base_unit: 'pcs',
      stock_unit: 'pcs',
      stock_unit_factor: 1,
    },
  ]);

  const res2 = await db.query(`
    SELECT public.post_grn_receipt_atomic(
      '${STORE_A}'::uuid,
      '${grn2Id}'::uuid,
      '${poId}'::uuid,
      'GRN-SESSION-02',
      NULL,
      'Session 2 completion delivery',
      '${session2Payload}'::jsonb
    ) as result;
  `);

  const r2 = res2.rows[0].result;
  assert.equal(r2.status, 'success');
  assert.equal(r2.grn_status, 'completed');
  assert.equal(r2.po_status, 'completed');

  // Verify PO status and completed_at timestamp
  const poFinal = await db.query(
    `SELECT status, completed_at FROM public.purchase_orders WHERE id = '${poId}'`
  );
  assert.equal(poFinal.rows[0].status, 'completed');
  assert.ok(poFinal.rows[0].completed_at !== null);

  // Final inventory balances
  const stockRiceFinal = await db.query(
    `SELECT current_stock_base, current_stock FROM public.inventory_items WHERE id = '${ITEM_KG_A}'`
  );
  assert.equal(Number(stockRiceFinal.rows[0].current_stock_base), 20000); // 10 + 4 + 6 = 20 kg
  assert.equal(Number(stockRiceFinal.rows[0].current_stock), 20.0);

  const stockSoapFinal = await db.query(
    `SELECT current_stock_base, current_stock FROM public.inventory_items WHERE id = '${ITEM_PCS_A}'`
  );
  assert.equal(Number(stockSoapFinal.rows[0].current_stock_base), 40); // 20 + 10 + 10 = 40 pcs
  assert.equal(Number(stockSoapFinal.rows[0].current_stock), 40.0);
});

test('Phase 2.3: Damaged quantities handling (isolation from stock and overflow rejection)', async () => {
  const db = await setupDatabase();

  const poId = '33333333-3333-4333-8333-333333333333';
  const poItemId = '44444444-4444-4444-8444-444444444444';
  const grnId = '55555555-5555-4555-8555-555555555554';

  await db.exec(`
    INSERT INTO public.purchase_orders (id, store_id, supplier_id, po_number, status)
    VALUES ('${poId}', '${STORE_A}', '${SUPPLIER_A}', 'PO-DAMAGE-01', 'submitted');

    INSERT INTO public.purchase_order_items (
      id, store_id, po_id, inventory_item_id, product_name, quantity, unit, unit_price
    ) VALUES (
      '${poItemId}', '${STORE_A}', '${poId}', '${ITEM_PCS_A}', 'Soap Bar', 10.00, 'pcs', 25.00
    );
  `);

  // 1. Damaged > Received should be rejected with code 23514
  const invalidPayload = JSON.stringify([
    {
      po_item_id: poItemId,
      inventory_item_id: ITEM_PCS_A,
      received_qty: 5,
      damaged_qty: 6, // 6 > 5 invalid
      unit: 'pcs',
      unit_factor: 1,
      base_unit: 'pcs',
      stock_unit: 'pcs',
      stock_unit_factor: 1,
    },
  ]);

  await assert.rejects(
    async () => {
      await db.query(`
        SELECT public.post_grn_receipt_atomic(
          '${STORE_A}'::uuid,
          '${grnId}'::uuid,
          '${poId}'::uuid,
          'GRN-DAMAGE-FAIL',
          NULL,
          'Should fail',
          '${invalidPayload}'::jsonb
        );
      `);
    },
    /Damaged quantity.*cannot exceed received quantity/
  );

  // Verify stock remained unchanged at initial 20 pcs
  const stockBefore = await db.query(
    `SELECT current_stock_base FROM public.inventory_items WHERE id = '${ITEM_PCS_A}'`
  );
  assert.equal(Number(stockBefore.rows[0].current_stock_base), 20);

  // 2. Valid receipt with damaged items: 10 received, 3 damaged -> only 7 healthy units added to stock
  const validPayload = JSON.stringify([
    {
      po_item_id: poItemId,
      inventory_item_id: ITEM_PCS_A,
      received_qty: 10,
      damaged_qty: 3,
      unit: 'pcs',
      unit_factor: 1,
      base_unit: 'pcs',
      stock_unit: 'pcs',
      stock_unit_factor: 1,
    },
  ]);

  const res = await db.query(`
    SELECT public.post_grn_receipt_atomic(
      '${STORE_A}'::uuid,
      '${grnId}'::uuid,
      '${poId}'::uuid,
      'GRN-DAMAGE-OK',
      NULL,
      'Partial damage intake',
      '${validPayload}'::jsonb
    ) as result;
  `);

  assert.equal(res.rows[0].result.status, 'success');

  // Available stock must increase by exactly 7 pcs (20 + 7 = 27 pcs)
  const stockAfter = await db.query(
    `SELECT current_stock_base, current_stock FROM public.inventory_items WHERE id = '${ITEM_PCS_A}'`
  );
  assert.equal(Number(stockAfter.rows[0].current_stock_base), 27);
  assert.equal(Number(stockAfter.rows[0].current_stock), 27.0);

  // Verify grn_items recorded snapshot accurately
  const grnLine = await db.query(
    `SELECT received_qty, damaged_qty, quantity_base FROM public.grn_items WHERE grn_id = '${grnId}'`
  );
  assert.equal(Number(grnLine.rows[0].received_qty), 10);
  assert.equal(Number(grnLine.rows[0].damaged_qty), 3);
  assert.equal(Number(grnLine.rows[0].quantity_base), 7); // 7 healthy base units
});

test('Phase 2.4: Fractional package conversions (5 packs of 500g = 2500g = 2.5kg)', async () => {
  const db = await setupDatabase();

  const poId = '33333333-3333-4333-8333-333333333334';
  const poItemId = '44444444-4444-4444-8444-444444444445';
  const grnId = '55555555-5555-4555-8555-555555555555';

  // Order 10 packs of Tata Salt (500g each)
  await db.exec(`
    INSERT INTO public.purchase_orders (id, store_id, supplier_id, po_number, status)
    VALUES ('${poId}', '${STORE_A}', '${SUPPLIER_A}', 'PO-PACK-01', 'submitted');

    INSERT INTO public.purchase_order_items (
      id, store_id, po_id, inventory_item_id, product_name, quantity, unit, unit_price,
      unit_factor, base_unit, quantity_base, stock_unit, stock_unit_factor
    ) VALUES (
      '${poItemId}', '${STORE_A}', '${poId}', '${ITEM_PACK_A}', 'Tata Salt 500g', 10.00, 'pack', 20.00,
      500, 'g', 5000, 'pack', 500
    );
  `);

  // Receive 5 packs (5 * 500g = 2500g)
  const grnPayload = JSON.stringify([
    {
      po_item_id: poItemId,
      inventory_item_id: ITEM_PACK_A,
      received_qty: 5,
      damaged_qty: 0,
      unit: 'pack',
      unit_factor: 500,
      base_unit: 'g',
      stock_unit: 'pack',
      stock_unit_factor: 500,
    },
  ]);

  const initialStock = await db.query(
    `SELECT current_stock_base, current_stock FROM public.inventory_items WHERE id = '${ITEM_PACK_A}'`
  );
  // Initial was 15 packs * 500g = 7500g
  assert.equal(Number(initialStock.rows[0].current_stock_base), 7500);

  const res = await db.query(`
    SELECT public.post_grn_receipt_atomic(
      '${STORE_A}'::uuid,
      '${grnId}'::uuid,
      '${poId}'::uuid,
      'GRN-PACK-01',
      NULL,
      '5 packs intake',
      '${grnPayload}'::jsonb
    ) as result;
  `);

  assert.equal(res.rows[0].result.status, 'success');

  // Stock base must increase by 2500g -> 10,000g (20 packs)
  const stockAfter = await db.query(
    `SELECT current_stock_base, current_stock FROM public.inventory_items WHERE id = '${ITEM_PACK_A}'`
  );
  assert.equal(Number(stockAfter.rows[0].current_stock_base), 10000);
  assert.equal(Number(stockAfter.rows[0].current_stock), 20.0);

  // Check movement ledger
  const movement = await db.query(
    `SELECT quantity, quantity_base, unit, unit_factor, base_unit, balance_after
     FROM public.stock_movements
     WHERE reference_id = '${grnId}'`
  );
  assert.equal(Number(movement.rows[0].quantity), 5); // 5 packs
  assert.equal(Number(movement.rows[0].quantity_base), 2500); // 2500 g
  assert.equal(movement.rows[0].unit, 'pack');
  assert.equal(Number(movement.rows[0].unit_factor), 500);
  assert.equal(movement.rows[0].base_unit, 'g');
  assert.equal(Number(movement.rows[0].balance_after), 10000);
});

test('Phase 2.5: Atomic commit and rollback on failure (all-or-nothing)', async () => {
  const db = await setupDatabase();

  const poId = '33333333-3333-4333-8333-333333333335';
  const poItemValidId = '44444444-4444-4444-8444-444444444446';
  const poItemInvalidId = '44444444-4444-4444-8444-444444444447';
  const grnId = '55555555-5555-4555-8555-555555555556';

  await db.exec(`
    INSERT INTO public.purchase_orders (id, store_id, supplier_id, po_number, status)
    VALUES ('${poId}', '${STORE_A}', '${SUPPLIER_A}', 'PO-ATOMIC-01', 'submitted');

    INSERT INTO public.purchase_order_items (
      id, store_id, po_id, inventory_item_id, product_name, quantity, unit, unit_price
    ) VALUES (
      '${poItemValidId}', '${STORE_A}', '${poId}', '${ITEM_KG_A}', 'Basmati Rice', 10.00, 'kg', 80.00
    );
  `);

  // Payload has 1 valid line and 1 line referencing an invalid/tampered po_item_id
  const mixedPayload = JSON.stringify([
    {
      po_item_id: poItemValidId,
      inventory_item_id: ITEM_KG_A,
      received_qty: 5,
      damaged_qty: 0,
      unit: 'kg',
      unit_factor: 1000,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000,
    },
    {
      po_item_id: poItemInvalidId, // Does NOT exist in PO
      inventory_item_id: ITEM_PCS_A,
      received_qty: 5,
      damaged_qty: 0,
      unit: 'pcs',
      unit_factor: 1,
      base_unit: 'pcs',
      stock_unit: 'pcs',
      stock_unit_factor: 1,
    },
  ]);

  await assert.rejects(
    async () => {
      await db.query(`
        SELECT public.post_grn_receipt_atomic(
          '${STORE_A}'::uuid,
          '${grnId}'::uuid,
          '${poId}'::uuid,
          'GRN-ATOMIC-FAIL',
          NULL,
          'Atomic rollback test',
          '${mixedPayload}'::jsonb
        );
      `);
    },
    /Security Violation: PO item.*does not belong to PO/
  );

  // Verify complete atomic rollback:
  // 1. No GRN created
  const grnCount = await db.query(
    `SELECT COUNT(*) as count FROM public.goods_received_notes WHERE id = '${grnId}'`
  );
  assert.equal(Number(grnCount.rows[0].count), 0);

  // 2. PO item received_qty remains 0
  const poLine = await db.query(
    `SELECT received_qty FROM public.purchase_order_items WHERE id = '${poItemValidId}'`
  );
  assert.equal(Number(poLine.rows[0].received_qty), 0);

  // 3. Inventory stock remains at initial 10,000 g
  const stockRice = await db.query(
    `SELECT current_stock_base FROM public.inventory_items WHERE id = '${ITEM_KG_A}'`
  );
  assert.equal(Number(stockRice.rows[0].current_stock_base), 10000);

  // 4. No stock movements created
  const moveCount = await db.query(
    `SELECT COUNT(*) as count FROM public.stock_movements WHERE reference_id = '${grnId}'`
  );
  assert.equal(Number(moveCount.rows[0].count), 0);
});

test('Phase 2.6: Concurrent stock changes (optimistic locking conflict on quantity_version)', async () => {
  const db = await setupDatabase();

  const poId = '33333333-3333-4333-8333-333333333336';
  const poItemId = '44444444-4444-4444-8444-444444444448';
  const grnId = '55555555-5555-4555-8555-555555555557';

  await db.exec(`
    INSERT INTO public.purchase_orders (id, store_id, supplier_id, po_number, status)
    VALUES ('${poId}', '${STORE_A}', '${SUPPLIER_A}', 'PO-CONCUR-01', 'submitted');

    INSERT INTO public.purchase_order_items (
      id, store_id, po_id, inventory_item_id, product_name, quantity, unit, unit_price
    ) VALUES (
      '${poItemId}', '${STORE_A}', '${poId}', '${ITEM_KG_A}', 'Basmati Rice', 10.00, 'kg', 80.00
    );
  `);

  // Current item version is 1. If client supplies expected_version = 0 (stale), it must conflict
  const stalePayload = JSON.stringify([
    {
      po_item_id: poItemId,
      inventory_item_id: ITEM_KG_A,
      received_qty: 5,
      damaged_qty: 0,
      unit: 'kg',
      unit_factor: 1000,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000,
      expected_version: 0, // stale version
    },
  ]);

  await assert.rejects(
    async () => {
      await db.query(`
        SELECT public.post_grn_receipt_atomic(
          '${STORE_A}'::uuid,
          '${grnId}'::uuid,
          '${poId}'::uuid,
          'GRN-CONCUR-FAIL',
          NULL,
          'Stale version test',
          '${stalePayload}'::jsonb
        );
      `);
    },
    /Concurrency conflict: expected version 0, found 1/
  );
});

test('Phase 2.7: Cross-store access attempts (strict tenant security)', async () => {
  const db = await setupDatabase();

  const poStoreB = '33333333-3333-4333-8333-333333333337';
  const grnId = '55555555-5555-4555-8555-555555555558';

  // Store B creates a PO
  await db.exec(`
    INSERT INTO public.purchase_orders (id, store_id, supplier_id, po_number, status)
    VALUES ('${poStoreB}', '${STORE_B}', '${SUPPLIER_B}', 'PO-STORE-B-01', 'submitted');
  `);

  const dummyPayload = JSON.stringify([
    {
      po_item_id: '44444444-4444-4444-8444-444444444449',
      inventory_item_id: ITEM_KG_A,
      received_qty: 5,
    },
  ]);

  // Attempt to receive Store B's PO using Store A credentials
  await assert.rejects(
    async () => {
      await db.query(`
        SELECT public.post_grn_receipt_atomic(
          '${STORE_A}'::uuid, -- Mismatched store_id
          '${grnId}'::uuid,
          '${poStoreB}'::uuid,
          'GRN-CROSS-STORE',
          NULL,
          'Cross store attack',
          '${dummyPayload}'::jsonb
        );
      `);
    },
    /Security Violation: store_id mismatch on purchase order/
  );

  // Attempt purchase return for Supplier B using Store A credentials
  const returnId = '66666666-6666-4666-8666-666666666661';
  const returnPayload = JSON.stringify([
    {
      product_name: 'Test Return',
      quantity: 1,
      unit_price: 10,
    },
  ]);

  await assert.rejects(
    async () => {
      await db.query(`
        SELECT public.post_purchase_return_atomic(
          '${STORE_A}'::uuid,
          '${returnId}'::uuid,
          '${SUPPLIER_B}'::uuid, -- Supplier belongs to Store B
          NULL,
          'RET-CROSS-STORE',
          NULL,
          'Cross store return',
          '${returnPayload}'::jsonb
        );
      `);
    },
    /Security Violation: supplier belongs to another store/
  );
});

test('Phase 2.8: Purchase returns with negative stock prevention', async () => {
  const db = await setupDatabase();

  const returnIdFail = '66666666-6666-4666-8666-666666666662';
  const returnIdOk = '66666666-6666-4666-8666-666666666663';

  // Current stock of Basmati Rice is 10 kg = 10,000 g
  // 1. Attempt to return 15 kg (15,000 g) -> exceeds available stock
  const excessivePayload = JSON.stringify([
    {
      inventory_item_id: ITEM_KG_A,
      product_name: 'Basmati Rice',
      quantity: 15,
      unit_price: 80,
      reason: 'damaged',
      unit: 'kg',
      unit_factor: 1000,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000,
    },
  ]);

  await assert.rejects(
    async () => {
      await db.query(`
        SELECT public.post_purchase_return_atomic(
          '${STORE_A}'::uuid,
          '${returnIdFail}'::uuid,
          '${SUPPLIER_A}'::uuid,
          NULL,
          'RET-EXCESS-01',
          NULL,
          'Excessive return test',
          '${excessivePayload}'::jsonb
        );
      `);
    },
    /Insufficient stock for return of item.*available 10000.*requested 15000/
  );

  // Verify stock remained unchanged at 10,000 g
  const stockBefore = await db.query(
    `SELECT current_stock_base FROM public.inventory_items WHERE id = '${ITEM_KG_A}'`
  );
  assert.equal(Number(stockBefore.rows[0].current_stock_base), 10000);

  // 2. Valid return of 2 kg (2000 g) -> decrements to 8000 g
  const validReturnPayload = JSON.stringify([
    {
      inventory_item_id: ITEM_KG_A,
      product_name: 'Basmati Rice',
      quantity: 2,
      unit_price: 80,
      reason: 'quality',
      unit: 'kg',
      unit_factor: 1000,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000,
    },
  ]);

  const res = await db.query(`
    SELECT public.post_purchase_return_atomic(
      '${STORE_A}'::uuid,
      '${returnIdOk}'::uuid,
      '${SUPPLIER_A}'::uuid,
      NULL,
      'RET-OK-01',
      NULL,
      'Valid return test',
      '${validReturnPayload}'::jsonb
    ) as result;
  `);

  assert.equal(res.rows[0].result.status, 'success');
  assert.equal(Number(res.rows[0].result.total_amount), 160.00);

  // Stock base must be decremented to 8000 g (8.0 kg)
  const stockAfter = await db.query(
    `SELECT current_stock_base, current_stock, quantity_version FROM public.inventory_items WHERE id = '${ITEM_KG_A}'`
  );
  assert.equal(Number(stockAfter.rows[0].current_stock_base), 8000);
  assert.equal(Number(stockAfter.rows[0].current_stock), 8.0);
  assert.equal(Number(stockAfter.rows[0].quantity_version), 2); // Incremented from 1 to 2

  // Verify negative movement recorded
  const movement = await db.query(
    `SELECT quantity, quantity_base, unit, unit_factor, base_unit, balance_after
     FROM public.stock_movements
     WHERE reference_id = '${returnIdOk}'`
  );
  assert.equal(Number(movement.rows[0].quantity), -2); // -2 kg
  assert.equal(Number(movement.rows[0].quantity_base), -2000); // -2000 g
  assert.equal(Number(movement.rows[0].balance_after), 8000);

  // Verify return item snapshot
  const retItem = await db.query(
    `SELECT quantity, unit, unit_factor, base_unit, quantity_base, stock_unit, stock_unit_factor
     FROM public.purchase_return_items
     WHERE return_id = '${returnIdOk}'`
  );
  assert.equal(Number(retItem.rows[0].quantity), 2);
  assert.equal(retItem.rows[0].unit, 'kg');
  assert.equal(Number(retItem.rows[0].unit_factor), 1000);
  assert.equal(retItem.rows[0].base_unit, 'g');
  assert.equal(Number(retItem.rows[0].quantity_base), 2000);
});

test('Phase 2.9: English and Hindi unit labels parity', () => {
  // Ensure every option in UNIT_OPTIONS exists in both English and Hindi dictionaries
  for (const u of UNIT_OPTIONS) {
    const enLabel = en.units[u];
    const hiLabel = hi.units[u];

    assert.ok(
      typeof enLabel === 'string' && enLabel.length > 0,
      `Missing English translation for unit "${u}"`
    );
    assert.ok(
      typeof hiLabel === 'string' && hiLabel.length > 0,
      `Missing Hindi translation for unit "${u}"`
    );
  }

  // Key translations parity checks
  assert.equal(en.units.kg, 'Kilogram');
  assert.equal(hi.units.kg, 'किलो');
  assert.equal(en.units.g, 'Gram');
  assert.equal(hi.units.g, 'ग्राम');
  assert.equal(en.units.L, 'Litre');
  assert.equal(hi.units.L, 'लीटर');
  assert.equal(en.units.ml, 'Millilitre');
  assert.equal(hi.units.ml, 'मिलीलीटर');
  assert.equal(en.units.pcs, 'Pieces');
  assert.equal(hi.units.pcs, 'नग');
  assert.equal(en.units.pack, 'Pack');
  assert.equal(hi.units.pack, 'पैकेट');
  assert.equal(en.units.bottle, 'Bottle');
  assert.equal(hi.units.bottle, 'बोतल');
});
