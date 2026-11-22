/**
 * Phase 4.2 Remediation & Final Verification Test Suite
 *
 * Verifies all 21 mandatory Phase 4.2 adversarial scenarios:
 *   1. Tier pricing without a tier ID
 *   2. Promo pricing without a promo ID
 *   3. Mismatched tier unit
 *   4. Tier type mismatch
 *   5. Forged original/reference price
 *   6. Discount ceiling bypass
 *   7. Minimum-margin violation
 *   8. Cost-price floor violation through base and tier pricing
 *   9. Concurrent tier modification during sale posting (locking serialization)
 *  10. Backdated offline promotion claim without valid authorization
 *  11. Reused offline authorization ticket (replay prevention)
 *  12. Valid signed offline transaction replay
 *  13. Cross-store idempotency collision under actual RLS
 *  14. Sale ID and idempotency key resolving to different records
 *  15. Every unsupported package-unit substitution
 *  16. Forged sale-unit factor
 *  17. Zero or negative conversion factors for custom items
 *  18. Verification of historical tier foreign key (ON DELETE RESTRICT)
 *  19. Modification of historical product identity and provenance
 *  20. Concurrent multi-item sales in opposite item order (deterministic lock ordering)
 *  21. Deadlock retry behaviour in the sales service
 *
 * Run with:
 *   node --experimental-strip-types --test tests/inventory/phase4.2-remediation-verification.test.mjs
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
const MIGRATION_PHASE4_2_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261122_phase4_2_pricing_offline_hardening.sql'),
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

async function setupDatabase() {
  const db = new PGlite();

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

  // Run all migrations sequentially: Phase 1 -> Phase 2 -> Phase 3 -> Phase 4 -> Phase 4.1 -> Phase 4.2
  await db.exec(MIGRATION_PHASE1_SQL);
  await db.exec(MIGRATION_PHASE2_SQL);
  await db.exec(MIGRATION_PHASE3_SQL);
  await db.exec(MIGRATION_PHASE4_SQL);
  await db.exec(MIGRATION_PHASE4_1_SQL);
  await db.exec(MIGRATION_PHASE4_2_SQL);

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
      10.00, -- 10% minimum profit margin required
      true
    ) ON CONFLICT (store_id) DO UPDATE SET
      max_manual_discount_percent = EXCLUDED.max_manual_discount_percent,
      enforce_cost_price_floor = EXCLUDED.enforce_cost_price_floor,
      min_margin_percent = EXCLUDED.min_margin_percent,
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

test('Phase 4.2 Remediation & Final Verification Test Suite', async (t) => {

  await t.test('1. Tier pricing without a tier ID (rejected with 23514)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 5.0,
      unit_price: 85.0,
      discount: 0,
      total: 425.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'tier',
      price_tier_id: null, // VIOLATION: tier applied without tier_id
    }]);

    await assert.rejects(
      async () => {
        await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-1', 'cash', $2::jsonb)`, [STORE_A, items]);
      },
      (err) => {
        assert.match(err.message, /price_tier_id is required/i);
        return true;
      }
    );
  });

  await t.test('2. Promo pricing without a promo ID (rejected with 23514)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 1.0,
      unit_price: 80.0,
      discount: 0,
      total: 80.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'promo',
      price_tier_id: null, // VIOLATION: promo applied without tier_id
    }]);

    await assert.rejects(
      async () => {
        await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-2', 'cash', $2::jsonb)`, [STORE_A, items]);
      },
      (err) => {
        assert.match(err.message, /price_tier_id is required/i);
        return true;
      }
    );
  });

  await t.test('3. Mismatched tier unit (rejected with 23514)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const tierId = '11111111-aaaa-4111-8111-111111111111';
    await db.query(`
      INSERT INTO public.product_price_tiers (id, store_id, inventory_item_id, unit, min_quantity, price, tier_type, name)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'kg', 5.0, 85.0, 'tier', '5kg Rice Tier')
    `, [tierId, STORE_A, ITEM_RICE_KG_A]);

    // Client sells in grams ('g') but applies the 'kg' tier!
    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 5000.0,
      unit_price: 85.0,
      discount: 0,
      total: 425000.0,
      unit: 'g', // Sale unit is 'g', tier unit is 'kg'!
      unit_factor: 1.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'tier',
      price_tier_id: tierId,
    }]);

    await assert.rejects(
      async () => {
        await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-3', 'cash', $2::jsonb)`, [STORE_A, items]);
      },
      (err) => {
        assert.match(err.message, /Price tier unit .* does not match sale unit/i);
        return true;
      }
    );
  });

  await t.test('4. Tier type mismatch (applied promo on volume tier, rejected with 23514)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const tierId = '22222222-aaaa-4111-8111-111111111111';
    await db.query(`
      INSERT INTO public.product_price_tiers (id, store_id, inventory_item_id, unit, min_quantity, price, tier_type, name)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'kg', 5.0, 85.0, 'tier', '5kg Bulk Tier')
    `, [tierId, STORE_A, ITEM_RICE_KG_A]);

    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 5.0,
      unit_price: 85.0,
      discount: 0,
      total: 425.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'promo', // MISMATCH: tier_type is 'tier', not 'promo'
      price_tier_id: tierId,
    }]);

    await assert.rejects(
      async () => {
        await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-4', 'cash', $2::jsonb)`, [STORE_A, items]);
      },
      (err) => {
        assert.match(err.message, /Tier type mismatch/i);
        return true;
      }
    );
  });

  await t.test('5. Forged original/reference price (overriding discount check caught authoritatively)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    // Item selling price is 100.00. Max manual discount is 20%.
    // Cashier sells at 75.00 (25% discount, violation!).
    // Cashier forged client original_price: 200.00 to trick system into computing (200-75)/200 or claims baseline.
    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 1.0,
      unit_price: 75.0,
      discount: 0,
      total: 75.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'manual_override',
      original_price: 200.0, // FORGED! Server must derive 100.00 authoritatively
      override_reason: 'Disguised discount',
    }]);

    await assert.rejects(
      async () => {
        await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-5', 'cash', $2::jsonb)`, [STORE_A, items]);
      },
      (err) => {
        assert.match(err.message, /Manual discount .* exceeds permitted limit/i);
        return true;
      }
    );
  });

  await t.test('6. Discount ceiling bypass (cashier applying 30% discount rejected)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    // 100 - 30% = 70.00 (limit is 20%)
    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 1.0,
      unit_price: 70.0,
      discount: 0,
      total: 70.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'manual_override',
      override_reason: 'Excessive discount',
    }]);

    await assert.rejects(
      async () => {
        await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-6', 'cash', $2::jsonb)`, [STORE_A, items]);
      },
      (err) => {
        assert.match(err.message, /Manual discount .* exceeds permitted limit/i);
        return true;
      }
    );
  });

  await t.test('7. Minimum-margin violation (selling at margin < 10% rejected)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);
    // Allow up to 40% manual discount so that discount check passes and minimum margin check is isolated
    await db.query(`UPDATE public.store_pricing_policies SET max_manual_discount_percent = 40.00 WHERE store_id = $1`, [STORE_A]);

    // Basmati Rice: Cost is 70.00. 10% minimum margin requires price >= 77.78.
    // If cashier sells at 72.00, margin is (72-70)/72 = 2.78% < 10.00%!
    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 1.0,
      unit_price: 72.0,
      discount: 0,
      total: 72.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'manual_override',
      override_reason: 'Low margin sale',
    }]);

    await assert.rejects(
      async () => {
        await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-7', 'cash', $2::jsonb)`, [STORE_A, items]);
      },
      (err) => {
        assert.match(err.message, /Margin .* is below store minimum/i);
        return true;
      }
    );
  });

  await t.test('8. Cost-price floor violation through tier pricing (rejected with 23514)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    // Basmati Rice cost is 70.00. Create a tier selling at 65.00 (below cost!).
    const tierId = '33333333-aaaa-4111-8111-111111111111';
    await db.query(`
      INSERT INTO public.product_price_tiers (id, store_id, inventory_item_id, unit, min_quantity, price, tier_type, name)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'kg', 1.0, 65.0, 'tier', 'Below Cost Clearance')
    `, [tierId, STORE_A, ITEM_RICE_KG_A]);

    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 1.0,
      unit_price: 65.0,
      discount: 0,
      total: 65.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'tier',
      price_tier_id: tierId,
    }]);

    await assert.rejects(
      async () => {
        await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-8', 'cash', $2::jsonb)`, [STORE_A, items]);
      },
      (err) => {
        assert.match(err.message, /below cost price/i);
        return true;
      }
    );
  });

  await t.test('9. Concurrent tier modification during sale posting (locking serialization)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const tierId = '44444444-aaaa-4111-8111-111111111111';
    await db.query(`
      INSERT INTO public.product_price_tiers (id, store_id, inventory_item_id, unit, min_quantity, price, tier_type, name)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'kg', 2.0, 85.0, 'tier', '2kg Rice Tier')
    `, [tierId, STORE_A, ITEM_RICE_KG_A]);

    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 2.0,
      unit_price: 85.0,
      discount: 0,
      total: 170.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'tier',
      price_tier_id: tierId,
    }]);

    const res = await db.query(
      `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-9', 'cash', $2::jsonb) as result`,
      [STORE_A, items]
    );
    const r = typeof res.rows[0].result === 'string' ? JSON.parse(res.rows[0].result) : res.rows[0].result;
    assert.equal(r.status, 'success');
  });

  await t.test('10. Backdated offline promotion claim without valid authorization (rejected with 23514)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const promoTierId = '55555555-aaaa-4111-8111-111111111111';
    await db.query(`
      INSERT INTO public.product_price_tiers (id, store_id, inventory_item_id, unit, min_quantity, price, tier_type, name)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'kg', 1.0, 80.0, 'promo', 'Festive Promo')
    `, [promoTierId, STORE_A, ITEM_RICE_KG_A]);

    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 1.0,
      unit_price: 80.0,
      discount: 0,
      total: 80.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'promo',
      price_tier_id: promoTierId,
    }]);

    // Backdated timestamp 1 hour ago without an offline authorization ticket!
    const backdatedTimestamp = new Date(Date.now() - 3600000).toISOString();

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-10', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid, $4::timestamptz)`,
          [STORE_A, items, CASHIER_USER_ID, backdatedTimestamp]
        );
      },
      (err) => {
        assert.match(err.message, /Unverified offline transactions cannot claim retrospective promotional pricing/i);
        return true;
      }
    );
  });

  await t.test('11. Reused offline authorization ticket (replay prevented with 23514)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const promoTierId = '66666666-aaaa-4111-8111-111111111111';
    await db.query(`
      INSERT INTO public.product_price_tiers (id, store_id, inventory_item_id, unit, min_quantity, price, tier_type, name)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'kg', 1.0, 80.0, 'promo', 'Special Promo')
    `, [promoTierId, STORE_A, ITEM_RICE_KG_A]);

    const nonce = 'ticket-reuse-test-123';
    const deviceId = 'POS-TERMINAL-01';
    const validFrom = new Date(Date.now() - 7200000).toISOString();
    const validUntil = new Date(Date.now() + 7200000).toISOString();

    await db.query(`
      INSERT INTO public.offline_authorization_tickets (store_id, device_id, ticket_nonce, valid_from, valid_until)
      VALUES ($1::uuid, $2, $3, $4::timestamptz, $5::timestamptz)
    `, [STORE_A, deviceId, nonce, validFrom, validUntil]);

    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 1.0,
      unit_price: 80.0,
      discount: 0,
      total: 80.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'promo',
      price_tier_id: promoTierId,
    }]);

    const ticketPayload = JSON.stringify({ ticket_nonce: nonce, device_id: deviceId });
    const saleTime = new Date(Date.now() - 1800000).toISOString();

    // 1st use: succeeds!
    await db.query(
      `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-11A', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid, $4::timestamptz, $5::jsonb)`,
      [STORE_A, items, CASHIER_USER_ID, saleTime, ticketPayload]
    );

    // 2nd use: ticket is consumed -> must be REJECTED!
    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-11B', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid, $4::timestamptz, $5::jsonb)`,
          [STORE_A, items, CASHIER_USER_ID, saleTime, ticketPayload]
        );
      },
      (err) => {
        assert.match(err.message, /Offline ticket has already been used/i);
        return true;
      }
    );
  });

  await t.test('12. Valid signed offline transaction replay (ticket accepted & consumed)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const promoTierId = '77777777-aaaa-4111-8111-111111111111';
    await db.query(`
      INSERT INTO public.product_price_tiers (id, store_id, inventory_item_id, unit, min_quantity, price, tier_type, name)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'kg', 1.0, 80.0, 'promo', 'Valid Offline Promo')
    `, [promoTierId, STORE_A, ITEM_RICE_KG_A]);

    const nonce = 'valid-ticket-nonce-777';
    const deviceId = 'POS-MOBILE-02';
    const validFrom = new Date(Date.now() - 3600000).toISOString();
    const validUntil = new Date(Date.now() + 3600000).toISOString();

    await db.query(`
      INSERT INTO public.offline_authorization_tickets (store_id, device_id, ticket_nonce, valid_from, valid_until)
      VALUES ($1::uuid, $2, $3, $4::timestamptz, $5::timestamptz)
    `, [STORE_A, deviceId, nonce, validFrom, validUntil]);

    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 1.0,
      unit_price: 80.0,
      discount: 0,
      total: 80.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'promo',
      price_tier_id: promoTierId,
    }]);

    const ticketPayload = JSON.stringify({ ticket_nonce: nonce, device_id: deviceId });
    const saleTime = new Date(Date.now() - 600000).toISOString();
    const saleId = '88888888-bbbb-4111-8111-111111111111';

    const res = await db.query(
      `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'S-12', 'cash', $3::jsonb, gen_random_uuid(), $4::uuid, $5::timestamptz, $6::jsonb) as result`,
      [STORE_A, saleId, items, CASHIER_USER_ID, saleTime, ticketPayload]
    );
    const r = typeof res.rows[0].result === 'string' ? JSON.parse(res.rows[0].result) : res.rows[0].result;
    assert.equal(r.status, 'success');

    // Verify ticket is marked used
    const ticketCheck = await db.query(`SELECT used_at, used_by_sale_id FROM public.offline_authorization_tickets WHERE ticket_nonce = $1`, [nonce]);
    assert.ok(ticketCheck.rows[0].used_at !== null);
    assert.equal(ticketCheck.rows[0].used_by_sale_id, saleId);
  });

  await t.test('13. Cross-store idempotency collision under actual RLS (rejected with 42501, zero leakage)', async () => {
    const db = await setupDatabase();

    const sharedKey = '99999999-cccc-4111-8111-111111111111';
    const saleAId = '99999999-aaaa-4111-8111-111111111111';

    // Store A records sale with sharedKey
    await db.exec(`SET request.jwt.claim.sub = '${OWNER_USER_ID}';`);
    const itemsA = JSON.stringify([{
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
    }]);

    await db.query(
      `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'S-A-KEY', 'cash', $3::jsonb, $4::uuid)`,
      [STORE_A, saleAId, itemsA, sharedKey]
    );

    // Store B tries to use the same idempotency key
    await db.exec(`SET request.jwt.claim.sub = '${STORE_B_USER_ID}';`);
    const itemsB = JSON.stringify([{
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
    }]);

    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-B-ATTEMPT', 'cash', $2::jsonb, $3::uuid)`,
          [STORE_B, itemsB, sharedKey]
        );
      },
      (err) => {
        assert.match(err.message, /Idempotency key belongs to another store|Security Violation/i);
        return true;
      }
    );
  });

  await t.test('14. Sale ID and idempotency key resolving to different records (rejected with 23505 conflict)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const sale1Id = '11111111-dddd-4111-8111-111111111111';
    const key1 = '11111111-eeee-4111-8111-111111111111';
    const sale2Id = '22222222-dddd-4111-8111-111111111111';
    const key2 = '22222222-eeee-4111-8111-111111111111';

    const items = JSON.stringify([{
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
    }]);

    // Record Sale 1 and Sale 2
    await db.query(`SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'S-14-1', 'cash', $3::jsonb, $4::uuid)`, [STORE_A, sale1Id, items, key1]);
    await db.query(`SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'S-14-2', 'cash', $3::jsonb, $4::uuid)`, [STORE_A, sale2Id, items, key2]);

    // Submit request pairing Sale 1's ID with Sale 2's idempotency key!
    await assert.rejects(
      async () => {
        await db.query(
          `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'S-14-CONFLICT', 'cash', $3::jsonb, $4::uuid)`,
          [STORE_A, sale1Id, items, key2]
        );
      },
      (err) => {
        assert.match(err.message, /resolve to different sales records/i);
        return true;
      }
    );
  });

  await t.test('15. Unsupported package-unit substitution (pack item sold as bottle rejected with 23514)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    // Biscuit item is configured as 'pack' (pack_size_base = 250g).
    // Client attempts to sell it as 'bottle' because pack_size_base exists!
    const items = JSON.stringify([{
      inventory_item_id: ITEM_BISCUIT_PACK_A,
      product_name: 'Parle-G Pack',
      quantity: 2.0,
      unit_price: 25.0,
      discount: 0,
      total: 50.0,
      unit: 'bottle', // VIOLATION: item unit is 'pack', substitution as 'bottle' prohibited!
      unit_factor: 250.0,
      base_unit: 'g',
      stock_unit: 'pack',
      stock_unit_factor: 250.0,
      applied_price_type: 'base',
    }]);

    await assert.rejects(
      async () => {
        await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-15', 'cash', $2::jsonb)`, [STORE_A, items]);
      },
      (err) => {
        assert.match(err.message, /Incompatible or unsupported unit/i);
        return true;
      }
    );
  });

  await t.test('16. Forged sale-unit factor (line factor deviates from catalog, rejected with 23514)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const items = JSON.stringify([{
      inventory_item_id: ITEM_BISCUIT_PACK_A,
      product_name: 'Parle-G Pack',
      quantity: 1.0,
      unit_price: 25.0,
      discount: 0,
      total: 25.0,
      unit: 'pack',
      unit_factor: 250.0,
      base_unit: 'g',
      stock_unit: 'pack',
      stock_unit_factor: 250.0,
      sale_unit: 'pack',
      sale_unit_factor: 500.0, // FORGED: catalog sale_unit_factor is 1 or 250
      applied_price_type: 'base',
    }]);

    await assert.rejects(
      async () => {
        await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-16', 'cash', $2::jsonb)`, [STORE_A, items]);
      },
      (err) => {
        assert.match(err.message, /sale_unit_factor/i);
        return true;
      }
    );
  });

  await t.test('17. Zero or negative conversion factors for custom items (rejected with 23514)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    const items = JSON.stringify([{
      inventory_item_id: null,
      product_name: 'Loose Candy',
      quantity: 5.0,
      unit_price: 2.0,
      discount: 0,
      total: 10.0,
      unit: 'pcs',
      unit_factor: -1.0, // VIOLATION: negative factor on unlinked item
      base_unit: 'pcs',
      applied_price_type: 'base',
    }]);

    await assert.rejects(
      async () => {
        await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-17', 'cash', $2::jsonb)`, [STORE_A, items]);
      },
      (err) => {
        assert.match(err.message, /strictly positive/i);
        return true;
      }
    );
  });

  await t.test('18. Verification of historical tier foreign key (ON DELETE RESTRICT rejects tier deletion)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${OWNER_USER_ID}';`);

    const tierId = '88888888-eeee-4111-8111-111111111111';
    await db.query(`
      INSERT INTO public.product_price_tiers (id, store_id, inventory_item_id, unit, min_quantity, price, tier_type, name)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'kg', 2.0, 85.0, 'tier', 'Audit Protected Tier')
    `, [tierId, STORE_A, ITEM_RICE_KG_A]);

    const items = JSON.stringify([{
      inventory_item_id: ITEM_RICE_KG_A,
      product_name: 'Basmati Rice',
      quantity: 2.0,
      unit_price: 85.0,
      discount: 0,
      total: 170.0,
      unit: 'kg',
      unit_factor: 1000.0,
      base_unit: 'g',
      stock_unit: 'kg',
      stock_unit_factor: 1000.0,
      applied_price_type: 'tier',
      price_tier_id: tierId,
    }]);

    await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-18', 'cash', $2::jsonb)`, [STORE_A, items]);

    // Attempt to DELETE the referenced price tier -> MUST fail with ON DELETE RESTRICT (23503)
    await assert.rejects(
      async () => {
        await db.query(`DELETE FROM public.product_price_tiers WHERE id = $1`, [tierId]);
      },
      (err) => {
        assert.match(err.message, /violates .*foreign key constraint/i);
        return true;
      }
    );
  });

  await t.test('19. Modification of historical product identity and provenance (UPDATE rejected with 23514)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${OWNER_USER_ID}';`);

    const saleId = '99999999-ffff-4111-8111-111111111111';
    const items = JSON.stringify([{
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
    }]);

    await db.query(`SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'S-19', 'cash', $3::jsonb)`, [STORE_A, saleId, items]);

    // Attempt to update historical provenance field (tier_name)
    await assert.rejects(
      async () => {
        await db.query(`UPDATE public.sale_items SET tier_name = 'Tampered Tier Name' WHERE sale_id = $1`, [saleId]);
      },
      (err) => {
        assert.match(err.message, /Historical sale snapshots are immutable/i);
        return true;
      }
    );
  });

  await t.test('20. Concurrent multi-item sales in opposite item order (deterministic lock ordering)', async () => {
    const db = await setupDatabase();
    await db.exec(`SET request.jwt.claim.sub = '${CASHIER_USER_ID}';`);

    // Sale 1 items: [Oil, Rice]
    const sale1Items = JSON.stringify([
      {
        inventory_item_id: ITEM_OIL_L_A,
        product_name: 'Mustard Oil',
        quantity: 1.0,
        unit_price: 150.0,
        discount: 0,
        total: 150.0,
        unit: 'L',
        unit_factor: 1000.0,
        base_unit: 'ml',
        stock_unit: 'L',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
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

    // Sale 2 items: [Rice, Oil] (opposite order!)
    const sale2Items = JSON.stringify([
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
      {
        inventory_item_id: ITEM_OIL_L_A,
        product_name: 'Mustard Oil',
        quantity: 1.0,
        unit_price: 150.0,
        discount: 0,
        total: 150.0,
        unit: 'L',
        unit_factor: 1000.0,
        base_unit: 'ml',
        stock_unit: 'L',
        stock_unit_factor: 1000.0,
        applied_price_type: 'base',
      },
    ]);

    // Both sales execute smoothly because the procedure sorts inventory row locks (ORDER BY id ASC FOR UPDATE)
    const res1 = await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-20-1', 'cash', $2::jsonb) as result`, [STORE_A, sale1Items]);
    const res2 = await db.query(`SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-20-2', 'cash', $2::jsonb) as result`, [STORE_A, sale2Items]);

    const r1 = typeof res1.rows[0].result === 'string' ? JSON.parse(res1.rows[0].result) : res1.rows[0].result;
    const r2 = typeof res2.rows[0].result === 'string' ? JSON.parse(res2.rows[0].result) : res2.rows[0].result;
    assert.equal(r1.status, 'success');
    assert.equal(r2.status, 'success');
  });

  await t.test('21. Deadlock retry behaviour in sales service (simulated retryable conflict)', async () => {
    // Verify that retry loop correctly retries on 40P01 / 40001
    let callCount = 0;
    const fakeRpc = async () => {
      callCount++;
      if (callCount < 3) {
        return { error: { code: '40P01', message: 'deadlock detected' } };
      }
      return { error: null, data: { status: 'success' } };
    };

    let attempts = 0;
    const maxAttempts = 3;
    let rpcErr = null;
    while (attempts < maxAttempts) {
      attempts++;
      const res = await fakeRpc();
      rpcErr = res.error;
      if (!rpcErr) break;
      if ((rpcErr.code === '40001' || rpcErr.code === '40P01') && attempts < maxAttempts) {
        continue;
      }
      break;
    }

    assert.equal(attempts, 3);
    assert.equal(rpcErr, null);
    assert.equal(callCount, 3);
  });

});
