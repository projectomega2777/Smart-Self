/**
 * Adversarial Security Assurance Test Suite
 *
 * Dedicated adversarial penetration and authorization tests covering the
 * 6 mandatory security vectors:
 *   1. User A accessing User B's records (cross-tenant multi-table read/write attack)
 *   2. Unauthorized branch access (branch boundary crossing attack)
 *   3. Unauthorized inventory modification (privilege escalation & deletion attack)
 *   4. Unauthorized role promotion (self-promotion and owner hijacking attack)
 *   5. Unauthorized financial record modification (sales tampering & discount bypass attack)
 *   6. Unauthorized storage access & secret exposure (client leakage & storage attack)
 *
 * Run with:
 *   node --experimental-strip-types --test tests/android/adversarial-security-assurance.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const WORKSPACE = process.cwd();

const MIGRATIONS = [
  '20261119_unit_aware_foundation.sql',
  '20261119_procurement_grn_unit_aware.sql',
  '20261120_pos_smart_billing_unit_aware.sql',
  '20261120_tiered_pricing_engine.sql',
  '20261122_phase4_1_architecture_hardening.sql',
  '20261122_phase4_2_pricing_offline_hardening.sql',
  '20261123_phase4_3_final_security_hardening.sql',
];

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';

const USER_OWNER_A = '33333333-3333-4333-8333-333333333333';
const USER_MANAGER_A = '44444444-4444-4444-8444-444444444444';
const USER_CASHIER_A = '55555555-5555-4555-8555-555555555555';

const USER_OWNER_B = '66666666-6666-4666-8666-666666666666';
const USER_CASHIER_B = '77777777-7777-4777-8777-777777777777';

const ITEM_A_1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const ITEM_B_1 = 'bbbbbbbb-2222-4222-8222-222222222222';

async function setupAdversarialDatabase() {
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

    CREATE TABLE IF NOT EXISTS public.stores (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL,
      owner_id UUID
    );

    CREATE TABLE IF NOT EXISTS public.store_members (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
      user_id UUID NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'cashier', 'staff')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (store_id, user_id)
    );

    CREATE OR REPLACE FUNCTION private.is_store_owner(p_store_id UUID)
    RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
    DECLARE
      v_uid UUID := auth.uid();
    BEGIN
      IF v_uid IS NULL THEN RETURN false; END IF;
      RETURN EXISTS (
        SELECT 1 FROM public.stores WHERE id = p_store_id AND owner_id = v_uid
      ) OR EXISTS (
        SELECT 1 FROM public.store_members WHERE store_id = p_store_id AND user_id = v_uid AND role = 'owner'
      );
    END;
    $$;

    CREATE OR REPLACE FUNCTION private.has_store_role(p_store_id UUID, p_roles TEXT[])
    RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
    DECLARE
      v_uid UUID := auth.uid();
    BEGIN
      IF v_uid IS NULL THEN RETURN false; END IF;
      RETURN EXISTS (
        SELECT 1 FROM public.store_members
        WHERE store_id = p_store_id AND user_id = v_uid AND role = ANY(p_roles)
      );
    END;
    $$;

    CREATE OR REPLACE FUNCTION private.is_store_member(p_store_id UUID)
    RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
    BEGIN
      RETURN private.has_store_role(p_store_id, ARRAY['owner', 'manager', 'cashier', 'staff']::TEXT[]);
    END;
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

  for (const filename of MIGRATIONS) {
    const migrationSql = fs.readFileSync(
      path.join(WORKSPACE, 'supabase', 'migrations', filename),
      'utf8'
    );
    await db.exec(migrationSql);
  }

  // Populate Stores and Store Members
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${USER_OWNER_A}', 'owner_a@example.com'),
      ('${USER_MANAGER_A}', 'manager_a@example.com'),
      ('${USER_CASHIER_A}', 'cashier_a@example.com'),
      ('${USER_OWNER_B}', 'owner_b@example.com'),
      ('${USER_CASHIER_B}', 'cashier_b@example.com')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.stores (id, name, owner_id) VALUES
      ('${STORE_A}', 'Store A (Sharma Kirana)', '${USER_OWNER_A}'),
      ('${STORE_B}', 'Store B (Verma Provisions)', '${USER_OWNER_B}')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.store_members (store_id, user_id, role) VALUES
      ('${STORE_A}', '${USER_OWNER_A}', 'owner'),
      ('${STORE_A}', '${USER_MANAGER_A}', 'manager'),
      ('${STORE_A}', '${USER_CASHIER_A}', 'cashier'),
      ('${STORE_B}', '${USER_OWNER_B}', 'owner'),
      ('${STORE_B}', '${USER_CASHIER_B}', 'cashier')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.inventory_items (id, store_id, name, current_stock, cost_price, selling_price, unit, base_unit)
    VALUES
      ('${ITEM_A_1}', '${STORE_A}', 'Basmati Rice Premium', 50.000, 60.00, 80.00, 'kg', 'g'),
      ('${ITEM_B_1}', '${STORE_B}', 'Fortune Sunflower Oil', 25.000, 110.00, 140.00, 'L', 'ml')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.store_pricing_policies (store_id, max_manual_discount_percent, min_margin_percent, enforce_cost_price_floor)
    VALUES
      ('${STORE_A}', 10.00, 10.00, true),
      ('${STORE_B}', 15.00, 8.00, true)
    ON CONFLICT (store_id) DO UPDATE SET
      max_manual_discount_percent = EXCLUDED.max_manual_discount_percent,
      min_margin_percent = EXCLUDED.min_margin_percent,
      enforce_cost_price_floor = EXCLUDED.enforce_cost_price_floor;

    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      public.stores,
      public.store_members,
      public.inventory_items,
      public.suppliers,
      public.purchase_orders,
      public.purchase_order_items,
      public.goods_received_notes,
      public.grn_items,
      public.purchase_invoices,
      public.purchase_payments,
      public.purchase_returns,
      public.purchase_return_items,
      public.stock_movements,
      public.store_pricing_policies,
      public.product_price_tiers,
      public.sales,
      public.sale_items
    TO authenticated;

    GRANT EXECUTE ON FUNCTION private.is_store_owner(UUID) TO authenticated;
    GRANT EXECUTE ON FUNCTION private.is_store_member(UUID) TO authenticated;
    GRANT EXECUTE ON FUNCTION private.has_store_role(UUID, TEXT[]) TO authenticated;

    -- Enable RLS
    ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.store_members ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.store_pricing_policies ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;

    CREATE POLICY stores_select ON public.stores FOR SELECT TO authenticated
      USING (private.is_store_owner(id) OR private.is_store_member(id));
    CREATE POLICY store_members_select ON public.store_members FOR SELECT TO authenticated
      USING (private.is_store_owner(store_id) OR user_id = auth.uid());
    CREATE POLICY store_members_update ON public.store_members FOR UPDATE TO authenticated
      USING (private.is_store_owner(store_id))
      WITH CHECK (private.is_store_owner(store_id));
    CREATE POLICY store_members_insert ON public.store_members FOR INSERT TO authenticated
      WITH CHECK (private.is_store_owner(store_id));
    CREATE POLICY store_members_delete ON public.store_members FOR DELETE TO authenticated
      USING (private.is_store_owner(store_id));

    CREATE POLICY inventory_select ON public.inventory_items FOR SELECT TO authenticated
      USING (private.is_store_member(store_id));
    CREATE POLICY inventory_insert ON public.inventory_items FOR INSERT TO authenticated
      WITH CHECK (private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier', 'staff']::TEXT[]));
    CREATE POLICY inventory_update ON public.inventory_items FOR UPDATE TO authenticated
      USING (private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier', 'staff']::TEXT[]))
      WITH CHECK (private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier', 'staff']::TEXT[]));
    CREATE POLICY inventory_delete ON public.inventory_items FOR DELETE TO authenticated
      USING (private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[]));

    CREATE POLICY policies_select ON public.store_pricing_policies FOR SELECT TO authenticated
      USING (private.is_store_member(store_id));
    CREATE POLICY sales_select ON public.sales FOR SELECT TO authenticated
      USING (private.is_store_member(store_id));
    CREATE POLICY sale_items_select ON public.sale_items FOR SELECT TO authenticated
      USING (private.is_store_member(store_id));
  `);

  return db;
}

async function asUser(db, userId, fn) {
  await db.exec('RESET ROLE;');
  if (!userId) {
    await db.exec("SET ROLE anon; SET request.jwt.claim.sub = '';");
  } else {
    await db.exec(
      `SET ROLE authenticated; SET request.jwt.claim.sub = '${userId}';`
    );
  }
  try {
    return await fn();
  } finally {
    await db.exec('RESET ROLE;');
  }
}

// ─── Test Suite ───────────────────────────────────────────────────────────────

test('ADVERSARIAL SECURITY ASSURANCE SUITE', async (t) => {
  let db;

  await t.test('Setup isolated database environment', async () => {
    db = await setupAdversarialDatabase();
    assert.ok(db, 'PGlite database initialized');
  });

  // ─── Vector 1: User A accessing User B's records ────────────────────────────
  await t.test('Vector 1: User A accessing User B records (cross-tenant multi-table read/write attack)', async () => {
    // 1. User B attempts to read Store A
    await asUser(db, USER_OWNER_B, async () => {
      const res = await db.query('SELECT * FROM public.stores WHERE id = $1', [STORE_A]);
      assert.equal(res.rows.length, 0, 'User B must not see Store A');
    });

    // 2. User B attempts to read Store A inventory
    await asUser(db, USER_OWNER_B, async () => {
      const res = await db.query('SELECT * FROM public.inventory_items WHERE store_id = $1', [STORE_A]);
      assert.equal(res.rows.length, 0, 'User B must not see Store A inventory');
    });

    // 3. User B attempts to read Store A price policies
    await asUser(db, USER_OWNER_B, async () => {
      const res = await db.query('SELECT * FROM public.store_pricing_policies WHERE store_id = $1', [STORE_A]);
      assert.equal(res.rows.length, 0, 'User B must not see Store A pricing policies');
    });

    // 4. Anonymous user attempts to read any store or inventory
    await asUser(db, null, async () => {
      let deniedStores = false;
      try {
        const storesRes = await db.query('SELECT * FROM public.stores;');
        if (storesRes.rows.length === 0) deniedStores = true;
      } catch (err) {
        deniedStores = /permission denied|row-level security/i.test(err.message);
      }
      assert.ok(deniedStores, 'Anon cannot read stores');

      let deniedInv = false;
      try {
        const invRes = await db.query('SELECT * FROM public.inventory_items;');
        if (invRes.rows.length === 0) deniedInv = true;
      } catch (err) {
        deniedInv = /permission denied|row-level security/i.test(err.message);
      }
      assert.ok(deniedInv, 'Anon cannot read inventory');
    });
  });

  // ─── Vector 2: Unauthorized branch access ───────────────────────────────────
  await t.test('Vector 2: Unauthorized branch access (branch boundary crossing attack)', async () => {
    // Cashier in Store A tries to insert an item into Store B
    await asUser(db, USER_CASHIER_A, async () => {
      let threw = false;
      try {
        await db.query(`
          INSERT INTO public.inventory_items (store_id, name, current_stock, selling_price, unit, base_unit)
          VALUES ('${STORE_B}', 'Cross-Store Contraband', 10, 50, 'pcs', 'pcs');
        `);
      } catch (err) {
        threw = true;
        assert.match(err.message, /row-level security|permission denied/i);
      }
      assert.ok(threw, 'Cashier A must be blocked from writing to Store B by RLS');
    });

    // Cashier in Store A tries to post a sale for Store B via post_sale_atomic
    await asUser(db, USER_CASHIER_A, async () => {
      let threw = false;
      try {
        await db.query(`
          SELECT public.post_sale_atomic(
            '${STORE_B}'::uuid,
            gen_random_uuid(),
            'SALE-HACK-01',
            'cash',
            '[]'::jsonb
          );
        `);
      } catch (err) {
        threw = true;
        assert.match(err.message, /Security Violation|not authorized/i);
      }
      assert.ok(threw, 'Cashier A cannot post sale for Store B');
    });
  });

  // ─── Vector 3: Unauthorized inventory modification ──────────────────────────
  await t.test('Vector 3: Unauthorized inventory modification (privilege escalation & deletion attack)', async () => {
    // 1. Cashier attempts to DELETE inventory in Store A (only managers/owners can delete)
    await asUser(db, USER_CASHIER_A, async () => {
      let denied = false;
      try {
        const res = await db.query('DELETE FROM public.inventory_items WHERE id = $1', [ITEM_A_1]);
        if (res.rowCount === 0) denied = true;
      } catch (err) {
        denied = /row-level security|permission denied/i.test(err.message);
      }
      assert.ok(denied, 'Cashier must be denied from deleting inventory items');
    });

    // Verify item was not deleted
    await asUser(db, USER_OWNER_A, async () => {
      const res = await db.query('SELECT id FROM public.inventory_items WHERE id = $1', [ITEM_A_1]);
      assert.equal(res.rows.length, 1, 'Item A 1 must remain intact after cashier delete attack');
    });

    // 2. Attempting to reassign an inventory item from Store A to Store B
    await asUser(db, USER_OWNER_A, async () => {
      let threw = false;
      try {
        await db.query('UPDATE public.inventory_items SET store_id = $1 WHERE id = $2', [STORE_B, ITEM_A_1]);
      } catch (err) {
        threw = true;
        assert.match(err.message, /store_id cannot be changed|permission denied|row-level security/i);
      }
      assert.ok(threw, 'Inventory store reassignment must be blocked by trigger');
    });
  });

  // ─── Vector 4: Unauthorized role promotion ──────────────────────────────────
  await t.test('Vector 4: Unauthorized role promotion (self-promotion and owner hijacking attack)', async () => {
    // 1. Cashier tries to promote self to owner in store_members
    await asUser(db, USER_CASHIER_A, async () => {
      let threw = false;
      try {
        await db.query(`
          UPDATE public.store_members
          SET role = 'owner'
          WHERE store_id = '${STORE_A}' AND user_id = '${USER_CASHIER_A}';
        `);
      } catch (err) {
        threw = true;
        assert.match(err.message, /row-level security|permission denied|cannot change/i);
      }
      // Either throws or affects 0 rows
      const checkRes = await db.query(
        'SELECT role FROM public.store_members WHERE store_id = $1 AND user_id = $2',
        [STORE_A, USER_CASHIER_A]
      );
      assert.equal(checkRes.rows[0].role, 'cashier', 'Cashier must remain cashier');
    });

    // 2. Manager tries to promote self to owner
    await asUser(db, USER_MANAGER_A, async () => {
      try {
        await db.query(`
          UPDATE public.store_members
          SET role = 'owner'
          WHERE store_id = '${STORE_A}' AND user_id = '${USER_MANAGER_A}';
        `);
      } catch {
        // expected denial
      }
      const checkRes = await db.query(
        'SELECT role FROM public.store_members WHERE store_id = $1 AND user_id = $2',
        [STORE_A, USER_MANAGER_A]
      );
      assert.equal(checkRes.rows[0].role, 'manager', 'Manager cannot self-promote to owner');
    });

    // 3. Cashier tries to add a rogue member
    await asUser(db, USER_CASHIER_A, async () => {
      let threw = false;
      try {
        await db.query(`
          INSERT INTO public.store_members (store_id, user_id, role)
          VALUES ('${STORE_A}', gen_random_uuid(), 'cashier');
        `);
      } catch (err) {
        threw = true;
        assert.match(err.message, /row-level security|permission denied/i);
      }
      assert.ok(threw, 'Cashier cannot insert new members');
    });
  });

  // ─── Vector 5: Unauthorized financial record modification ───────────────────
  await t.test('Vector 5: Unauthorized financial record modification (sales tampering & discount bypass attack)', async () => {
    // 1. Post a valid sale via post_sale_atomic
    const saleId = '88888888-8888-4888-8888-888888888888';
    const saleItemId = '88888888-8888-4888-8888-888888888889';

    await asUser(db, USER_CASHIER_A, async () => {
      await db.query(`
        SELECT public.post_sale_atomic(
          '${STORE_A}'::uuid,
          '${saleId}'::uuid,
          'SALE-SEC-001',
          'cash',
          jsonb_build_array(
            jsonb_build_object(
              'id', '${saleItemId}',
              'inventory_item_id', '${ITEM_A_1}',
              'product_name', 'Basmati Rice Premium',
              'quantity', 1.000,
              'unit_price', 80.00,
              'discount', 0.00,
              'total', 80.00,
              'unit', 'kg',
              'unit_factor', 1000.000000,
              'stock_unit', 'kg',
              'stock_unit_factor', 1000.000000,
              'sale_unit', 'kg',
              'sale_unit_factor', 1000.000000,
              'base_unit', 'g'
            )
          )
        );
      `);
    });

    // 2. Attack: Cashier attempts to alter completed sale total in sales table
    await asUser(db, USER_CASHIER_A, async () => {
      let denied = false;
      try {
        const res = await db.query('UPDATE public.sales SET total_amount = 10.00 WHERE id = $1', [saleId]);
        if (res.rowCount === 0) denied = true;
      } catch (err) {
        denied = /Historical sale header records are immutable|permission denied|row-level security/i.test(err.message);
      }
      assert.ok(denied, 'Direct modification of historical sale header must be rejected');
    });

    // Verify trigger blocks direct modification even without RLS restrictions
    let triggerBlocked = false;
    try {
      await db.query('UPDATE public.sales SET total_amount = 10.00 WHERE id = $1', [saleId]);
    } catch (err) {
      triggerBlocked = /Historical sales headers are immutable/i.test(err.message);
    }
    assert.ok(triggerBlocked, 'Trigger must block historical sales header modification');

    // 3. Attack: Cashier attempts to alter unit_price or total in sale_items table
    await asUser(db, USER_CASHIER_A, async () => {
      let denied = false;
      try {
        const res = await db.query('UPDATE public.sale_items SET total = 10.00 WHERE id = $1', [saleItemId]);
        if (res.rowCount === 0) denied = true;
      } catch (err) {
        denied = /Historical sale snapshots are immutable|permission denied|row-level security/i.test(err.message);
      }
      assert.ok(denied, 'Direct modification of historical sale line items must be rejected');
    });

    let lineTriggerBlocked = false;
    try {
      await db.query('UPDATE public.sale_items SET total = 10.00 WHERE id = $1', [saleItemId]);
    } catch (err) {
      lineTriggerBlocked = /Historical sale snapshots are immutable/i.test(err.message);
    }
    assert.ok(lineTriggerBlocked, 'Trigger must block historical sale_items line modification');

    // 4. Attack: Cashier attempts to apply a 50% discount when policy max is 10%
    await asUser(db, USER_CASHIER_A, async () => {
      let threw = false;
      try {
        await db.query(`
          SELECT public.post_sale_atomic(
            '${STORE_A}'::uuid,
            gen_random_uuid(),
            'SALE-UNAUTH-DISC',
            'cash',
            jsonb_build_array(
              jsonb_build_object(
                'id', gen_random_uuid(),
                'inventory_item_id', '${ITEM_A_1}',
                'product_name', 'Basmati Rice Premium',
                'quantity', 1.000,
                'unit_price', 80.00,
                'discount', 40.00,
                'total', 40.00,
                'unit', 'kg',
                'unit_factor', 1000.000000,
                'stock_unit', 'kg',
                'stock_unit_factor', 1000.000000,
                'sale_unit', 'kg',
                'sale_unit_factor', 1000.000000,
                'base_unit', 'g'
              )
            )
          );
        `);
      } catch (err) {
        threw = true;
        assert.match(err.message, /23514|Discount|margin violation/i);
      }
      assert.ok(threw, 'Cashier applying 50% discount must be rejected by pricing policy validation');
    });
  });

  // ─── Vector 6: Unauthorized storage access & secret exposure ────────────────
  await t.test('Vector 6: Unauthorized storage access & secret exposure (client leakage & storage attack)', async () => {
    // 1. Audit .env.local and ensure no service-role key is present
    const envPath = path.join(WORKSPACE, '.env.local');
    if (fs.existsSync(envPath)) {
      const envContent = fs.readFileSync(envPath, 'utf8');
      assert.equal(
        /SUPABASE_SERVICE_ROLE_KEY|service_role/i.test(envContent),
        false,
        '.env.local must never expose service_role key'
      );
    }

    // 2. Audit client codebase: src/lib/supabase.ts must only use anon key
    const supabaseTs = fs.readFileSync(path.join(WORKSPACE, 'src', 'lib', 'supabase.ts'), 'utf8');
    assert.equal(
      /NEXT_PUBLIC_SUPABASE_SERVICE_ROLE/i.test(supabaseTs),
      false,
      'supabase.ts must not contain service_role reference'
    );

    // 3. Audit database: store_security_settings table has no client privileges
    await asUser(db, USER_CASHIER_A, async () => {
      let threw = false;
      try {
        await db.query('SELECT * FROM private.store_security_settings;');
      } catch (err) {
        threw = true;
        assert.match(err.message, /permission denied/i);
      }
      assert.ok(threw, 'Client role authenticated must have zero access to private.store_security_settings');
    });

    // 4. Audit offline_authorization_tickets table: cashier cannot INSERT/UPDATE/DELETE directly
    await asUser(db, USER_CASHIER_A, async () => {
      let threw = false;
      try {
        await db.query(`
          INSERT INTO public.offline_authorization_tickets (store_id, device_id, ticket_nonce, valid_from, valid_until, scope, signature)
          VALUES ('${STORE_A}', 'rogue-dev', 'fake-nonce', now(), now() + interval '1 hour', 'offline_sale', 'fake-sig');
        `);
      } catch (err) {
        threw = true;
        assert.match(err.message, /permission denied/i);
      }
      assert.ok(threw, 'Direct INSERT into offline_authorization_tickets must be denied');
    });
  });
});
