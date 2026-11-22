/**
 * Phase 4.1 Architecture Verification & Adversarial Security Test Suite
 *
 * Verifies all 12 mandatory adversarial scenarios:
 *   1. Concurrent duplicate submissions
 *   2. Duplicate idempotency key from another store (cross-store protection)
 *   3. Forged conversion factor
 *   4. Forged sale price and total
 *   5. Forged override identity
 *   6. Unauthorized RPC execution
 *   7. Attempted deletion of completed sales
 *   8. Cross-store price-tier references
 *   9. Promotion expiry during offline replay
 *  10. Concurrent sales and stock changes
 *  11. Failed multi-item sale rollback
 *  12. Historical snapshot tampering
 *
 * Run with:
 *   node --experimental-strip-types --test tests/inventory/phase4.1-architecture-verification.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION_PHASE1_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261119_unit_aware_foundation.sql'),
  'utf8'
);

const MIGRATION_PHASE2_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261119_procurement_grn_unit_aware.sql'),
  'utf8'
);

const MIGRATION_PHASE3_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261120_pos_smart_billing_unit_aware.sql'),
  'utf8'
);

const MIGRATION_PHASE4_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261120_tiered_pricing_engine.sql'),
  'utf8'
);

const MIGRATION_PHASE4_1_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261122_phase4_1_architecture_hardening.sql'),
  'utf8'
);

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';
const OWNER_USER_ID = '33333333-3333-4333-8333-333333333333';
const MANAGER_USER_ID = '44444444-4444-4444-8444-444444444444';
const CASHIER_USER_ID = '55555555-5555-4555-8555-555555555555';
const STORE_B_USER_ID = '66666666-6666-4666-8666-666666666666';

const ITEM_RICE_KG_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const ITEM_OIL_L_A = 'bbbbbbbb-1111-4111-8111-111111111111';
const ITEM_BISCUIT_PACK_A = 'cccccccc-1111-4111-8111-111111111111';
const ITEM_RICE_KG_B = 'aaaaaaaa-2222-4222-8222-222222222222';

async function setupHardenedDatabase() {
  const db = new PGlite();

  // Baseline schema matching production with realistic Auth & RLS support
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role;
      END IF;
    END $$;

    CREATE SCHEMA IF NOT EXISTS public;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE SCHEMA IF NOT EXISTS private;

    CREATE OR REPLACE FUNCTION auth.uid()
    RETURNS UUID LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
    $$;

    CREATE TABLE IF NOT EXISTS auth.users (
      id UUID PRIMARY KEY,
      email TEXT
    );

    CREATE TABLE public.stores (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL,
      owner_id UUID REFERENCES auth.users(id)
    );

    CREATE TABLE public.store_members (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      user_id UUID NOT NULL REFERENCES auth.users(id),
      role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'cashier')),
      status TEXT NOT NULL DEFAULT 'active'
    );

    CREATE OR REPLACE FUNCTION private.is_store_owner(target_store_id UUID)
    RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.stores
        WHERE id = target_store_id AND owner_id = auth.uid()
      );
    $$;

    CREATE OR REPLACE FUNCTION private.has_store_role(target_store_id UUID, allowed_roles TEXT[])
    RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.store_members
        WHERE store_id = target_store_id
          AND user_id = auth.uid()
          AND status = 'active'
          AND role = ANY (allowed_roles)
      );
    $$;

    CREATE OR REPLACE FUNCTION private.is_store_member(target_store_id UUID)
    RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.store_members
        WHERE store_id = target_store_id
          AND user_id = auth.uid()
          AND status = 'active'
      );
    $$;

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
      movement_type TEXT NOT NULL,
      quantity NUMERIC(12, 2) NOT NULL,
      reference_type TEXT,
      reference_id UUID,
      notes TEXT,
      created_by UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);

  // Run all migrations sequentially: Phase 1 -> Phase 2 -> Phase 3 -> Phase 4 -> Phase 4.1
  await db.exec(MIGRATION_PHASE1_SQL);
  await db.exec(MIGRATION_PHASE2_SQL);
  await db.exec(MIGRATION_PHASE3_SQL);
  await db.exec(MIGRATION_PHASE4_SQL);
  await db.exec(MIGRATION_PHASE4_1_SQL);

  // Seed Users, Stores, and Store Members
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${OWNER_USER_ID}', 'owner@store-a.com'),
      ('${MANAGER_USER_ID}', 'manager@store-a.com'),
      ('${CASHIER_USER_ID}', 'cashier@store-a.com'),
      ('${STORE_B_USER_ID}', 'owner@store-b.com')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.stores (id, name, owner_id) VALUES
      ('${STORE_A}', 'Store A (Kirana)', '${OWNER_USER_ID}'),
      ('${STORE_B}', 'Store B (Competitor)', '${STORE_B_USER_ID}')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.store_members (store_id, user_id, role, status) VALUES
      ('${STORE_A}', '${OWNER_USER_ID}', 'owner', 'active'),
      ('${STORE_A}', '${MANAGER_USER_ID}', 'manager', 'active'),
      ('${STORE_A}', '${CASHIER_USER_ID}', 'cashier', 'active'),
      ('${STORE_B}', '${STORE_B_USER_ID}', 'owner', 'active')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.store_pricing_policies (
      store_id,
      max_manual_discount_percent,
      enforce_cost_price_floor,
      min_margin_percent,
      allow_cashier_override
    ) VALUES (
      '${STORE_A}',
      20.00,
      true,
      0.00,
      true
    ) ON CONFLICT (store_id) DO UPDATE SET
      max_manual_discount_percent = EXCLUDED.max_manual_discount_percent,
      enforce_cost_price_floor = EXCLUDED.enforce_cost_price_floor,
      allow_cashier_override = EXCLUDED.allow_cashier_override;

    -- Seed Item A: Basmati Rice (10 kg stock, unit=kg, base_unit=g, cost=70, selling=100)
    INSERT INTO public.inventory_items (
      id, store_id, name, current_stock, current_stock_base,
      unit, base_unit, stock_unit_factor, cost_price, selling_price, quantity_version
    ) VALUES (
      '${ITEM_RICE_KG_A}', '${STORE_A}', 'Basmati Rice', 10.00, 10000.000,
      'kg', 'g', 1000.000000, 70.00, 100.00, 1
    );

    -- Seed Item B: Mustard Oil (10 L stock, unit=L, base_unit=ml, cost=120, selling=150)
    INSERT INTO public.inventory_items (
      id, store_id, name, current_stock, current_stock_base,
      unit, base_unit, stock_unit_factor, cost_price, selling_price, quantity_version
    ) VALUES (
      '${ITEM_OIL_L_A}', '${STORE_A}', 'Mustard Oil', 10.00, 10000.000,
      'L', 'ml', 1000.000000, 120.00, 150.00, 1
    );

    -- Seed Item C: Parle-G Biscuit Pack (20 packs, pack_size_base=250g, cost=20, selling=25)
    INSERT INTO public.inventory_items (
      id, store_id, name, current_stock, current_stock_base,
      unit, base_unit, stock_unit_factor, pack_size_base, cost_price, selling_price, quantity_version
    ) VALUES (
      '${ITEM_BISCUIT_PACK_A}', '${STORE_A}', 'Parle-G Pack', 20.00, 5000.000,
      'pack', 'g', 250.000000, 250.000000, 20.00, 25.00, 1
    );

    -- Seed Item Store B: Basmati Rice for Store B
    INSERT INTO public.inventory_items (
      id, store_id, name, current_stock, current_stock_base,
      unit, base_unit, stock_unit_factor, cost_price, selling_price, quantity_version
    ) VALUES (
      '${ITEM_RICE_KG_B}', '${STORE_B}', 'Basmati Rice Store B', 10.00, 10000.000,
      'kg', 'g', 1000.000000, 70.00, 100.00, 1
    );
  `);

  return db;
}

test('Phase 4.1 Architecture Verification & Adversarial Security Test Suite', async (t) => {

  await t.test('1. Concurrent duplicate submissions (safe idempotency, stock deducted once)', async () => {
    const db = await setupHardenedDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const saleId = '77777777-1111-4111-8111-111111111111';
    const idemKey = '88888888-1111-4111-8111-111111111111';

    const itemsPayload = JSON.stringify([
      {
        id: '99999999-1111-4111-8111-111111111111',
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 2.0,
        unit_price: 100.0,
        discount: 0,
        total: 200.0,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    // First submission
    const res1 = await db.query(
      `SELECT public.post_sale_atomic(
        $1::uuid, $2::uuid, $3, $4, $5::jsonb, $6::uuid, $7::uuid
      ) as result`,
      [STORE_A, saleId, 'SALE-CONC-001', 'cash', itemsPayload, idemKey, CASHIER_USER_ID]
    );

    const r1 = typeof res1.rows[0].result === 'string' ? JSON.parse(res1.rows[0].result) : res1.rows[0].result;
    assert.equal(r1.status, 'success');
    assert.equal(r1.total_amount, 200.0);

    // Duplicate submission (simulating concurrent retry with identical saleId & idemKey)
    const res2 = await db.query(
      `SELECT public.post_sale_atomic(
        $1::uuid, $2::uuid, $3, $4, $5::jsonb, $6::uuid, $7::uuid
      ) as result`,
      [STORE_A, saleId, 'SALE-CONC-001', 'cash', itemsPayload, idemKey, CASHIER_USER_ID]
    );

    const r2 = typeof res2.rows[0].result === 'string' ? JSON.parse(res2.rows[0].result) : res2.rows[0].result;
    assert.equal(r2.status, 'already_processed');
    assert.equal(r2.sale_id, saleId);
    assert.equal(r2.total_amount, 200.0);

    // Verify stock deducted exactly once: 10 kg - 2 kg = 8 kg (8000 g)
    const invRes = await db.query(
      `SELECT current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_RICE_KG_A]
    );
    assert.equal(Number(invRes.rows[0].current_stock_base), 8000.0);

    // Verify exactly one sale record exists
    const salesCount = await db.query(`SELECT COUNT(*) as cnt FROM public.sales WHERE id = $1`, [saleId]);
    assert.equal(Number(salesCount.rows[0].cnt), 1);
  });

  await t.test('2. Duplicate idempotency key from another store (cross-store protection & no data disclosure)', async () => {
    const db = await setupHardenedDatabase();

    const saleAId = '77777777-2222-4111-8111-111111111111';
    const sharedIdemKey = '88888888-2222-4111-8111-111111111111';

    // Store A posts sale
    await db.exec(`SET request.jwt.claim.sub = '${OWNER_USER_ID}';`);
    const itemsA = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 1.0,
        unit_price: 100.0,
        discount: 0,
        total: 100.0,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    await db.query(
      `SELECT public.post_sale_atomic(
        $1::uuid, $2::uuid, $3, $4, $5::jsonb, $6::uuid, $7::uuid
      )`,
      [STORE_A, saleAId, 'SALE-STOREA-001', 'cash', itemsA, sharedIdemKey, OWNER_USER_ID]
    );

    // Store B attempts to reuse Store A's idempotency key
    await db.exec(`SET request.jwt.claim.sub = '${STORE_B_USER_ID}';`);
    const saleBId = '77777777-2222-4222-8222-222222222222';
    const itemsB = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_B,
        product_name: 'Basmati Rice Store B',
        quantity: 1.0,
        unit_price: 100.0,
        discount: 0,
        total: 100.0,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, $2::uuid, $3, $4, $5::jsonb, $6::uuid, $7::uuid
          )`,
          [STORE_B, saleBId, 'SALE-STOREB-001', 'cash', itemsB, sharedIdemKey, STORE_B_USER_ID]
        );
      },
      (err) => {
        assert.match(err.message, /belongs to another store/i);
        // Error code 42501 (insufficient privilege / security violation)
        return true;
      }
    );
  });

  await t.test('3. Forged conversion factor (client claims 10kg with unit_factor=0.001)', async () => {
    const db = await setupHardenedDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const forgedItems = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 10.0,
        unit_price: 100.0,
        discount: 0,
        total: 1000.0,
        unit: 'kg',
        unit_factor: 0.001, // FORGED! Authoritative factor for kg -> g is 1000.0
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, gen_random_uuid(), 'SALE-FORGE-FACTOR', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid
          )`,
          [STORE_A, forgedItems, CASHIER_USER_ID]
        );
      },
      (err) => {
        assert.match(err.message, /Conversion Violation|Forged or invalid unit factor/i);
        return true;
      }
    );

    // Stock remains 10,000 g (no stock deducted)
    const invRes = await db.query(
      `SELECT current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_RICE_KG_A]
    );
    assert.equal(Number(invRes.rows[0].current_stock_base), 10000.0);
  });

  await t.test('4. Forged sale price and total (math mismatch and catalog price tamper)', async () => {
    const db = await setupHardenedDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    // Case A: Mathematical mismatch (qty 2 * price 100 - disc 0 = 200 != 50)
    const mathMismatchItems = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 2.0,
        unit_price: 100.0,
        discount: 0,
        total: 50.0, // FORGED total!
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, gen_random_uuid(), 'SALE-FORGE-MATH', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid
          )`,
          [STORE_A, mathMismatchItems, CASHIER_USER_ID]
        );
      },
      (err) => {
        assert.match(err.message, /Math Violation|Line total/i);
        return true;
      }
    );

    // Case B: Forged base unit price (claiming base unit price is 10.00 when catalog selling_price is 100.00)
    const basePriceTamperItems = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 1.0,
        unit_price: 10.0, // FORGED unit price for base item
        discount: 0,
        total: 10.0,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, gen_random_uuid(), 'SALE-FORGE-PRICE', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid
          )`,
          [STORE_A, basePriceTamperItems, CASHIER_USER_ID]
        );
      },
      (err) => {
        assert.match(err.message, /Pricing Violation|Base unit price/i);
        return true;
      }
    );
  });

  await t.test('5. Forged override identity (cashier impersonation bound to auth.uid)', async () => {
    const db = await setupHardenedDatabase();

    // Configure store policy: allow_cashier_override = false (only manager/owner allowed)
    await db.query(
      `UPDATE public.store_pricing_policies SET allow_cashier_override = false WHERE store_id = $1`,
      [STORE_A]
    );

    // Authenticated as Cashier
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const overrideItems = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 1.0,
        unit_price: 90.0, // Manual override from 100 to 90
        discount: 0,
        total: 90.0,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'manual_override',
        original_price: 100.0,
        override_reason: 'Regular customer goodwill',
        override_by: MANAGER_USER_ID, // Cashier attempts to forge Manager's ID!
      },
    ]);

    // 5A: Cashier rejected when cashier override is disabled
    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, gen_random_uuid(), 'SALE-CASHIER-OVERRIDE', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid
          )`,
          [STORE_A, overrideItems, CASHIER_USER_ID]
        );
      },
      (err) => {
        assert.match(err.message, /Cashiers are not permitted to manually override/i);
        return true;
      }
    );

    // 5B: Now allow cashier override in policy. Cashier attempts to forge manager ID.
    // Database must securely bind override_by to the caller's actual identity (CASHIER_USER_ID).
    await db.query(
      `UPDATE public.store_pricing_policies SET allow_cashier_override = true WHERE store_id = $1`,
      [STORE_A]
    );

    const saleId = '77777777-5555-4555-8555-555555555555';
    await db.query(
      `SELECT public.post_sale_atomic(
        $1::uuid, $2::uuid, 'SALE-CASHIER-VALID', 'cash', $3::jsonb, gen_random_uuid(), $4::uuid
      )`,
      [STORE_A, saleId, overrideItems, CASHIER_USER_ID]
    );

    const itemRow = await db.query(
      `SELECT override_by FROM public.sale_items WHERE sale_id = $1`,
      [saleId]
    );
    // Verified: override_by is bound to CASHIER_USER_ID, not the forged MANAGER_USER_ID
    assert.equal(itemRow.rows[0].override_by, CASHIER_USER_ID);
  });

  await t.test('6. Unauthorized RPC execution (non-member rejected)', async () => {
    const db = await setupHardenedDatabase();

    // Authenticated as User B (belongs to Store B, not Store A)
    await db.exec(`SET request.jwt.claim.sub = '${STORE_B_USER_ID}';`);

    const items = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 1.0,
        unit_price: 100.0,
        discount: 0,
        total: 100.0,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, gen_random_uuid(), 'SALE-UNAUTH', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid
          )`,
          [STORE_A, items, STORE_B_USER_ID]
        );
      },
      (err) => {
        assert.match(err.message, /Security Violation: User .* is not authorized/i);
        return true;
      }
    );
  });

  await t.test('7. Attempted deletion of completed sales (prevented by trigger)', async () => {
    const db = await setupHardenedDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${OWNER_USER_ID}';`);

    const saleId = '77777777-7777-4777-8777-777777777777';
    const items = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 1.0,
        unit_price: 100.0,
        discount: 0,
        total: 100.0,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    await db.query(
      `SELECT public.post_sale_atomic(
        $1::uuid, $2::uuid, 'SALE-NO-DELETE', 'cash', $3::jsonb, gen_random_uuid(), $4::uuid
      )`,
      [STORE_A, saleId, items, OWNER_USER_ID]
    );

    // Attempt direct DELETE on public.sales
    await assert.rejects(
      async () => {
        await db.query(`DELETE FROM public.sales WHERE id = $1`, [saleId]);
      },
      (err) => {
        assert.match(err.message, /immutable and cannot be deleted/i);
        return true;
      }
    );

    // Attempt direct DELETE on public.sale_items
    await assert.rejects(
      async () => {
        await db.query(`DELETE FROM public.sale_items WHERE sale_id = $1`, [saleId]);
      },
      (err) => {
        assert.match(err.message, /immutable and cannot be deleted/i);
        return true;
      }
    );
  });

  await t.test('8. Cross-store price-tier references (referencing Store B tier in Store A rejected)', async () => {
    const db = await setupHardenedDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${OWNER_USER_ID}';`);

    const tierBId = 'eeeeeeee-2222-4222-8222-222222222222';
    // Create tier in Store B
    await db.query(
      `INSERT INTO public.product_price_tiers (
        id, store_id, inventory_item_id, unit, min_quantity, price, tier_type, name
      ) VALUES (
        $1::uuid, $2::uuid, $3::uuid, 'kg', 5.0, 75.0, 'tier', 'Store B Rice Bulk'
      )`,
      [tierBId, STORE_B, ITEM_RICE_KG_B]
    );

    // Store A tries to submit a sale referencing Store B's tier
    const crossStoreItems = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 5.0,
        unit_price: 75.0,
        discount: 0,
        total: 375.0,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'tier',
        price_tier_id: tierBId, // Foreign store tier!
      },
    ]);

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, gen_random_uuid(), 'SALE-CROSS-TIER', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid
          )`,
          [STORE_A, crossStoreItems, OWNER_USER_ID]
        );
      },
      (err) => {
        assert.match(err.message, /belongs to another store/i);
        return true;
      }
    );
  });

  await t.test('9. Promotion expiry during offline replay (deterministic time validation)', async () => {
    const db = await setupHardenedDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const promoTierId = 'ffffffff-1111-4111-8111-111111111111';
    const startsAt = '2026-11-20T10:00:00Z';
    const endsAt = '2026-11-20T14:00:00Z';

    await db.query(
      `INSERT INTO public.product_price_tiers (
        id, store_id, inventory_item_id, unit, min_quantity, price, tier_type, name, starts_at, ends_at
      ) VALUES (
        $1::uuid, $2::uuid, $3::uuid, 'kg', 1.0, 80.0, 'promo', 'Festive Offer', $4::timestamptz, $5::timestamptz
      )`,
      [promoTierId, STORE_A, ITEM_RICE_KG_A, startsAt, endsAt]
    );

    const promoItems = (price, total) => JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 1.0,
        unit_price: price,
        discount: 0,
        total: total,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'promo',
        price_tier_id: promoTierId,
      },
    ]);

    // 9A: Offline sale recorded within the promotional window (2026-11-20T12:00:00Z)
    // Synchronizing later: must be deterministically ACCEPTED!
    const validOfflineTime = '2026-11-20T12:00:00Z';
    const validRes = await db.query(
      `SELECT public.post_sale_atomic(
        $1::uuid, gen_random_uuid(), 'SALE-OFFLINE-VALID', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid, $4::timestamptz
      ) as result`,
      [STORE_A, promoItems(80.0, 80.0), CASHIER_USER_ID, validOfflineTime]
    );
    const vr = typeof validRes.rows[0].result === 'string' ? JSON.parse(validRes.rows[0].result) : validRes.rows[0].result;
    assert.equal(vr.status, 'success');

    // 9B: Transaction created AFTER promo expired (2026-11-20T15:00:00Z) trying to claim promo:
    // Must be REJECTED!
    const expiredOfflineTime = '2026-11-20T15:00:00Z';
    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, gen_random_uuid(), 'SALE-OFFLINE-EXPIRED', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid, $4::timestamptz
          )`,
          [STORE_A, promoItems(80.0, 80.0), CASHIER_USER_ID, expiredOfflineTime]
        );
      },
      (err) => {
        assert.match(err.message, /Promotional tier .* expired/i);
        return true;
      }
    );
  });

  await t.test('10. Concurrent sales and stock changes (prevent negative stock)', async () => {
    const db = await setupHardenedDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    // Basmati rice has 10,000 g (10 kg)
    const itemsBuy8kg = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 8.0,
        unit_price: 100.0,
        discount: 0,
        total: 800.0,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    // First sale takes 8 kg (leaving 2 kg)
    await db.query(
      `SELECT public.post_sale_atomic(
        $1::uuid, gen_random_uuid(), 'SALE-CONC-1', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid
      )`,
      [STORE_A, itemsBuy8kg, CASHIER_USER_ID]
    );

    // Second sale attempts to take another 8 kg (only 2 kg available)
    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, gen_random_uuid(), 'SALE-CONC-2', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid
          )`,
          [STORE_A, itemsBuy8kg, CASHIER_USER_ID]
        );
      },
      (err) => {
        assert.match(err.message, /Insufficient stock/i);
        return true;
      }
    );

    // Balance remains exactly 2000 g (2 kg) and never negative
    const invRes = await db.query(
      `SELECT current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_RICE_KG_A]
    );
    assert.equal(Number(invRes.rows[0].current_stock_base), 2000.0);
  });

  await t.test('11. Failed multi-item sale rollback (item 2 failure rolls back item 1 stock)', async () => {
    const db = await setupHardenedDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    // Multi-item sale:
    // Item 1: Rice 2 kg (valid, stock available)
    // Item 2: Oil 20 L (invalid, only 10 L available -> Insufficient stock!)
    const multiItems = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 2.0,
        unit_price: 100.0,
        discount: 0,
        total: 200.0,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
      {
        inventory_item_id: ITEM_OIL_L_A,
        product_name: 'Mustard Oil',
        quantity: 20.0, // Excessive: only 10 L in stock
        unit_price: 150.0,
        discount: 0,
        total: 3000.0,
        unit: 'L',
        unit_factor: 1000.0,
        base_unit: 'ml',
        stock_unit: 'L',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, gen_random_uuid(), 'SALE-MULTI-ROLLBACK', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid
          )`,
          [STORE_A, multiItems, CASHIER_USER_ID]
        );
      },
      (err) => {
        assert.match(err.message, /Insufficient stock/i);
        return true;
      }
    );

    // Rice stock must NOT be deducted: still 10,000 g!
    const riceRes = await db.query(
      `SELECT current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_RICE_KG_A]
    );
    assert.equal(Number(riceRes.rows[0].current_stock_base), 10000.0);

    // Oil stock must NOT be deducted: still 10,000 ml!
    const oilRes = await db.query(
      `SELECT current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_OIL_L_A]
    );
    assert.equal(Number(oilRes.rows[0].current_stock_base), 10000.0);
  });

  await t.test('12. Historical snapshot tampering (UPDATE to sale_items rejected)', async () => {
    const db = await setupHardenedDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${OWNER_USER_ID}';`);

    const saleId = '77777777-9999-4999-8999-999999999999';
    const items = JSON.stringify([
      {
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 1.0,
        unit_price: 100.0,
        discount: 0,
        total: 100.0,
        unit: 'kg',
        unit_factor: 1000.0,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    await db.query(
      `SELECT public.post_sale_atomic(
        $1::uuid, $2::uuid, 'SALE-TAMPER-TEST', 'cash', $3::jsonb, gen_random_uuid(), $4::uuid
      )`,
      [STORE_A, saleId, items, OWNER_USER_ID]
    );

    // Attempt to tamper with price
    await assert.rejects(
      async () => {
        await db.query(
          `UPDATE public.sale_items SET unit_price = 10.0, total = 10.0 WHERE sale_id = $1`,
          [saleId]
        );
      },
      (err) => {
        assert.match(err.message, /Historical sale snapshots are immutable/i);
        return true;
      }
    );

    // Attempt to tamper with conversion snapshot
    await assert.rejects(
      async () => {
        await db.query(
          `UPDATE public.sale_items SET quantity_base = 500 WHERE sale_id = $1`,
          [saleId]
        );
      },
      (err) => {
        assert.match(err.message, /Historical sale snapshots are immutable/i);
        return true;
      }
    );
  });

});
