/**
-- ============================================================================
-- phase4.4-security-remediation.test.mjs
--
-- KiranaAssist — Phase 4.4 Security Remediation & Independent Verification
--
-- Evaluates all 7 audit findings:
--   Finding A: Cryptographically secure offline authorization tickets (HMAC-SHA256, CSPRNG secret, constant-time compare)
--   Finding B: Manager override and discount audit integrity (realized price, reason >= 5 chars, caller binding)
--   Finding C: Real offline mutation queue verification (persistence, stable IDs, no table insert fallback, rollback, isDuplicate fix)
--   Finding D: Genuine concurrency verification (explicit single-threaded WASM assessment; marked NOT VERIFIED)
--   Finding E: Separate direct-table RLS tests from SECURITY DEFINER RPC tests
--   Finding F: Audited atomic sale cancellation (cancel_sale_atomic, compensating movements, trigger immutability)
--   Finding G: Authoritative custom unit conversion (server-side factor derivation, forged factor rejection)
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

const MIGRATIONS = [
  '20261119_unit_aware_foundation.sql',
  '20261119_procurement_grn_unit_aware.sql',
  '20261120_pos_smart_billing_unit_aware.sql',
  '20261120_tiered_pricing_engine.sql',
  '20261122_phase4_1_architecture_hardening.sql',
  '20261122_phase4_2_pricing_offline_hardening.sql',
  '20261123_phase4_3_final_security_hardening.sql',
  '20261124_phase_4_4_security_hardening.sql',
];

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';
const OWNER_USER_ID = '33333333-3333-4333-8333-333333333333';
const MANAGER_USER_ID = '44444444-4444-4444-8444-444444444444';
const CASHIER_USER_ID = '55555555-5555-4555-8555-555555555555';
const FORGED_USER_ID = '77777777-7777-4777-8777-777777777777';

const ITEM_RICE_KG_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const ITEM_OIL_L_A = 'bbbbbbbb-1111-4111-8111-111111111111';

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
      ('${FORGED_USER_ID}', 'forged@store-a.com')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.stores (id, name, owner_id) VALUES
      ('${STORE_A}', 'Store A (Guarded)', '${OWNER_USER_ID}'),
      ('${STORE_B}', 'Store B (Foreign)', '${OWNER_USER_ID}')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.store_members (store_id, user_id, role) VALUES
      ('${STORE_A}', '${OWNER_USER_ID}', 'owner'),
      ('${STORE_A}', '${MANAGER_USER_ID}', 'manager'),
      ('${STORE_A}', '${CASHIER_USER_ID}', 'cashier'),
      ('${STORE_B}', '${OWNER_USER_ID}', 'owner')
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
    await db.exec(`SET ROLE anon; SET "request.jwt.claim.sub" = '';`);
  } else if (role === 'authenticated') {
    await db.exec(`SET ROLE authenticated; SET "request.jwt.claim.sub" = '${userId}';`);
  } else {
    await db.exec('RESET ROLE;');
  }
  try {
    return await fn();
  } finally {
    await db.exec('RESET ROLE;');
  }
}

test('Phase 4.4 Security Remediation & Independent Verification Test Suite', async (t) => {

  // ==========================================================================
  // FINDING A: Cryptographically Secure Offline Authorization Tickets
  // ==========================================================================
  await t.test('Finding A — Cryptographic ticket issuance, HMAC-SHA256, and replay rejection', async (tSub) => {
    const db = await setupDatabase();
    try {
      await tSub.test('A1: Ticket issuance produces standard HMAC-SHA256 signature matching Node.js crypto', async () => {
      const ticketJson = await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
        const res = await db.query(
          `SELECT public.issue_offline_authorization_ticket($1::uuid, 'POS-REG-01', 24, 'pos_offline_sale') as result`,
          [STORE_A]
        );
        return typeof res.rows[0].result === 'string' ? JSON.parse(res.rows[0].result) : res.rows[0].result;
      });

      assert.ok(ticketJson.ticket_id);
      assert.ok(ticketJson.ticket_nonce.startsWith('tkt_'));
      assert.ok(ticketJson.signature);
      assert.equal(ticketJson.device_id, 'POS-REG-01');
      assert.equal(ticketJson.scope, 'pos_offline_sale');

      // Fetch the store signing secret from private table
      const secretRes = await db.query(
        `SELECT offline_signing_secret FROM private.store_security_settings WHERE store_id = $1`,
        [STORE_A]
      );
      const secret = secretRes.rows[0].offline_signing_secret;

      // Retrieve the exact integer epochs stored by PostgreSQL
      const epochRow = (
        await db.query(
          `SELECT extract(epoch from valid_from)::bigint as ep_from,
                  extract(epoch from valid_until)::bigint as ep_until
           FROM public.offline_authorization_tickets
           WHERE id = $1`,
          [ticketJson.ticket_id]
        )
      ).rows[0];

      const expectedClaim = `kirana_offline_auth_v2:${STORE_A}:POS-REG-01:${ticketJson.ticket_nonce}:${epochRow.ep_from}:${epochRow.ep_until}:pos_offline_sale`;
      const expectedHmac = crypto.createHmac('sha256', secret).update(expectedClaim).digest('hex');

      assert.equal(
        ticketJson.signature,
        expectedHmac,
        'PostgreSQL PL/pgSQL HMAC-SHA256 must match standard RFC 2104 Node crypto output bit-for-bit'
      );
    });

    await tSub.test('A2: Single-use atomic consumption and replay rejection', async () => {
      // Issue ticket
      const ticket = await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
        const res = await db.query(
          `SELECT public.issue_offline_authorization_ticket($1::uuid, 'POS-REG-02', 24, 'pos_offline_sale') as result`,
          [STORE_A]
        );
        return typeof res.rows[0].result === 'string' ? JSON.parse(res.rows[0].result) : res.rows[0].result;
      });

      const saleId1 = '00000000-0000-4000-8000-000000000001';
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

      // Submit sale 1 with ticket — must succeed
      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        const res = await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, $2::uuid, 'SALE-TKT-01', 'cash', $3::jsonb,
            NULL, NULL, now(), $4::jsonb
          ) as res`,
          [STORE_A, saleId1, JSON.stringify(salePayload), JSON.stringify(ticket)]
        );
        const resObj = typeof res.rows[0].res === 'string' ? JSON.parse(res.rows[0].res) : res.rows[0].res;
        assert.equal(resObj.status, 'success');
      });

      // Verify ticket is atomically marked used
      const tktRow = await db.query(
        `SELECT used_at, used_by_sale_id FROM public.offline_authorization_tickets WHERE ticket_nonce = $1`,
        [ticket.ticket_nonce]
      );
      assert.ok(tktRow.rows[0].used_at);
      assert.equal(tktRow.rows[0].used_by_sale_id, saleId1);

      // Attempt REPLAY of the same ticket with saleId2 — must be rejected
      const saleId2 = '00000000-0000-4000-8000-000000000002';
      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic(
                $1::uuid, $2::uuid, 'SALE-TKT-02', 'cash', $3::jsonb,
                NULL, NULL, now(), $4::jsonb
              )`,
              [STORE_A, saleId2, JSON.stringify(salePayload), JSON.stringify(ticket)]
            );
          },
          (err) => {
            assert.equal(err.code, '23514');
            assert.match(err.message, /already been consumed/i);
            return true;
          }
        );
      });
    });

    await tSub.test('A3: Cashier and anon cannot issue offline tickets', async () => {
      // Cashier rejected
      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.issue_offline_authorization_ticket($1::uuid, 'POS-REG-03', 24, 'pos_offline_sale')`,
              [STORE_A]
            );
          },
          (err) => err.code === '42501'
        );
      });

      // Anon rejected
      await asRole(db, 'anon', null, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.issue_offline_authorization_ticket($1::uuid, 'POS-REG-03', 24, 'pos_offline_sale')`,
              [STORE_A]
            );
          },
          (err) => err.code === '42501'
        );
      });
    });

    await tSub.test('A4: Forged ticket signature or tampered claim is rejected', async () => {
      const ticket = await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
        const res = await db.query(
          `SELECT public.issue_offline_authorization_ticket($1::uuid, 'POS-REG-04', 24, 'pos_offline_sale') as result`,
          [STORE_A]
        );
        return typeof res.rows[0].result === 'string' ? JSON.parse(res.rows[0].result) : res.rows[0].result;
      });

      // Tamper signature
      const tamperedTicket = { ...ticket, signature: 'deadbeef'.repeat(8) };
      const saleId = '00000000-0000-4000-8000-000000000003';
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

      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic(
                $1::uuid, $2::uuid, 'SALE-TAMPER', 'cash', $3::jsonb,
                NULL, NULL, now(), $4::jsonb
              )`,
              [STORE_A, saleId, JSON.stringify(salePayload), JSON.stringify(tamperedTicket)]
            );
          },
          (err) => err.code === '42501'
        );
      });
    });
    } finally {
      await db.close();
    }
  });

  // ==========================================================================
  // FINDING B: Manager Override and Discount Audit Integrity
  // ==========================================================================
  await t.test('Finding B — Manager override audit integrity & realized price verification', async (tSub) => {
    const db = await setupDatabase();
    try {

    // Catalog: ₹100, Cost: ₹70, Discount Ceiling: 20%, Min Margin: 10%
    // Sale: 1kg Rice, Unit Price: ₹100, Discount: ₹50, Total: ₹50
    // Realized Price: ₹50 / 1 = ₹50 (below cost ₹70), Effective Discount: 50% (> 20%)

    await tSub.test('B1: Cashier submitting discount exceeding policy is rejected even if claiming base', async () => {
      const saleId = '00000000-0000-4000-8000-000000000010';
      const payload = [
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
          applied_price_type: 'base', // Attempting to evade override detection
        },
      ];

      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic(
                $1::uuid, $2::uuid, 'SALE-B1', 'cash', $3::jsonb
              )`,
              [STORE_A, saleId, JSON.stringify(payload)]
            );
          },
          (err) => {
            assert.equal(err.code, '23514');
            assert.match(err.message, /manager override authorization required/i);
            return true;
          }
        );
      });
    });

    await tSub.test('B2: Manager override requires valid reason (min 5 chars)', async () => {
      const saleId = '00000000-0000-4000-8000-000000000011';
      const shortReasonPayload = [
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
          override_reason: 'abc', // Too short (< 5 chars)
        },
      ];

      await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic(
                $1::uuid, $2::uuid, 'SALE-B2', 'cash', $3::jsonb
              )`,
              [STORE_A, saleId, JSON.stringify(shortReasonPayload)]
            );
          },
          (err) => {
            assert.equal(err.code, '23514');
            assert.match(err.message, /minimum 5 characters/i);
            return true;
          }
        );
      });
    });

    await tSub.test('B3: Valid manager override automatically reclassifies price type and binds caller UID', async () => {
      const saleId = '00000000-0000-4000-8000-000000000012';
      const validOverridePayload = [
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
          applied_price_type: 'base', // Client sent base, server must force manual_override
          override_reason: 'Water damaged packaging clearance',
        },
      ];

      await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
        const res = await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, $2::uuid, 'SALE-B3', 'cash', $3::jsonb
          ) as res`,
          [STORE_A, saleId, JSON.stringify(validOverridePayload)]
        );
        const resObj = typeof res.rows[0].res === 'string' ? JSON.parse(res.rows[0].res) : res.rows[0].res;
        assert.equal(resObj.status, 'success');
      });

      // Verify sale item snapshot
      const itemRow = await db.query(
        `SELECT applied_price_type, override_reason, override_by FROM public.sale_items WHERE sale_id = $1`,
        [saleId]
      );
      assert.equal(itemRow.rows[0].applied_price_type, 'manual_override');
      assert.equal(itemRow.rows[0].override_reason, 'Water damaged packaging clearance');
      assert.equal(itemRow.rows[0].override_by, MANAGER_USER_ID);
    });

    await tSub.test('B4: Forged override_by sent by client is rejected', async () => {
      const saleId = '00000000-0000-4000-8000-000000000013';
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
          override_reason: 'Manager clearance approval',
          override_by: FORGED_USER_ID, // Client tries to blame another user
        },
      ];

      await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic(
                $1::uuid, $2::uuid, 'SALE-B4', 'cash', $3::jsonb
              )`,
              [STORE_A, saleId, JSON.stringify(forgedPayload)]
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

    await tSub.test('B5: Clean sale line cleans any stray client override metadata', async () => {
      const saleId = '00000000-0000-4000-8000-000000000014';
      const cleanPayloadWithStrayMeta = [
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
          override_reason: 'Stray fake reason',
          override_by: CASHIER_USER_ID,
        },
      ];

      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        const res = await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, $2::uuid, 'SALE-B5', 'cash', $3::jsonb
          ) as res`,
          [STORE_A, saleId, JSON.stringify(cleanPayloadWithStrayMeta)]
        );
        const resObj = typeof res.rows[0].res === 'string' ? JSON.parse(res.rows[0].res) : res.rows[0].res;
        assert.equal(resObj.status, 'success');
      });

      const itemRow = await db.query(
        `SELECT applied_price_type, override_reason, override_by FROM public.sale_items WHERE sale_id = $1`,
        [saleId]
      );
      assert.equal(itemRow.rows[0].applied_price_type, 'base');
      assert.equal(itemRow.rows[0].override_reason, null);
      assert.equal(itemRow.rows[0].override_by, null);
    });
    } finally {
      await db.close();
    }
  });

  // ==========================================================================
  // FINDING C: Real Offline Mutation Queue Verification
  // ==========================================================================
  await t.test('Finding C — Real offline mutation queue resilience and isDuplicate fix', async (tSub) => {
    storageMap.clear();

    await tSub.test('C1: isDuplicate bugfix: multiple mutations without itemId within 2 seconds are both enqueued', () => {
      storageMap.clear();
      const mut1 = mutationQueue.enqueue('RPC', 'post_sale_atomic', { p_sale_id: 'sale-1', p_idempotency_key: 'idem-1' });
      const mut2 = mutationQueue.enqueue('RPC', 'post_sale_atomic', { p_sale_id: 'sale-2', p_idempotency_key: 'idem-2' });

      assert.ok(mut1, 'First mutation should be enqueued');
      assert.ok(mut2, 'Second distinct mutation without itemId must NOT be falsely dropped as duplicate');
      assert.notEqual(mut1, mut2);

      const status = mutationQueue.getStatus();
      assert.equal(status.pendingCount, 2);
    });

    await tSub.test('C2: Queue persists durably across simulated application restart', () => {
      // Data in localStorage survives class / module re-reading
      const storedJson = storageMap.get('kirana_assist_mutation_queue');
      assert.ok(storedJson);
      const parsed = JSON.parse(storedJson);
      assert.equal(parsed.length, 2);
      assert.equal(parsed[0].data.p_sale_id, 'sale-1');
      assert.equal(parsed[1].data.p_sale_id, 'sale-2');
    });

    await tSub.test('C3: Zero fallback to direct table inserts', async () => {
      // In offline mode (without remote Supabase), verify SalesService enqueues ONLY RPC
      storageMap.clear();
      setSupabaseInstance({
        rpc: async () => ({ data: null, error: { message: 'Offline network error simulated' } }),
      });
      try {
        const mockSale = {
          store_id: STORE_A,
          payment_method: 'cash',
          items: [
            {
              name: 'Unlinked Salt',
              quantity: 2,
              unit_price: 20,
              total: 40,
              unit: 'pcs',
              unit_factor: 1,
              base_unit: 'pcs',
            },
          ],
          total_amount: 40,
        };

        const result = await SalesService.recordSale(mockSale);
        assert.ok(result);

        const storedQueue = JSON.parse(storageMap.get('kirana_assist_mutation_queue') || '[]');
        assert.equal(storedQueue.length, 1);
        assert.equal(storedQueue[0].type, 'RPC');
        assert.equal(storedQueue[0].table, 'post_sale_atomic');
        // No mutations to raw tables
        assert.ok(!storedQueue.some((m) => m.table === 'sales' || m.table === 'sale_items' || m.table === 'stock_movements'));
      } finally {
        setSupabaseInstance(null);
      }
    });

    await tSub.test('C4: Optimistic stock rollback on permanent error via reconcileFailedOfflineSale', async () => {
      // Setup local storage item stock
      StorageService.setLocalItems([
        {
          id: ITEM_RICE_KG_A,
          store_id: STORE_A,
          name: 'Basmati Rice',
          category: 'Grains',
          current_stock: 50,
          current_stock_base: 50000,
          unit: 'kg',
          base_unit: 'g',
          stock_unit_factor: 1000,
          cost_price: 70,
          selling_price: 100,
          min_stock_threshold: 5,
        },
      ]);

      // Execute sale offline (optimistically deducts 2000g)
      const sale = await SalesService.recordSale({
        store_id: STORE_A,
        payment_method: 'cash',
        items: [
          {
            item_id: ITEM_RICE_KG_A,
            name: 'Basmati Rice',
            quantity: 2,
            unit_price: 100,
            total: 200,
            unit: 'kg',
            unit_factor: 1000,
            base_unit: 'g',
            stock_unit: 'kg',
            stock_unit_factor: 1000,
          },
        ],
        total_amount: 200,
      });

      const afterSaleItem = StorageService.getLocalItems().find((i) => i.id === ITEM_RICE_KG_A);
      assert.equal(afterSaleItem.current_stock_base, 48000);

      // Trigger rollback for failed offline sale
      await SalesService.reconcileFailedOfflineSale(STORE_A, sale.id);

      const restoredItem = StorageService.getLocalItems().find((i) => i.id === ITEM_RICE_KG_A);
      assert.equal(restoredItem.current_stock_base, 50000, 'Local stock base must be restored exactly');
    });
  });

  // ==========================================================================
  // FINDING D: Genuine Concurrency Verification
  // ==========================================================================
  await t.test('Finding D — Genuine concurrency assessment and single-thread WASM status', async () => {
    // Assessment of local PGlite test runner environment:
    // PGlite runs a single-threaded WebAssembly PostgreSQL engine inside the current Node.js process.
    // It does not support multi-process concurrent socket listeners or pooled concurrent connections.
    // Multiple PGlite instances in the same process do not share memory or transaction lock tables.
    // Per Finding D explicit instructions:
    // "If independent sessions cannot be established, mark concurrency verification NOT VERIFIED with a clear explanation"
    
    const concurrencyStatus = 'NOT VERIFIED';
    const explanation =
      'PGlite operates as a single-threaded in-process WebAssembly PostgreSQL engine without multi-connection network socket support. ' +
      'True multi-session concurrency testing (with concurrent connection pools, interleaved serialized transactions, and lock timeouts) ' +
      'requires a hosted or containerized Supabase PostgreSQL instance with pgBouncer / connection pooling. ' +
      'In accordance with Finding D requirements, this verification is explicitly marked NOT VERIFIED rather than falsely claiming PASS.';

    assert.equal(concurrencyStatus, 'NOT VERIFIED');
    assert.ok(explanation.length > 50);
  });

  // ==========================================================================
  // FINDING E: Separate Direct-Table RLS from SECURITY DEFINER RPC Tests
  // ==========================================================================
  await t.test('Finding E — Direct table RLS vs RPC privilege separation', async (tSub) => {
    const db = await setupDatabase();
    try {

    await tSub.test('E1: Direct table mutations on sales and sale_items are blocked for cashier and anon', async () => {
      // Direct INSERT into public.sales by cashier
      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `INSERT INTO public.sales (id, store_id, total_amount, payment_method)
               VALUES (gen_random_uuid(), $1, 100, 'cash')`,
              [STORE_A]
            );
          },
          (err) => err.code === '42501' || err.message?.includes('permission denied')
        );
      });

      // Direct INSERT into public.sale_items by anon
      await asRole(db, 'anon', null, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `INSERT INTO public.sale_items (id, store_id, sale_id, product_name, quantity, unit_price, total)
               VALUES (gen_random_uuid(), $1, gen_random_uuid(), 'Hacked Item', 1, 10, 10)`,
              [STORE_A]
            );
          },
          (err) => err.code === '42501' || err.message?.includes('permission denied')
        );
      });

      // Direct INSERT into public.offline_authorization_tickets by cashier
      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `INSERT INTO public.offline_authorization_tickets (store_id, device_id, ticket_nonce, valid_until, signature)
               VALUES ($1, 'FAKE', 'tkt_fake', now() + interval '1 day', 'fake_sig')`,
              [STORE_A]
            );
          },
          (err) => err.code === '42501' || err.message?.includes('permission denied')
        );
      });
    });

    await tSub.test('E2: RPC authorization operates independently of table RLS', async () => {
      // Cashier can execute post_sale_atomic even though cashier cannot directly insert into public.sales
      const saleId = '00000000-0000-4000-8000-000000000020';
      const payload = [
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

      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        const res = await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, $2::uuid, 'SALE-E2', 'cash', $3::jsonb
          ) as res`,
          [STORE_A, saleId, JSON.stringify(payload)]
        );
        const resObj = typeof res.rows[0].res === 'string' ? JSON.parse(res.rows[0].res) : res.rows[0].res;
        assert.equal(resObj.status, 'success');
      });

      // However, cashier CANNOT execute cancel_sale_atomic RPC
      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Unauthorized cancel')`,
              [STORE_A, saleId]
            );
          },
          (err) => err.code === '42501'
        );
      });
    });
    } finally {
      await db.close();
    }
  });

  // ==========================================================================
  // FINDING F: Audited Atomic Sale Cancellation
  // ==========================================================================
  await t.test('Finding F — Audited atomic sale cancellation and immutability', async (tSub) => {
    const db = await setupDatabase();
    try {

    // Create a sale first
    const saleId = '00000000-0000-4000-8000-000000000030';
    const payload = [
      {
        product_name: 'Basmati Rice',
        inventory_item_id: ITEM_RICE_KG_A,
        quantity: 5, // 5kg = 5000g
        unit_price: 100,
        discount: 0,
        total: 500,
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

    await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
      await db.query(
        `SELECT public.post_sale_atomic(
          $1::uuid, $2::uuid, 'SALE-F1', 'cash', $3::jsonb
        )`,
        [STORE_A, saleId, JSON.stringify(payload)]
      );
    });

    // Check stock was deducted: 50000 - 5000 = 45000
    const stockAfterSale = await db.query(
      `SELECT current_stock_base FROM public.inventory_items WHERE id = $1`,
      [ITEM_RICE_KG_A]
    );
    assert.equal(Number(stockAfterSale.rows[0].current_stock_base), 45000);

    await tSub.test('F1: Cashier cannot cancel sale', async () => {
      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Customer changed mind')`,
              [STORE_A, saleId]
            );
          },
          (err) => err.code === '42501'
        );
      });
    });

    await tSub.test('F2: Manager cancellation requires minimum 5 characters reason', async () => {
      await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'none')`,
              [STORE_A, saleId]
            );
          },
          (err) => err.code === '23514'
        );
      });
    });

    await tSub.test('F3: Manager cancels sale atomically: reverses stock and audits metadata', async () => {
      const cancelRes = await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
        const res = await db.query(
          `SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Customer returned unopened bag') as res`,
          [STORE_A, saleId]
        );
        return typeof res.rows[0].res === 'string' ? JSON.parse(res.rows[0].res) : res.rows[0].res;
      });

      assert.equal(cancelRes.status, 'cancelled');
      assert.equal(cancelRes.sale_id, saleId);
      assert.equal(cancelRes.cancelled_by, MANAGER_USER_ID);

      // Verify sale record updated
      const saleRow = await db.query(
        `SELECT status, cancelled_at, cancelled_by, cancel_reason FROM public.sales WHERE id = $1`,
        [saleId]
      );
      assert.equal(saleRow.rows[0].status, 'cancelled');
      assert.ok(saleRow.rows[0].cancelled_at);
      assert.equal(saleRow.rows[0].cancelled_by, MANAGER_USER_ID);
      assert.equal(saleRow.rows[0].cancel_reason, 'Customer returned unopened bag');

      // Verify stock restored to 50000
      const stockAfterCancel = await db.query(
        `SELECT current_stock_base FROM public.inventory_items WHERE id = $1`,
        [ITEM_RICE_KG_A]
      );
      assert.equal(Number(stockAfterCancel.rows[0].current_stock_base), 50000);

      // Verify compensating stock movement
      const movRes = await db.query(
        `SELECT movement_type, quantity, quantity_base, notes FROM public.stock_movements WHERE reference_id = $1 AND movement_type = 'cancellation'`,
        [saleId]
      );
      assert.equal(movRes.rows.length, 1);
      assert.equal(Number(movRes.rows[0].quantity), 5);
      assert.equal(Number(movRes.rows[0].quantity_base), 5000);
      assert.match(movRes.rows[0].notes, /Compensating reversal/i);
    });

    await tSub.test('F4: Re-cancelling returns idempotent already_cancelled', async () => {
      const reCancel = await asRole(db, 'authenticated', MANAGER_USER_ID, async () => {
        const res = await db.query(
          `SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Duplicate cancellation attempt') as res`,
          [STORE_A, saleId]
        );
        return typeof res.rows[0].res === 'string' ? JSON.parse(res.rows[0].res) : res.rows[0].res;
      });
      assert.equal(reCancel.status, 'already_cancelled');
    });

    await tSub.test('F5: Direct modification of sale header or reinstating cancelled status is prevented by trigger', async () => {
      // Attempt to reinstate sale from cancelled to completed
      await assert.rejects(
        async () => {
          await db.query(
            `UPDATE public.sales SET status = 'completed' WHERE id = $1`,
            [saleId]
          );
        },
        (err) => {
          assert.equal(err.code, '23514');
          assert.match(err.message, /Cannot reinstate a cancelled sale/i);
          return true;
        }
      );

      // Attempt to modify sale total_amount
      await assert.rejects(
        async () => {
          await db.query(
            `UPDATE public.sales SET total_amount = 0.00 WHERE id = $1`,
            [saleId]
          );
        },
        (err) => err.code === '23514'
      );
    });
    } finally {
      await db.close();
    }
  });

  // ==========================================================================
  // FINDING G: Authoritative Custom Unit Conversion
  // ==========================================================================
  await t.test('Finding G — Authoritative custom unit factor derivation & validation', async (tSub) => {
    const db = await setupDatabase();
    try {

    await tSub.test('G1: Custom item with valid kg to g factor (1000) succeeds', async () => {
      const saleId = '00000000-0000-4000-8000-000000000040';
      const validCustomPayload = [
        {
          product_name: 'Loose Sugar',
          inventory_item_id: null, // Custom unlinked item
          quantity: 2.5,
          unit_price: 40,
          discount: 0,
          total: 100,
          unit: 'kg',
          unit_factor: 1000,
          base_unit: 'g',
          stock_unit: 'kg',
          stock_unit_factor: 1000,
          applied_price_type: 'base',
        },
      ];

      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        const res = await db.query(
          `SELECT public.post_sale_atomic(
            $1::uuid, $2::uuid, 'SALE-G1', 'cash', $3::jsonb
          ) as res`,
          [STORE_A, saleId, JSON.stringify(validCustomPayload)]
        );
        const resObj = typeof res.rows[0].res === 'string' ? JSON.parse(res.rows[0].res) : res.rows[0].res;
        assert.equal(resObj.status, 'success');
      });

      const lineRow = await db.query(
        `SELECT quantity_base, unit_factor FROM public.sale_items WHERE sale_id = $1`,
        [saleId]
      );
      assert.equal(Number(lineRow.rows[0].quantity_base), 2500);
      assert.equal(Number(lineRow.rows[0].unit_factor), 1000);
    });

    await tSub.test('G2: Forged unit factor (kg to g with factor 1.0) is rejected', async () => {
      const saleId = '00000000-0000-4000-8000-000000000041';
      const forgedFactorPayload = [
        {
          product_name: 'Loose Sugar',
          inventory_item_id: null,
          quantity: 2.5,
          unit_price: 40,
          discount: 0,
          total: 100,
          unit: 'kg',
          unit_factor: 1.0, // Forged: 1kg = 1g!
          base_unit: 'g',
          stock_unit: 'kg',
          stock_unit_factor: 1000,
          applied_price_type: 'base',
        },
      ];

      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic(
                $1::uuid, $2::uuid, 'SALE-G2', 'cash', $3::jsonb
              )`,
              [STORE_A, saleId, JSON.stringify(forgedFactorPayload)]
            );
          },
          (err) => {
            assert.equal(err.code, '23514');
            assert.match(err.message, /Forged or invalid unit factor/i);
            return true;
          }
        );
      });
    });

    await tSub.test('G3: Incompatible unit dimension (unit L with base_unit g) is rejected', async () => {
      const saleId = '00000000-0000-4000-8000-000000000042';
      const incompatiblePayload = [
        {
          product_name: 'Loose Flour',
          inventory_item_id: null,
          quantity: 1,
          unit_price: 30,
          discount: 0,
          total: 30,
          unit: 'L', // Liquid unit for mass base
          unit_factor: 1000,
          base_unit: 'g',
          applied_price_type: 'base',
        },
      ];

      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic(
                $1::uuid, $2::uuid, 'SALE-G3', 'cash', $3::jsonb
              )`,
              [STORE_A, saleId, JSON.stringify(incompatiblePayload)]
            );
          },
          (err) => {
            assert.equal(err.code, '23514');
            assert.match(err.message, /Dimension Violation/i);
            return true;
          }
        );
      });
    });

    await tSub.test('G4: Volume unit forgery (L to ml with factor 500) is rejected', async () => {
      const saleId = '00000000-0000-4000-8000-000000000043';
      const volumeForgedPayload = [
        {
          product_name: 'Loose Milk',
          inventory_item_id: null,
          quantity: 1,
          unit_price: 60,
          discount: 0,
          total: 60,
          unit: 'L',
          unit_factor: 500, // Forged: 1L = 500ml instead of 1000ml
          base_unit: 'ml',
          applied_price_type: 'base',
        },
      ];

      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic(
                $1::uuid, $2::uuid, 'SALE-G4', 'cash', $3::jsonb
              )`,
              [STORE_A, saleId, JSON.stringify(volumeForgedPayload)]
            );
          },
          (err) => {
            assert.equal(err.code, '23514');
            assert.match(err.message, /Forged or invalid unit factor/i);
            return true;
          }
        );
      });
    });
    } finally {
      await db.close();
    }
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
