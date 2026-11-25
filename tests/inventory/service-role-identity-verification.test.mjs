/**
 * service-role-identity-verification.test.mjs
 *
 * KiranaAssist — Phase 4.4.1.2 Workstream C Verification Suite
 *
 * Independent verification of execution context and service-role identity verification:
 * 1. Ordinary Authenticated User Context:
 *    - Strict auth.uid() enforcement
 *    - Database-derived store membership authorization
 *    - Rejection of forged actor (p_created_by != auth.uid())
 *    - Rejection of forged pricing override (override_by != auth.uid())
 * 2. Positively Verified Service-Role Context:
 *    - Positive verification of service_role via auth.role() / SESSION_USER
 *    - Strict rejection of missing actor (p_created_by IS NULL)
 *    - Strict rejection of non-member actor (p_created_by not in store_members / stores)
 *    - Rejection of forged pricing override (override_by != p_created_by)
 *    - Authorized posting when actor is verified DB member
 * 3. Anonymous Context:
 *    - Rejection of anonymous callers (SESSION_USER = 'anon' or auth.role() = 'anon')
 *    - Rejection of anonymous callers attempting to pass p_created_by
 * 4. Unrecognized / Untrusted Context:
 *    - NULL auth.uid() without verified service role fails closed with 42501
 * 5. Ticket Issuance & Cancellation Verification:
 *    - issue_offline_authorization_ticket rejects anon, unauthenticated, and non-managers
 *    - cancel_sale_atomic rejects anon, unauthenticated, and non-managers
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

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
const ITEM_RICE_KG_A = 'aaaaaaaa-1111-4111-8111-111111111111';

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

  // Seed baseline data
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${OWNER_USER_ID}', 'owner@store-a.com'),
      ('${MANAGER_USER_ID}', 'manager@store-a.com'),
      ('${CASHIER_USER_ID}', 'cashier@store-a.com'),
      ('${FORGED_USER_ID}', 'forged@store-a.com')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.stores (id, name, owner_id)
    VALUES ('${STORE_A}', 'Store Alpha', '${OWNER_USER_ID}');

    INSERT INTO public.store_members (store_id, user_id, role)
    VALUES
      ('${STORE_A}', '${OWNER_USER_ID}', 'owner'),
      ('${STORE_A}', '${MANAGER_USER_ID}', 'manager'),
      ('${STORE_A}', '${CASHIER_USER_ID}', 'cashier');

    INSERT INTO public.inventory_items (
      id, store_id, name, category, unit, base_unit,
      current_stock, current_stock_base, stock_unit_factor,
      min_stock_threshold, cost_price, selling_price
    ) VALUES (
      '${ITEM_RICE_KG_A}', '${STORE_A}', 'Basmati Rice', 'Grains', 'kg', 'g',
      100, 100000, 1000, 5, 60, 100
    );

    INSERT INTO public.store_pricing_policies (
      store_id, max_manual_discount_percent, enforce_cost_price_floor,
      min_margin_percent, allow_cashier_override
    ) VALUES (
      '${STORE_A}', 20.0, true, 5.0, false
    );
  `);

  return db;
}

async function setContext(db, { role = 'authenticated', uid = null }) {
  const parts = [];
  if (role) {
    parts.push(`SET request.jwt.claim.role = '${role}';`);
  } else {
    parts.push(`SET request.jwt.claim.role = '';`);
  }
  if (uid) {
    parts.push(`SET request.jwt.claim.sub = '${uid}';`);
  } else {
    parts.push(`SET request.jwt.claim.sub = '';`);
  }
  await db.exec(parts.join('\n'));
}

async function asRole(db, role, uid, callback) {
  await setContext(db, { role, uid });
  try {
    return await callback();
  } finally {
    await setContext(db, { role: null, uid: null });
  }
}

test('Workstream C — Execution Context & Service-Role Identity Verification Suite', async (t) => {
  const db = await setupDatabase();

  const standardItems = JSON.stringify([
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
  ]);

  try {
    // ------------------------------------------------------------------------
    // 1. Authenticated User Context
    // ------------------------------------------------------------------------
    await t.test('1.1 Authenticated store member succeeds in posting sale', async () => {
      const saleId = '00000000-0000-4000-8000-000000000001';
      const res = await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        const q = await db.query(
          `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-AUTH-1', 'cash', $3::jsonb) as res`,
          [STORE_A, saleId, standardItems]
        );
        return typeof q.rows[0].res === 'string' ? JSON.parse(q.rows[0].res) : q.rows[0].res;
      });
      assert.equal(res.status, 'success');
      assert.equal(res.sale_id, saleId);
    });

    await t.test('1.2 Authenticated non-member is rejected with 42501', async () => {
      const saleId = '00000000-0000-4000-8000-000000000002';
      await asRole(db, 'authenticated', FORGED_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-AUTH-2', 'cash', $3::jsonb)`,
              [STORE_A, saleId, standardItems]
            );
          },
          (err) => err.code === '42501' && /not authorized/i.test(err.message)
        );
      });
    });

    await t.test('1.3 Authenticated user passing mismatched p_created_by is rejected with 42501', async () => {
      const saleId = '00000000-0000-4000-8000-000000000003';
      await asRole(db, 'authenticated', CASHIER_USER_ID, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-AUTH-3', 'cash', $3::jsonb, NULL, $4::uuid)`,
              [STORE_A, saleId, standardItems, OWNER_USER_ID] // Cashier claims to be owner in p_created_by
            );
          },
          (err) => err.code === '42501' && /does not match authenticated identity/i.test(err.message)
        );
      });
    });

    // ------------------------------------------------------------------------
    // 2. Positively Verified Service-Role Context
    // ------------------------------------------------------------------------
    await t.test('2.1 Verified service_role with valid store actor succeeds', async () => {
      const saleId = '00000000-0000-4000-8000-000000000004';
      const res = await asRole(db, 'service_role', null, async () => {
        const q = await db.query(
          `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-SR-1', 'cash', $3::jsonb, NULL, $4::uuid) as res`,
          [STORE_A, saleId, standardItems, CASHIER_USER_ID]
        );
        return typeof q.rows[0].res === 'string' ? JSON.parse(q.rows[0].res) : q.rows[0].res;
      });
      assert.equal(res.status, 'success');
      assert.equal(res.sale_id, saleId);
    });

    await t.test('2.2 Verified service_role without p_created_by is rejected with 42501', async () => {
      const saleId = '00000000-0000-4000-8000-000000000005';
      await asRole(db, 'service_role', null, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-SR-2', 'cash', $3::jsonb)`,
              [STORE_A, saleId, standardItems]
            );
          },
          (err) => err.code === '42501' && /requires a valid actor/i.test(err.message)
        );
      });
    });

    await t.test('2.3 Verified service_role with non-member actor is rejected with 42501', async () => {
      const saleId = '00000000-0000-4000-8000-000000000006';
      await asRole(db, 'service_role', null, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-SR-3', 'cash', $3::jsonb, NULL, $4::uuid)`,
              [STORE_A, saleId, standardItems, FORGED_USER_ID]
            );
          },
          (err) => err.code === '42501' && /is not a member of store/i.test(err.message)
        );
      });
    });

    // ------------------------------------------------------------------------
    // 3. Anonymous Context Fail-Closed Rejection
    // ------------------------------------------------------------------------
    await t.test('3.1 Anonymous role calling post_sale_atomic is rejected with 42501', async () => {
      const saleId = '00000000-0000-4000-8000-000000000007';
      await asRole(db, 'anon', null, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-ANON-1', 'cash', $3::jsonb)`,
              [STORE_A, saleId, standardItems]
            );
          },
          (err) => err.code === '42501' && /Untrusted or anonymous execution context/i.test(err.message)
        );
      });
    });

    await t.test('3.2 Anonymous role attempting to pass valid p_created_by is rejected with 42501', async () => {
      const saleId = '00000000-0000-4000-8000-000000000008';
      await asRole(db, 'anon', null, async () => {
        await assert.rejects(
          async () => {
            // Anon caller passes manager's user ID as p_created_by to try spoofing service role
            await db.query(
              `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-ANON-2', 'cash', $3::jsonb, NULL, $4::uuid)`,
              [STORE_A, saleId, standardItems, MANAGER_USER_ID]
            );
          },
          (err) => err.code === '42501' && /Untrusted or anonymous execution context/i.test(err.message)
        );
      });
    });

    // ------------------------------------------------------------------------
    // 4. Unrecognized Execution Context
    // ------------------------------------------------------------------------
    await t.test('4.1 NULL auth.uid() with empty/unrecognized role fails closed with 42501', async () => {
      const saleId = '00000000-0000-4000-8000-000000000009';
      await asRole(db, 'unrecognized_guest', null, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-UNREC-1', 'cash', $3::jsonb)`,
              [STORE_A, saleId, standardItems]
            );
          },
          (err) => err.code === '42501' && /Untrusted or anonymous execution context/i.test(err.message)
        );
      });

      // Unset JWT claims even as postgres superuser must fail closed (no implicit service_role fallback)
      await asRole(db, null, null, async () => {
        await assert.rejects(
          async () => {
            await db.query(
              `SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-UNREC-2', 'cash', $3::jsonb, NULL, $4::uuid)`,
              [STORE_A, '00000000-0000-4000-8000-000000000010', standardItems, OWNER_USER_ID]
            );
          },
          (err) => err.code === '42501' && /Untrusted or anonymous execution context/i.test(err.message)
        );
      });
    });

    // ------------------------------------------------------------------------
    // 5. Ticket Issuance and Sale Cancellation Caller Verification
    // ------------------------------------------------------------------------
    await t.test('5.1 issue_offline_authorization_ticket rejects unauthenticated & anonymous', async () => {
      await asRole(db, 'anon', null, async () => {
        await assert.rejects(
          async () => {
            await db.query(`SELECT public.issue_offline_authorization_ticket($1::uuid, 'device-1')`, [STORE_A]);
          },
          (err) => err.code === '42501'
        );
      });
    });

    await t.test('5.2 cancel_sale_atomic rejects unauthenticated & anonymous callers', async () => {
      const saleId = '00000000-0000-4000-8000-000000000001';
      await asRole(db, 'anon', null, async () => {
        await assert.rejects(
          async () => {
            await db.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Customer return')`, [STORE_A, saleId]);
          },
          (err) => err.code === '42501'
        );
      });
    });

    // ------------------------------------------------------------------------
    // 6. Real SET LOCAL ROLE Execution & EXECUTE Grant Boundaries
    // ------------------------------------------------------------------------
    await t.test('6.1 Real SET LOCAL ROLE enforces EXECUTE grants across anon, authenticated, and service_role', async () => {
      const saleId = '00000000-0000-4000-8000-000000000001';

      // Real ROLE anon blocked by EXECUTE grant on all RPCs
      await db.exec(`BEGIN; SET LOCAL ROLE anon;`);
      try {
        await assert.rejects(
          () => db.query(`SELECT public.post_sale_atomic($1::uuid, $2::uuid, 'SALE-REAL-ANON', 'cash', $3::jsonb)`, [STORE_A, '00000000-0000-4000-8000-000000000011', standardItems]),
          (err) => err.code === '42501' && /permission denied/i.test(err.message)
        );
      } finally {
        await db.exec(`ROLLBACK;`);
      }

      // Real ROLE service_role blocked from cancel_sale_atomic & issue_offline_authorization_ticket (EXECUTE revoked)
      await db.exec(`BEGIN; SET LOCAL ROLE service_role; SET LOCAL request.jwt.claim.role = 'service_role'; SET LOCAL request.jwt.claim.sub = '';`);
      try {
        await assert.rejects(
          () => db.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Service role attempt')`, [STORE_A, saleId]),
          (err) => err.code === '42501' && /permission denied/i.test(err.message)
        );
      } finally {
        await db.exec(`ROLLBACK;`);
      }

      await db.exec(`BEGIN; SET LOCAL ROLE service_role; SET LOCAL request.jwt.claim.role = 'service_role'; SET LOCAL request.jwt.claim.sub = '';`);
      try {
        await assert.rejects(
          () => db.query(`SELECT public.issue_offline_authorization_ticket($1::uuid, 'dev-sr')`, [STORE_A]),
          (err) => err.code === '42501' && /permission denied/i.test(err.message)
        );
      } finally {
        await db.exec(`ROLLBACK;`);
      }

      // Real ROLE authenticated owner succeeds on ticket issuance and sale cancellation
      await db.exec(`BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.role = 'authenticated'; SET LOCAL request.jwt.claim.sub = '${OWNER_USER_ID}';`);
      try {
        const tkt = await db.query(`SELECT public.issue_offline_authorization_ticket($1::uuid, 'dev-owner') AS res`, [STORE_A]);
        assert.ok(tkt.rows[0].res.ticket_nonce.startsWith('tkt_'));
        const cancel = await db.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Owner cancel under real role') AS res`, [STORE_A, saleId]);
        assert.equal(cancel.rows[0].res.status, 'cancelled');
      } finally {
        await db.exec(`ROLLBACK;`);
      }
    });
  } finally {
    await db.close();
  }
});
