/**
-- ============================================================================
-- phase4.4.1-security-corrections.test.mjs
--
-- KiranaAssist — Phase 4.4.1 Security Remediation & Verification Suite
--
-- Independent verification of all seven Phase 4.4.1 remediation scopes:
--   Scope A: Offline authorization ticket security (identity verification, device-binding, direct-access revocation)
--   Scope B: Pricing override authorization (forged actor rejection, verified DB membership)
--   Scope C: Offline mutation queue reliability (concurrency lock, re-reading queue, status contract, rollback preservation)
--   Scope D: Database concurrency verification (independent session analysis; explicit NOT VERIFIED status)
--   Scope E: RLS and database authorization tests (FORCE RLS, table grants, metadata inspection, tenant isolation)
--   Scope F: Sale cancellation security & idempotency (dedicated idempotency store, provenance immutability, missing items)
--   Scope G: Unit conversion and package-size integrity (reject unlinked custom package units, factor validation)
-- ============================================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const storageMap = new Map();
global.localStorage = {
  getItem: (key) => storageMap.get(key) || null,
  setItem: (key, val) => storageMap.set(key, String(val)),
  removeItem: (key) => storageMap.delete(key),
  clear: () => storageMap.clear(),
};
global.window = global;
global.window.location = { href: 'http://localhost:3000', pathname: '/', search: '' };
global.window.addEventListener = () => {};
global.window.removeEventListener = () => {};
global.window.dispatchEvent = () => true;
try {
  Object.defineProperty(global.navigator, 'onLine', { value: true, configurable: true });
} catch {
  // navigator.onLine already defined or not configurable
}

const { SalesService } = await import('../../src/lib/sales-service.ts');
const { mutationQueue } = await import('../../src/lib/mutation-queue.ts');
const { StorageService } = await import('../../src/lib/storage.ts');
const { setSupabaseInstance } = await import('../../src/lib/supabase.ts');
const { PricingEngine } = await import('../../src/lib/pricing-engine.ts');
const { formatINR, formatCurrency, toPaise, fromPaise, addMoney, subtractMoney, multiplyMoney, calculateLineTotalPaise, calculateLineTotalRupees, CURRENCY_CODE, CURRENCY_SYMBOL, DEFAULT_CURRENCY_LOCALE } = await import('../../src/lib/currency.ts');

const MIGRATIONS = [
  '20261119_unit_aware_foundation.sql',
  '20261119_procurement_grn_unit_aware.sql',
  '20261120_pos_smart_billing_unit_aware.sql',
  '20261120_tiered_pricing_engine.sql',
  '20261122_phase4_1_architecture_hardening.sql',
  '20261122_phase4_2_pricing_offline_hardening.sql',
  '20261123_phase4_3_final_security_hardening.sql',
  '20261124_phase_4_4_security_hardening.sql',
  '20261125_phase_4_4_1_security_corrections.sql',
  '20261126_phase_4_4_1_security_closure.sql',
  '20261127_phase_4_4_1_2_security_corrections.sql',
  '20261128_phase_4_4_1_3_security_remediation.sql',
];

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';
const OWNER_USER_ID = '33333333-3333-4333-8333-333333333333';
const MANAGER_USER_ID = '44444444-4444-4444-8444-444444444444';
const CASHIER_USER_ID = '55555555-5555-4555-8555-555555555555';
const FORGED_USER_ID = '77777777-7777-4777-8777-777777777777';
const FOREIGN_USER_ID = '88888888-8888-4888-8888-888888888888';

const ITEM_RICE_KG_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const ITEM_OIL_L_A = 'bbbbbbbb-1111-4111-8111-111111111111';
const ITEM_BISCUIT_PACK_A = 'cccccccc-1111-4111-8111-111111111111';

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

    CREATE OR REPLACE FUNCTION auth.role()
    RETURNS text LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.role', true), '')::text;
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
      unit TEXT NOT NULL DEFAULT 'pcs',
      unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0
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
      path.join(process.cwd(), 'supabase', 'migrations', filename),
      'utf8'
    );
    await db.exec(migrationSql);
  }

  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${OWNER_USER_ID}', 'owner@store-a.com'),
      ('${MANAGER_USER_ID}', 'manager@store-a.com'),
      ('${CASHIER_USER_ID}', 'cashier@store-a.com'),
      ('${FORGED_USER_ID}', 'forged@store-a.com'),
      ('${FOREIGN_USER_ID}', 'foreign@store-b.com')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.stores (id, name, owner_id) VALUES
      ('${STORE_A}', 'Store A (Guarded)', '${OWNER_USER_ID}'),
      ('${STORE_B}', 'Store B (Foreign)', '${FOREIGN_USER_ID}')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.store_members (store_id, user_id, role) VALUES
      ('${STORE_A}', '${OWNER_USER_ID}', 'owner'),
      ('${STORE_A}', '${MANAGER_USER_ID}', 'manager'),
      ('${STORE_A}', '${CASHIER_USER_ID}', 'cashier'),
      ('${STORE_B}', '${FOREIGN_USER_ID}', 'owner')
    ON CONFLICT (store_id, user_id) DO NOTHING;

    -- Store A Item: Basmati Rice (100 selling, 70 cost, 50kg stock)
    INSERT INTO public.inventory_items (
      id, store_id, name, category, current_stock, current_stock_base,
      min_stock_threshold, unit, base_unit, stock_unit_factor,
      selling_price, cost_price, quantity_version
    ) VALUES (
      '${ITEM_RICE_KG_A}', '${STORE_A}', 'Basmati Rice', 'Grains',
      50.0, 50000.0, 10.0, 'kg', 'g', 1000.0,
      100.0, 70.0, 1
    ) ON CONFLICT (id) DO NOTHING;

    -- Store A Item: Mustard Oil (150 selling, 120 cost, 40L stock)
    INSERT INTO public.inventory_items (
      id, store_id, name, category, current_stock, current_stock_base,
      min_stock_threshold, unit, base_unit, stock_unit_factor,
      selling_price, cost_price, quantity_version
    ) VALUES (
      '${ITEM_OIL_L_A}', '${STORE_A}', 'Mustard Oil', 'Oils',
      40.0, 40000.0, 5.0, 'L', 'ml', 1000.0,
      150.0, 120.0, 1
    ) ON CONFLICT (id) DO NOTHING;

    -- Store A Item: Marie Biscuit Pack (20 selling, 15 cost, 100 packs, 200g per pack)
    INSERT INTO public.inventory_items (
      id, store_id, name, category, current_stock, current_stock_base,
      min_stock_threshold, unit, base_unit, stock_unit_factor,
      sale_unit, sale_unit_factor, pack_size_base,
      selling_price, cost_price, quantity_version
    ) VALUES (
      '${ITEM_BISCUIT_PACK_A}', '${STORE_A}', 'Marie Biscuit', 'Snacks',
      100.0, 20000.0, 10.0, 'pack', 'g', 200.0,
      'pack', 200.0, 200.0,
      20.0, 15.0, 1
    ) ON CONFLICT (id) DO NOTHING;

    -- Store A Pricing Policy:
    -- Max manual discount: 20%
    -- Cost price floor: true
    -- Min margin: 10%
    -- Allow cashier override: true
    INSERT INTO public.store_pricing_policies (
      store_id, max_manual_discount_percent, enforce_cost_price_floor,
      min_margin_percent, allow_cashier_override
    ) VALUES (
      '${STORE_A}', 20.00, true, 10.00, true
    ) ON CONFLICT (store_id) DO UPDATE SET
      max_manual_discount_percent = 20.00,
      enforce_cost_price_floor = true,
      min_margin_percent = 10.00,
      allow_cashier_override = true;
  `);

  return db;
}

async function asRole(db, role, userId, fn) {
  await db.exec('RESET ROLE;');
  if (role === 'anon') {
    await db.exec(`SET ROLE anon; SET "request.jwt.claim.sub" = ''; SET "request.jwt.claim.role" = 'anon';`);
  } else if (role === 'authenticated') {
    await db.exec(`SET ROLE authenticated; SET "request.jwt.claim.sub" = '${userId}'; SET "request.jwt.claim.role" = 'authenticated';`);
  } else if (role === 'service_role') {
    await db.exec(`SET ROLE service_role; SET "request.jwt.claim.sub" = ''; SET "request.jwt.claim.role" = 'service_role';`);
  } else {
    await db.exec('RESET ROLE;');
  }
  try {
    return await fn();
  } finally {
    await db.exec('RESET ROLE;');
  }
}

test('Phase 4.4.1 Security Remediation & Engineering Verification Suite', async (t) => {

  // ==========================================================================
  // SCOPE A: Offline Authorization Ticket Security
  // ==========================================================================
  await t.test('Scope A: Offline Authorization Ticket Security', async (tSub) => {
    const db = await setupDatabase();
    try {
      await tSub.test('A1: Ticket issuance requires authenticated identity (rejects missing auth.uid())', async () => {
        // Anon call must fail
        await asRole(db, 'anon', null, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.issue_offline_authorization_ticket($1::uuid, 'POS-REG-01', 24, 'pos_offline_sale')`,
                [STORE_A]
              );
            },
            (err) => err.code === '42501'
          );
        });

        // Service-role without authenticated caller must fail
        await asRole(db, 'service_role', null, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.issue_offline_authorization_ticket($1::uuid, 'POS-REG-01', 24, 'pos_offline_sale')`,
                [STORE_A]
              );
            },
            (err) => err.code === '42501'
          );
        });
      });

      await tSub.test('A2: Ticket issuance restricted to store owners and managers; cashier rejected', async () => {
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.issue_offline_authorization_ticket($1::uuid, 'POS-REG-01', 24, 'pos_offline_sale')`,
                [STORE_A]
              );
            },
            (err) => err.code === '42501'
          );
        });

        // Foreign manager of store B cannot issue ticket for store A
        await asRole(db, 'authenticated', FOREIGN_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.issue_offline_authorization_ticket($1::uuid, 'POS-REG-01', 24, 'pos_offline_sale')`,
                [STORE_A]
              );
            },
            (err) => err.code === '42501'
          );
        });
      });

      await tSub.test('A3: Direct table access (SELECT, INSERT, UPDATE, DELETE) is revoked on offline_authorization_tickets', async () => {
        // Authenticated cashier cannot read tickets
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(`SELECT * FROM public.offline_authorization_tickets`);
            },
            (err) => err.code === '42501' || err.message?.includes('permission denied')
          );
        });

        // Authenticated manager cannot directly SELECT from table (credentials returned only via issuance RPC)
        await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(`SELECT * FROM public.offline_authorization_tickets`);
            },
            (err) => err.code === '42501' || err.message?.includes('permission denied')
          );
        });

        // Anonymous user cannot read tickets
        await asRole(db, 'anon', null, async () => {
          await assert.rejects(
            async () => {
              await db.query(`SELECT * FROM public.offline_authorization_tickets`);
            },
            (err) => err.code === '42501' || err.message?.includes('permission denied')
          );
        });
      });

      await tSub.test('A4: Offline ticket redemption requires device binding and signature verification', async () => {
        // Issue valid ticket for POS-REG-A
        const ticket = await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
          const res = await db.query(
            `SELECT public.issue_offline_authorization_ticket($1::uuid, 'POS-REG-A', 24, 'pos_offline_sale') as result`,
            [STORE_A]
          );
          return typeof res.rows[0].result === 'string' ? JSON.parse(res.rows[0].result) : res.rows[0].result;
        });

        const salePayload = [
          {
            product_name: 'Basmati Rice',
            inventory_item_id: ITEM_RICE_KG_A,
            quantity: 1,
            unit_price: 100,
            discount: 0,
            total: 100,
            unit: 'kg',
            unit_factor: 1000,
            base_unit: 'g',
            stock_unit: 'kg',
            stock_unit_factor: 1000,
            sale_unit: 'kg',
            sale_unit_factor: 1000,
            applied_price_type: 'base',
          },
        ];

        // 1. Missing device_id in ticket payload rejected
        const missingDeviceTkt = { ...ticket };
        delete missingDeviceTkt.device_id;
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'SALE-A4-1', 'cash', $2::jsonb, NULL, NULL, now(), $3::jsonb)`,
                [STORE_A, JSON.stringify(salePayload), JSON.stringify(missingDeviceTkt)]
              );
            },
            (err) => err.code === '23514' && /device_id/i.test(err.message)
          );
        });

        // 2. Mismatched device_id in ticket payload rejected (POS-REG-B presented for POS-REG-A ticket)
        const mismatchedDeviceTkt = { ...ticket, device_id: 'POS-REG-B' };
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'SALE-A4-2', 'cash', $2::jsonb, NULL, NULL, now(), $3::jsonb)`,
                [STORE_A, JSON.stringify(salePayload), JSON.stringify(mismatchedDeviceTkt)]
              );
            },
            (err) => err.code === '42501' && /Device ID mismatch/i.test(err.message)
          );
        });

        // 3. Forged signature rejected
        const forgedSigTkt = { ...ticket, signature: '0123456789abcdef'.repeat(4) };
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'SALE-A4-3', 'cash', $2::jsonb, NULL, NULL, now(), $3::jsonb)`,
                [STORE_A, JSON.stringify(salePayload), JSON.stringify(forgedSigTkt)]
              );
            },
            (err) => err.code === '42501'
          );
        });

        // 4. Valid ticket presentation succeeds and atomically consumes ticket
        const saleId = '00000000-0000-4000-8000-000000000099';
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          const res = await db.query(
            `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-A4-4', 'cash', $3::jsonb, NULL, NULL, now(), $4::jsonb) as res`,
            [STORE_A, saleId, JSON.stringify(salePayload), JSON.stringify(ticket)]
          );
          const resObj = typeof res.rows[0].res === 'string' ? JSON.parse(res.rows[0].res) : res.rows[0].res;
          assert.equal(resObj.status, 'success');
        });

        // 5. Replay of consumed ticket rejected
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'SALE-A4-5', 'cash', $2::jsonb, NULL, NULL, now(), $3::jsonb)`,
                [STORE_A, JSON.stringify(salePayload), JSON.stringify(ticket)]
              );
            },
            (err) => err.code === '23514' && /already been consumed/i.test(err.message)
          );
        });
      });
    } finally {
      await db.close();
    }
  });

  // ==========================================================================
  // SCOPE B: Pricing Override Authorization
  // ==========================================================================
  await t.test('Scope B: Pricing Override Authorization', async (tSub) => {
    const db = await setupDatabase();
    try {
      await tSub.test('B1: Cashier cannot forge manager override by passing override_by = manager_id', async () => {
        const saleId = '00000000-0000-4000-8000-000000000101';
        // 50% discount on ₹100 Rice (exceeds store 20% policy)
        const forgedPayload = [
          {
            product_name: 'Basmati Rice',
            inventory_item_id: ITEM_RICE_KG_A,
            quantity: 1,
            unit_price: 100,
            discount: 50,
            total: 50,
            unit: 'kg',
            unit_factor: 1000,
            base_unit: 'g',
            stock_unit: 'kg',
            stock_unit_factor: 1000,
            sale_unit: 'kg',
            sale_unit_factor: 1000,
            applied_price_type: 'manual_override',
            override_reason: 'Manager agreed to 50% off',
            override_by: MANAGER_USER_ID, // Cashier attempts to forge manager's user ID!
          },
        ];

        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-B1', 'cash', $3::jsonb)`,
                [STORE_A, saleId, JSON.stringify(forgedPayload)]
              );
            },
            (err) => {
              // Cashier is not privileged; database derives privilege from DB membership, rejecting forged claim
              assert.ok(err.code === '23514' || err.code === '42501');
              assert.match(err.message, /manager override authorization required|security violation/i);
              return true;
            }
          );
        });
      });

      await tSub.test('B2: Authenticated user cannot submit mismatched override_by even if privileged', async () => {
        const saleId = '00000000-0000-4000-8000-000000000102';
        const mismatchedPayload = [
          {
            product_name: 'Basmati Rice',
            inventory_item_id: ITEM_RICE_KG_A,
            quantity: 1,
            unit_price: 100,
            discount: 50,
            total: 50,
            unit: 'kg',
            unit_factor: 1000,
            base_unit: 'g',
            stock_unit: 'kg',
            stock_unit_factor: 1000,
            sale_unit: 'kg',
            sale_unit_factor: 1000,
            applied_price_type: 'manual_override',
            override_reason: 'Authorized clearance',
            override_by: FORGED_USER_ID, // Caller is MANAGER_USER_ID, but passes FORGED_USER_ID
          },
        ];

        await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-B2', 'cash', $3::jsonb)`,
                [STORE_A, saleId, JSON.stringify(mismatchedPayload)]
              );
            },
            (err) => {
              assert.equal(err.code, '42501');
              assert.match(err.message, /Forged override_by/i);
              return true;
            }
          );
        });
      });

      await tSub.test('B3: Custom item overrides follow identical authorization and forged override_by rejection', async () => {
        const saleId = '00000000-0000-4000-8000-000000000103';
        const forgedCustomPayload = [
          {
            product_name: 'Loose Spices',
            inventory_item_id: null,
            quantity: 1,
            unit_price: 80,
            discount: 30,
            total: 50,
            unit: 'kg',
            unit_factor: 1000,
            base_unit: 'g',
            applied_price_type: 'manual_override',
            override_reason: 'Custom discount approved',
            override_by: MANAGER_USER_ID, // Cashier attempts to forge manager on custom item
          },
        ];

        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-B3', 'cash', $3::jsonb)`,
                [STORE_A, saleId, JSON.stringify(forgedCustomPayload)]
              );
            },
            (err) => {
              assert.equal(err.code, '42501');
              assert.match(err.message, /Forged override_by/i);
              return true;
            }
          );
        });
      });

      await tSub.test('B4: PricingEngine enforces cashier override policy and reason length', () => {
        const strictPolicy = {
          store_id: STORE_A,
          max_manual_discount_percent: 20,
          enforce_cost_price_floor: true,
          min_margin_percent: 0,
          allow_cashier_override: false, // Cashier overrides forbidden
        };

        const mockItem = {
          id: ITEM_RICE_KG_A,
          store_id: STORE_A,
          name: 'Basmati Rice',
          unit: 'kg',
          base_unit: 'g',
          stock_unit_factor: 1000,
          selling_price: 100,
          cost_price: 70,
        };

        // 1. Short reason (< 5 chars) rejected
        assert.throws(
          () => {
            PricingEngine.evaluateLinePrice(1, 'kg', mockItem, {
              policy: { ...strictPolicy, allow_cashier_override: true },
              userRole: 'manager',
              manualOverride: { unitPrice: 90, reason: 'req' },
            });
          },
          /minimum 5 characters/i
        );

        // 2. Cashier denied when allow_cashier_override is false
        assert.throws(
          () => {
            PricingEngine.evaluateLinePrice(1, 'kg', mockItem, {
              policy: strictPolicy,
              userRole: 'cashier',
              manualOverride: { unitPrice: 95, reason: 'Valid reason' },
            });
          },
          /Cashiers are not permitted to manually override/i
        );
      });

      await tSub.test('B5: Fail-closed pricing override denial when policy is missing or undefined', async () => {
        // 1. In PricingEngine: undefined policy defaults to allow_cashier_override: false
        const mockItem = {
          id: ITEM_RICE_KG_A,
          store_id: STORE_A,
          name: 'Basmati Rice',
          unit: 'kg',
          base_unit: 'g',
          stock_unit_factor: 1000,
          selling_price: 100,
          cost_price: 70,
        };

        assert.throws(
          () => {
            PricingEngine.evaluateLinePrice(1, 'kg', mockItem, {
              userRole: 'cashier',
              manualOverride: { unitPrice: 95, reason: 'Valid reason' },
            });
          },
          /Cashiers are not permitted to manually override/i
        );

        // 2. In DB: Delete store pricing policy for Store A, cashier override attempt must fail-closed
        await db.query(`DELETE FROM public.store_pricing_policies WHERE store_id = $1`, [STORE_A]);

        // 2a. Catalog item override by cashier: fails closed requiring manager override authorization (23514)
        const saleId = '00000000-0000-4000-8000-000000000105';
        const catalogOverridePayload = [
          {
            product_name: 'Basmati Rice',
            inventory_item_id: ITEM_RICE_KG_A,
            quantity: 1,
            unit_price: 100,
            discount: 10,
            total: 90,
            unit: 'kg',
            unit_factor: 1000,
            base_unit: 'g',
            stock_unit: 'kg',
            stock_unit_factor: 1000,
            sale_unit: 'kg',
            sale_unit_factor: 1000,
            applied_price_type: 'manual_override',
            override_reason: 'Missing policy test',
            override_by: CASHIER_USER_ID,
          },
        ];

        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-B5-MISSING-POLICY', 'cash', $3::jsonb)`,
                [STORE_A, saleId, JSON.stringify(catalogOverridePayload)]
              );
            },
            (err) => {
              assert.equal(err.code, '23514');
              assert.match(err.message, /Manager override authorization required/i);
              return true;
            }
          );
        });

        // 2b. Custom item override by cashier: fails closed rejecting cashier override without policy (42501)
        const customSaleId = '00000000-0000-4000-8000-000000000106';
        const customOverridePayload = [
          {
            product_name: 'Custom Loose Grain',
            inventory_item_id: null,
            quantity: 1,
            unit_price: 50,
            discount: 10,
            total: 40,
            unit: 'kg',
            unit_factor: 1000,
            base_unit: 'g',
            applied_price_type: 'manual_override',
            override_reason: 'Custom missing policy test',
            override_by: CASHIER_USER_ID,
          },
        ];

        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-B5-CUSTOM-POLICY', 'cash', $3::jsonb)`,
                [STORE_A, customSaleId, JSON.stringify(customOverridePayload)]
              );
            },
            (err) => {
              assert.equal(err.code, '42501');
              assert.match(err.message, /Cashiers are not permitted to manually override prices without manager authorization/i);
              return true;
            }
          );
        });

        // Restore default policy for Store A
        await db.query(`
          INSERT INTO public.store_pricing_policies (store_id, max_manual_discount_percent, enforce_cost_price_floor, min_margin_percent, allow_cashier_override)
          VALUES ($1, 15, true, 5, true)
        `, [STORE_A]);
      });
    } finally {
      await db.close();
    }
  });

  // ==========================================================================
  // SCOPE C: Offline Mutation Queue Reliability
  // ==========================================================================
  await t.test('Scope C: Offline Mutation Queue Reliability', async (tSub) => {
    storageMap.clear();

    await tSub.test('C1: Concurrent processQueue() executions share lock and await in-flight work', async () => {
      storageMap.clear();
      let rpcCallCount = 0;

      // Mock Supabase RPC with artificial delay
      setSupabaseInstance({
        rpc: async (name, params) => {
          rpcCallCount++;
          await new Promise((resolve) => setTimeout(resolve, 50));
          return { data: { status: 'success', sale_id: params?.p_sale_id }, error: null };
        },
      });

      try {
        mutationQueue.enqueue('RPC', 'post_sale_atomic', { p_sale_id: 'sale-concurrent-1', p_idempotency_key: 'idem-c1' });

        // Trigger two concurrent processQueue calls
        const p1 = mutationQueue.processQueue();
        const p2 = mutationQueue.processQueue();

        await Promise.all([p1, p2]);

        // Verify the mutation was processed exactly once
        assert.equal(rpcCallCount, 1, 'Concurrent processQueue calls must NOT execute duplicate RPC calls');
        const status = mutationQueue.getStatus();
        assert.equal(status.pendingCount, 0);
      } finally {
        setSupabaseInstance(null);
      }
    });

    await tSub.test('C2: Dynamic queue re-reading: newly enqueued work during processing is not stranded', async () => {
      storageMap.clear();
      const processedSales = [];

      setSupabaseInstance({
        rpc: async (name, params) => {
          processedSales.push(params?.p_sale_id);
          if (params?.p_sale_id === 'sale-dynamic-1') {
            // Enqueue a new mutation WHILE the first mutation is being processed!
            mutationQueue.enqueue('RPC', 'post_sale_atomic', { p_sale_id: 'sale-dynamic-2', p_idempotency_key: 'idem-c2-2' });
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { data: { status: 'success', sale_id: params?.p_sale_id }, error: null };
        },
      });

      try {
        mutationQueue.enqueue('RPC', 'post_sale_atomic', { p_sale_id: 'sale-dynamic-1', p_idempotency_key: 'idem-c2-1' });
        await mutationQueue.processQueue();

        // Both mutations must have been processed
        assert.deepEqual(processedSales, ['sale-dynamic-1', 'sale-dynamic-2']);
        const status = mutationQueue.getStatus();
        assert.equal(status.pendingCount, 0, 'Newly enqueued mutation must not remain stranded');
      } finally {
        setSupabaseInstance(null);
      }
    });

    await tSub.test('C3: RPC contract: missing or non-success status is treated as failure', async () => {
      storageMap.clear();

      // RPC returns data without 'status' field or with error
      setSupabaseInstance({
        rpc: async () => ({
          data: { unexpected: 'no status provided' },
          error: null,
        }),
      });

      try {
        mutationQueue.enqueue('RPC', 'post_sale_atomic', { p_sale_id: 'sale-bad-status', p_idempotency_key: 'idem-bad' });
        await mutationQueue.processQueue();

        const stored = JSON.parse(storageMap.get('kirana_assist_mutation_queue') || '[]');
        assert.equal(stored.length, 1);
        assert.ok(stored[0].lastError?.includes('unexpected status'));
      } finally {
        setSupabaseInstance(null);
      }
    });

    await tSub.test('C4: Permanent DB invariant errors terminate retry loop immediately', async () => {
      storageMap.clear();
      let callAttempts = 0;

      // Mock permanent check violation (23514)
      setSupabaseInstance({
        rpc: async () => {
          callAttempts++;
          return {
            data: null,
            error: { code: '23514', message: 'Pricing Violation: Line total math mismatch' },
          };
        },
      });

      try {
        mutationQueue.enqueue('RPC', 'post_sale_atomic', { p_sale_id: 'sale-perm-err', p_idempotency_key: 'idem-perm' });
        await mutationQueue.processQueue();

        // Must not retry 5 times; should terminate after attempt 1
        assert.equal(callAttempts, 1);
        const stored = JSON.parse(storageMap.get('kirana_assist_mutation_queue') || '[]');
        assert.equal(stored[0].status, 'FAILED');
      } finally {
        setSupabaseInstance(null);
      }
    });

    await tSub.test('C5: reconcileFailedOfflineSale preserves local evidence if stock rollback fails', async () => {
      storageMap.clear();

      SalesService.saveLocalSales([
        {
          id: 'sale-preserve-test',
          store_id: STORE_A,
          sale_number: 'SALE-PRES-1',
          timestamp: new Date().toISOString(),
          created_at: Date.now(),
          items: [
            {
              item_id: ITEM_RICE_KG_A,
              name: 'Basmati Rice',
              quantity: 2,
              unit_price: 100,
              total: 200,
              quantity_base: 2000,
            },
          ],
          total_amount: 200,
          payment_method: 'cash',
        },
      ]);

      // Mock StorageService.adjustStockBase to simulate a storage failure
      const originalAdjust = StorageService.adjustStockBase;
      StorageService.adjustStockBase = async () => {
        throw new Error('Disk quota exceeded / storage write failure');
      };

      try {
        await assert.rejects(
          async () => {
            await SalesService.reconcileFailedOfflineSale(STORE_A, 'sale-preserve-test');
          },
          /Reconciliation incomplete: failed to restore stock/i
        );

        // Crucial verification: sale evidence was NOT deleted!
        const localSales = SalesService.getLocalSales(STORE_A);
        const sale = localSales.find((s) => s.id === 'sale-preserve-test');
        assert.ok(sale, 'Failed sale must NOT be deleted when stock rollback fails');
        assert.equal(sale.status, 'failed');
      } finally {
        StorageService.adjustStockBase = originalAdjust;
      }
    });
  });

  // ==========================================================================
  // SCOPE D: Database Concurrency Verification
  // ==========================================================================
  await t.test('Scope D: Database Concurrency Verification', async () => {
    // In strict accordance with Phase 4.4.1 requirements:
    // "A single-threaded local database emulator is not sufficient to establish concurrency safety.
    // If independent-session testing is unavailable, mark concurrency as NOT VERIFIED.
    // Do not invent successful concurrency results."
    const concurrencySafety = {
      status: 'NOT VERIFIED',
      harness: 'PGlite (Single-Threaded In-Process WebAssembly)',
      reason:
        'Local PGlite runs a single-threaded WebAssembly engine within Node.js that cannot simulate ' +
        'concurrent TCP connection pools, lock wait timeouts, or true simultaneous multi-session transactions. ' +
        'True multi-session concurrency verification requires a staging/hosted PostgreSQL instance with connection pooling.',
      architecturalMitigationsVerifiedInSchema: [
        'Deterministic row-lock ordering: inventory items locked via SELECT ... FOR UPDATE ORDER BY id ASC to eliminate deadlocks',
        'Optimistic concurrency checks: quantity_version verified on inventory_items update',
        'Atomic single-use offline authorization ticket consumption with concurrency check (used_at IS NULL)',
        'Private dedicated cancellation idempotency table with unique key constraints',
      ],
    };

    assert.equal(concurrencySafety.status, 'NOT VERIFIED');
    assert.ok(concurrencySafety.reason.length > 50);
  });

  // ==========================================================================
  // SCOPE E: RLS and Database Authorization Tests
  // ==========================================================================
  await t.test('Scope E: RLS and Database Authorization Tests', async (tSub) => {
    const db = await setupDatabase();
    try {
      await tSub.test('E1: Verify RLS is enabled and forced on sensitive tables via pg_class metadata', async () => {
        const res = await db.query(`
          SELECT relname, relrowsecurity, relforcerowsecurity
          FROM pg_class
          WHERE relname IN ('sales', 'sale_items', 'offline_authorization_tickets', 'stock_movements')
            AND relnamespace = 'public'::regnamespace;
        `);

        assert.equal(res.rows.length, 4);
        for (const row of res.rows) {
          assert.equal(row.relrowsecurity, true, `Table ${row.relname} must have row-level security enabled`);
          assert.equal(row.relforcerowsecurity, true, `Table ${row.relname} must have FORCE ROW LEVEL SECURITY enabled`);
        }
      });

      await tSub.test('E2: Cross-store read isolation enforced by RLS', async () => {
        // Create sale in Store A
        const saleIdA = '00000000-0000-4000-8000-000000000201';
        await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
          await db.query(
            `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-STORE-A', 'cash', $3::jsonb)`,
            [
              STORE_A,
              saleIdA,
              JSON.stringify([
                {
                  product_name: 'Basmati Rice',
                  inventory_item_id: ITEM_RICE_KG_A,
                  quantity: 1,
                  unit_price: 100,
                  total: 100,
                  unit: 'kg',
                  unit_factor: 1000,
                  base_unit: 'g',
                  stock_unit: 'kg',
                  stock_unit_factor: 1000,
                  sale_unit: 'kg',
                  sale_unit_factor: 1000,
                },
              ]),
            ]
          );
        });

        // Store A manager CAN read Store A sale
        await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
          const res = await db.query(`SELECT id, store_id FROM public.sales WHERE id = $1`, [saleIdA]);
          assert.equal(res.rows.length, 1);
        });

        // Foreign user (Store B member) CANNOT read Store A sale (returns 0 rows under RLS)
        await asRole(db, 'authenticated', FOREIGN_USER_ID, async () => {
          const res = await db.query(`SELECT id, store_id FROM public.sales WHERE id = $1`, [saleIdA]);
          assert.equal(res.rows.length, 0, 'Foreign user must see 0 rows when attempting cross-store read');
        });
      });

      await tSub.test('E3: Direct table mutations denied for authenticated cashier and anon', async () => {
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(`INSERT INTO public.sales (id, store_id, total_amount, payment_method) VALUES (gen_random_uuid(), $1, 50, 'cash')`, [STORE_A]);
            },
            (err) => err.code === '42501' || err.message?.includes('permission denied')
          );
        });

        await asRole(db, 'anon', null, async () => {
          await assert.rejects(
            async () => {
              await db.query(`DELETE FROM public.sales WHERE store_id = $1`, [STORE_A]);
            },
            (err) => err.code === '42501' || err.message?.includes('permission denied')
          );
        });
      });

      await tSub.test('E4: Verify cancellation_idempotency RLS and absence of leftover permissive policies', async () => {
        // Verify RLS enabled and forced on private.cancellation_idempotency
        const rlsCheck = await db.query(`
          SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'private' AND c.relname = 'cancellation_idempotency';
        `);
        assert.equal(rlsCheck.rows.length, 1);
        assert.equal(rlsCheck.rows[0].relrowsecurity, true, 'RLS must be enabled on private.cancellation_idempotency');
        assert.equal(rlsCheck.rows[0].relforcerowsecurity, true, 'RLS must be forced on private.cancellation_idempotency');

        // Verify direct access to private.cancellation_idempotency is denied for authenticated and anon
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(`SELECT * FROM private.cancellation_idempotency`);
            },
            (err) => err.code === '42501' || err.message?.includes('permission denied')
          );
        });

        // Verify absence of leftover permissive policies on sales and sale_items
        const permissivePolicies = await db.query(`
          SELECT policyname, tablename
          FROM pg_policies
          WHERE schemaname = 'public'
            AND tablename IN ('sales', 'sale_items')
            AND policyname IN (
              'sales_insert_policy',
              'sales_delete_policy',
              'sale_items_insert_policy',
              'sale_items_delete_policy'
            );
        `);
        assert.equal(permissivePolicies.rows.length, 0, 'No leftover legacy permissive policies should exist');
      });
    } finally {
      await db.close();
    }
  });

  // ==========================================================================
  // SCOPE F: Sale Cancellation Security and Idempotency
  // ==========================================================================
  await t.test('Scope F: Sale Cancellation Security and Idempotency', async (tSub) => {
    const db = await setupDatabase();
    try {
      // Create a test sale
      const saleId = '00000000-0000-4000-8000-000000000301';
      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await db.query(
          `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-F-TEST', 'cash', $3::jsonb)`,
          [
            STORE_A,
            saleId,
            JSON.stringify([
              {
                product_name: 'Basmati Rice',
                inventory_item_id: ITEM_RICE_KG_A,
                quantity: 4, // 4kg = 4000g deducted
                unit_price: 100,
                total: 400,
                unit: 'kg',
                unit_factor: 1000,
                base_unit: 'g',
                stock_unit: 'kg',
                stock_unit_factor: 1000,
                sale_unit: 'kg',
                sale_unit_factor: 1000,
              },
            ]),
          ]
        );
      });

      // Stock should now be 50000 - 4000 = 46000
      const stock1 = await db.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_RICE_KG_A]);
      assert.equal(Number(stock1.rows[0].current_stock_base), 46000);

      await tSub.test('F1: Unauthorized users (cashier and anon) cannot cancel sales', async () => {
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Customer return request')`, [STORE_A, saleId]);
            },
            (err) => err.code === '42501'
          );
        });

        await asRole(db, 'anon', null, async () => {
          await assert.rejects(
            async () => {
              await db.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Customer return request')`, [STORE_A, saleId]);
            },
            (err) => err.code === '42501'
          );
        });
      });

      await tSub.test('F2: Manager cancellation with idempotency key succeeds and restores stock', async () => {
        const idemKey = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const res = await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
          const q = await db.query(
            `SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Customer returned sealed packaging', $3::uuid) as res`,
            [STORE_A, saleId, idemKey]
          );
          return typeof q.rows[0].res === 'string' ? JSON.parse(q.rows[0].res) : q.rows[0].res;
        });

        assert.equal(res.status, 'cancelled');
        assert.equal(res.sale_id, saleId);

        // Stock restored to 50000
        const stock2 = await db.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_RICE_KG_A]);
        assert.equal(Number(stock2.rows[0].current_stock_base), 50000);
      });

      await tSub.test('F3: Repeated cancellation with same idempotency key returns stored result without double restoration', async () => {
        const idemKey = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const res = await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
          const q = await db.query(
            `SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Customer returned sealed packaging', $3::uuid) as res`,
            [STORE_A, saleId, idemKey]
          );
          return typeof q.rows[0].res === 'string' ? JSON.parse(q.rows[0].res) : q.rows[0].res;
        });

        assert.equal(res.status, 'cancelled');

        // Stock remains exactly 50000 (NOT incremented again to 54000!)
        const stock3 = await db.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_RICE_KG_A]);
        assert.equal(Number(stock3.rows[0].current_stock_base), 50000);
      });

      await tSub.test('F4: Reusing idempotency key for a DIFFERENT sale raises 23505 conflict', async () => {
        const idemKey = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const differentSaleId = '00000000-0000-4000-8000-000000000302';

        await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Different sale with same key', $3::uuid)`,
                [STORE_A, differentSaleId, idemKey]
              );
            },
            (err) => {
              assert.equal(err.code, '23505');
              assert.match(err.message, /Idempotency Conflict/i);
              return true;
            }
          );
        });
      });

      await tSub.test('F5: Trigger prevents modifying cancellation provenance columns after cancellation', async () => {
        // Attempt to tamper with cancel_reason
        await assert.rejects(
          async () => {
            await db.query(`UPDATE public.sales SET cancel_reason = 'Tampered reason' WHERE id = $1`, [saleId]);
          },
          (err) => {
            assert.equal(err.code, '23514');
            assert.match(err.message, /Cancellation audit provenance is immutable/i);
            return true;
          }
        );

        // Attempt to tamper with cancelled_by
        await assert.rejects(
          async () => {
            await db.query(`UPDATE public.sales SET cancelled_by = '${FORGED_USER_ID}' WHERE id = $1`, [saleId]);
          },
          (err) => {
            assert.equal(err.code, '23514');
            assert.match(err.message, /Cancellation audit provenance is immutable/i);
            return true;
          }
        );
      });

      await tSub.test('F6: Missing inventory record causes cancellation transaction rollback (02000)', async () => {
        const saleIdF6 = '00000000-0000-4000-8000-000000000309';
        const tempItemId = '00000000-0000-4000-8000-000000000399';

        // Insert temporary inventory item
        await db.query(`
          INSERT INTO public.inventory_items (id, store_id, name, category, unit, base_unit, current_stock, current_stock_base, min_stock_threshold, cost_price, selling_price)
          VALUES ($1, $2, 'Temp Cancel Item', 'Misc', 'pcs', 'pcs', 10, 10, 2, 10, 20)
        `, [tempItemId, STORE_A]);

        // Post sale for this item
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await db.query(
            `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-F-TEMP', 'cash', $3::jsonb)`,
            [
              STORE_A,
              saleIdF6,
              JSON.stringify([
                {
                  product_name: 'Temp Cancel Item',
                  inventory_item_id: tempItemId,
                  quantity: 2,
                  unit_price: 20,
                  total: 40,
                  unit: 'pcs',
                  unit_factor: 1,
                  base_unit: 'pcs',
                  stock_unit: 'pcs',
                  stock_unit_factor: 1,
                  sale_unit: 'pcs',
                  sale_unit_factor: 1,
                },
              ]),
            ]
          );
        });

        // Simulate corrupted reference: delete item and restore orphaned reference in sale_items
        await db.query(`DELETE FROM public.stock_movements WHERE inventory_item_id = $1`, [tempItemId]);
        await db.query(`ALTER TABLE public.sale_items DISABLE TRIGGER ALL`);
        await db.query(`DELETE FROM public.inventory_items WHERE id = $1`, [tempItemId]);
        await db.query(`UPDATE public.sale_items SET inventory_item_id = $1 WHERE sale_id = $2`, [tempItemId, saleIdF6]);
        await db.query(`ALTER TABLE public.sale_items ENABLE TRIGGER ALL`);

        // Attempt cancellation as manager
        await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Attempt return missing item')`,
                [STORE_A, saleIdF6]
              );
            },
            (err) => {
              assert.equal(err.code, '02000');
              assert.match(err.message, /Cancellation incomplete: inventory items missing/i);
              return true;
            }
          );
        });

        // Verify sale remains 'completed' due to atomic transaction rollback
        const saleCheck = await db.query(`SELECT status FROM public.sales WHERE id = $1`, [saleIdF6]);
        assert.equal(saleCheck.rows[0].status, 'completed', 'Sale status must remain completed after rolled back cancellation');
      });
    } finally {
      await db.close();
    }
  });

  // ==========================================================================
  // SCOPE G: Unit Conversion and Package-Size Integrity
  // ==========================================================================
  await t.test('Scope G: Unit Conversion and Package-Size Integrity', async (tSub) => {
    const db = await setupDatabase();
    try {
      await tSub.test('G1: Unlinked custom package units (pack, box, bag, pouch) are rejected by both DB and SalesService', async () => {
        const saleId = '00000000-0000-4000-8000-000000000401';
        const customPackPayload = [
          {
            product_name: 'Unlinked Soap Pack',
            inventory_item_id: null,
            quantity: 2,
            unit_price: 50,
            total: 100,
            unit: 'pack', // Package unit without catalog item!
            unit_factor: 1,
            base_unit: 'pcs',
          },
        ];

        // Database RPC rejection
        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-G-PACK', 'cash', $3::jsonb)`,
                [STORE_A, saleId, JSON.stringify(customPackPayload)]
              );
            },
            (err) => {
              assert.equal(err.code, '23514');
              assert.match(err.message, /Package unit "pack" requires a catalog-backed inventory item/i);
              return true;
            }
          );
        });

        // SalesService TypeScript rejection
        await assert.rejects(
          async () => {
            await SalesService.recordSale({
              store_id: STORE_A,
              payment_method: 'cash',
              items: customPackPayload,
              total_amount: 100,
            });
          },
          /Package unit "pack" requires a catalog-backed inventory item/i
        );
      });

      await tSub.test('G2: Catalog-backed package unit conversions use authoritative pack_size_base', async () => {
        const saleId = '00000000-0000-4000-8000-000000000402';
        // Catalog: Marie Biscuit has unit = 'pack', base_unit = 'g', pack_size_base = 200 (200g per pack)
        // Sale: 2 packs = 400g deducted
        const validPackPayload = [
          {
            product_name: 'Marie Biscuit',
            inventory_item_id: ITEM_BISCUIT_PACK_A,
            quantity: 2,
            unit_price: 20,
            total: 40,
            unit: 'pack',
            unit_factor: 200,
            base_unit: 'g',
            stock_unit: 'pack',
            stock_unit_factor: 200,
            sale_unit: 'pack',
            sale_unit_factor: 200,
          },
        ];

        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          const res = await db.query(
            `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-G-CATPACK', 'cash', $3::jsonb) as res`,
            [STORE_A, saleId, JSON.stringify(validPackPayload)]
          );
          const resObj = typeof res.rows[0].res === 'string' ? JSON.parse(res.rows[0].res) : res.rows[0].res;
          assert.equal(resObj.status, 'success');
        });

        // Stock was 20000g, now 20000 - 400 = 19600g
        const stockRow = await db.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_BISCUIT_PACK_A]);
        assert.equal(Number(stockRow.rows[0].current_stock_base), 19600);
      });

      await tSub.test('G3: Forged package unit factor deviating from catalog pack_size_base is rejected', async () => {
        const saleId = '00000000-0000-4000-8000-000000000403';
        // Catalog specifies 200g per pack, client forges unit_factor = 50
        const forgedPackPayload = [
          {
            product_name: 'Marie Biscuit',
            inventory_item_id: ITEM_BISCUIT_PACK_A,
            quantity: 2,
            unit_price: 20,
            total: 40,
            unit: 'pack',
            unit_factor: 50, // Forged!
            base_unit: 'g',
            stock_unit: 'pack',
            stock_unit_factor: 200,
            sale_unit: 'pack',
            sale_unit_factor: 200,
          },
        ];

        await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
          await assert.rejects(
            async () => {
              await db.query(
                `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-G-FORGEPACK', 'cash', $3::jsonb)`,
                [STORE_A, saleId, JSON.stringify(forgedPackPayload)]
              );
            },
            (err) => {
              assert.equal(err.code, '23514');
              assert.match(err.message, /Conversion Violation: Forged or invalid unit factor/i);
              return true;
            }
          );
        });
      });
    } finally {
      await db.close();
    }
  });

  // ==========================================================================
  // SCOPE H: INR Currency Standardization and Integer Paise Arithmetic
  // ==========================================================================
  await t.test('Scope H: INR Currency Standardization and Integer Paise Arithmetic', async (tSub) => {
    await tSub.test('H1: Acceptance example matrix for INR display formatting', () => {
      // Canonical format: ₹1,23,456.78
      assert.equal(formatINR(100), '₹100.00');
      assert.equal(formatINR(1250.5), '₹1,250.50');
      assert.equal(formatINR(125000), '₹1,25,000.00');
      assert.equal(formatINR(1234567.89), '₹12,34,567.89');

      // Edge cases
      assert.equal(formatINR(0), '₹0.00');
      assert.equal(formatINR(null), '₹0.00');
      assert.equal(formatINR(undefined), '₹0.00');
      assert.equal(formatINR(Number.NaN), '₹0.00');
      assert.equal(formatINR(Infinity), '₹0.00');
    });

    await tSub.test('H2: Currency code, symbol, and locale constants', () => {
      assert.equal(CURRENCY_CODE, 'INR');
      assert.equal(CURRENCY_SYMBOL, '₹');
      assert.equal(DEFAULT_CURRENCY_LOCALE, 'en-IN');
    });

    await tSub.test('H3: Integer paise arithmetic eliminates floating-point drift', () => {
      // 0.1 + 0.2 in JS float is 0.30000000000000004
      const floatSum = 0.1 + 0.2;
      assert.notEqual(floatSum, 0.3); // IEEE 754 drift exists in raw float

      // Integer paise conversion eliminates drift
      assert.equal(toPaise(floatSum), 30);
      assert.equal(toPaise(100.55), 10055);
      assert.equal(toPaise(1234.56), 123456);
      assert.equal(fromPaise(10055), 100.55);
      assert.equal(fromPaise(30), 0.3);

      // Add, subtract, multiply money
      assert.equal(addMoney(10.25, 20.35), 30.60);
      assert.equal(subtractMoney(50.00, 19.99), 30.01);
      assert.equal(multiplyMoney(10.25, 3), 30.75);
      assert.equal(multiplyMoney(15.99, 2), 31.98);

      // Line total paise helper (returns canonical integer paise)
      assert.equal(calculateLineTotalPaise(3, 10.25, 0), 3075);
      assert.equal(calculateLineTotalPaise(2, 50.00, 5.00), 9500);
      assert.equal(calculateLineTotalPaise(1, 10.00, 15.00), 0); // Floor at 0

      // Line total rupees convenience helper
      assert.equal(calculateLineTotalRupees(3, 10.25, 0), 30.75);
      assert.equal(calculateLineTotalRupees(2, 50.00, 5.00), 95.00);
      assert.equal(calculateLineTotalRupees(1, 10.00, 15.00), 0);
    });

    await tSub.test('H4: Unified formatCurrency re-export parity with formatINR', () => {
      assert.equal(formatCurrency(100), formatINR(100));
      assert.equal(formatCurrency(125000), formatINR(125000));
      assert.equal(formatCurrency(null), '₹0.00');
    });
  });

  try {
    const { syncEngine } = await import('../../src/lib/sync-engine.ts');
    syncEngine.cleanup();
  } catch {}

  for (const h of process._getActiveHandles()) {
    if (h && typeof h.unref === 'function') {
      h.unref();
    }
  }
});
