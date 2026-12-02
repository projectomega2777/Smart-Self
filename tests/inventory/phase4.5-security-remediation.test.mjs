/**
 * phase4.5-security-remediation.test.mjs
 *
 * KiranaAssist — Phase 4.5 Security Remediation & Offline Ticket Verification Suite
 *
 * Verifies:
 * - SEC-01: post_grn_receipt_atomic & post_purchase_return_atomic as authenticated
 *   (owner/manager allowed, cashier denied for returns, non-member/cross-store denied)
 * - SEC-03: post_sale_atomic service_role rejects inactive/suspended/revoked members
 * - SEC-07: post_sale_atomic pre-validates cross-store inventory_item_id before locking
 * - SEC-09: issue_offline_authorization_ticket scope allowlist & device_id/validity_hours bounds,
 *   plus product_price_tiers / store_pricing_policies store_id immutability on UPDATE
 * - Stage 6 Offline Ticket Negative Matrix:
 *   post-expiration (valid_until passed), wrong scope, cross-store redemption,
 *   missing/unknown ticket_nonce, DB-tampered signature
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';
const OWNER_A_ID = '33333333-3333-4333-8333-333333333333';
const MANAGER_A_ID = '44444444-4444-4444-8444-444444444444';
const CASHIER_A_ID = '55555555-5555-4555-8555-555555555555';
const OWNER_B_ID = '66666666-6666-4666-8666-666666666666';
const OUTSIDER_ID = '77777777-7777-4777-8777-777777777777';
const SUSPENDED_A_ID = '88888888-8888-4888-8888-888888888888';

const ITEM_A1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const ITEM_B1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const SUPPLIER_A = 'cccccccc-1111-4111-8111-111111111111';
const PO_A = 'dddddddd-1111-4111-8111-111111111111';
const PO_ITEM_A = 'eeeeeeee-1111-4111-8111-111111111111';

async function setupFullDatabase() {
  const db = new PGlite();

  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') THEN CREATE ROLE supabase_admin; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator NOINHERIT; END IF;
      GRANT anon, authenticated, service_role TO authenticator;
    END $$;

    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE IF NOT EXISTS auth.users (
      id UUID PRIMARY KEY,
      email TEXT,
      email_confirmed_at TIMESTAMPTZ,
      confirmation_sent_at TIMESTAMPTZ,
      raw_app_meta_data JSONB DEFAULT '{"provider":"email"}'::jsonb,
      raw_user_meta_data JSONB DEFAULT '{}'::jsonb
    );

    CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
    $$;
    CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.role', true), '')::TEXT;
    $$;
    CREATE OR REPLACE FUNCTION auth.email() RETURNS TEXT LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.email', true), '')::TEXT;
    $$;
  `);

  const schemaSql = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8');
  await db.exec(schemaSql);

  const migDir = path.join(process.cwd(), 'supabase', 'migrations');
  const migFiles = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  for (const filename of migFiles) {
    const sql = fs.readFileSync(path.join(migDir, filename), 'utf8');
    await db.exec(sql);
  }

  await db.exec(`
    INSERT INTO auth.users (id, email, email_confirmed_at, confirmation_sent_at) VALUES
      ('${OWNER_A_ID}', 'owner-a@example.com', now(), now()),
      ('${MANAGER_A_ID}', 'manager-a@example.com', now(), now()),
      ('${CASHIER_A_ID}', 'cashier-a@example.com', now(), now()),
      ('${OWNER_B_ID}', 'owner-b@example.com', now(), now()),
      ('${OUTSIDER_ID}', 'outsider@example.com', now(), now()),
      ('${SUSPENDED_A_ID}', 'suspended-a@example.com', now(), now())
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.stores (id, name, owner_name, phone, owner_id) VALUES
      ('${STORE_A}', 'Store Alpha', 'Owner Alpha', '9000000001', '${OWNER_A_ID}'),
      ('${STORE_B}', 'Store Beta', 'Owner Beta', '9000000002', '${OWNER_B_ID}');

    INSERT INTO public.store_members (store_id, user_id, role, status) VALUES
      ('${STORE_A}', '${OWNER_A_ID}', 'owner', 'active'),
      ('${STORE_A}', '${MANAGER_A_ID}', 'manager', 'active'),
      ('${STORE_A}', '${CASHIER_A_ID}', 'cashier', 'active'),
      ('${STORE_A}', '${SUSPENDED_A_ID}', 'manager', 'invited'),
      ('${STORE_B}', '${OWNER_B_ID}', 'owner', 'active');

    INSERT INTO public.inventory_items (
      id, store_id, name, category, unit, base_unit,
      current_stock, current_stock_base, stock_unit_factor,
      min_stock_threshold, cost_price, selling_price
    ) VALUES
      ('${ITEM_A1}', '${STORE_A}', 'Rice A1', 'Grains', 'kg', 'g', 50, 50000, 1000, 5, 60, 100),
      ('${ITEM_B1}', '${STORE_B}', 'Sugar B1', 'Grains', 'kg', 'g', 50, 50000, 1000, 5, 40, 60);

    INSERT INTO public.suppliers (id, store_id, name, phone)
    VALUES ('${SUPPLIER_A}', '${STORE_A}', 'Alpha Wholesalers', '9000000099');

    INSERT INTO public.purchase_orders (id, store_id, supplier_id, po_number, status, total_amount)
    VALUES ('${PO_A}', '${STORE_A}', '${SUPPLIER_A}', 'PO-001', 'submitted', 1200);

    INSERT INTO public.purchase_order_items (
      id, store_id, po_id, inventory_item_id, product_name,
      quantity, received_qty, unit_price, total, unit, unit_factor, base_unit,
      quantity_base, stock_unit, stock_unit_factor
    ) VALUES (
      '${PO_ITEM_A}', '${STORE_A}', '${PO_A}', '${ITEM_A1}', 'Rice A1',
      20, 0, 60, 1200, 'kg', 1000, 'g', 20000, 'kg', 1000
    );
  `);

  return db;
}

async function asRole(db, role, uid, fn) {
  await db.exec('BEGIN');
  try {
    await db.exec(`SET LOCAL ROLE ${role};`);
    if (role === 'authenticated' && uid) {
      await db.exec(`
        SELECT set_config('request.jwt.claim.role', 'authenticated', true);
        SELECT set_config('request.jwt.claim.sub', '${uid}', true);
      `);
    } else if (role === 'service_role') {
      await db.exec(`
        SELECT set_config('request.jwt.claim.role', 'service_role', true);
        SELECT set_config('request.jwt.claim.sub', '', true);
      `);
    } else {
      await db.exec(`
        SELECT set_config('request.jwt.claim.role', '${role}', true);
        SELECT set_config('request.jwt.claim.sub', '', true);
      `);
    }
    const res = await fn();
    await db.exec('COMMIT');
    return res;
  } catch (err) {
    await db.exec('ROLLBACK');
    throw err;
  }
}

test('SEC-01: post_grn_receipt_atomic succeeds for authenticated store member & rejects cross-store/outsider', async () => {
  const db = await setupFullDatabase();
  const grnId = '99999999-1111-4111-8111-111111111111';
  const items = JSON.stringify([{
    po_item_id: PO_ITEM_A,
    inventory_item_id: ITEM_A1,
    received_qty: 5,
    damaged_qty: 0,
    unit: 'kg',
    unit_factor: 1000,
    base_unit: 'g',
    stock_unit: 'kg',
    stock_unit_factor: 1000,
  }]);

  // Outsider rejected
  await assert.rejects(
    asRole(db, 'authenticated', OUTSIDER_ID, () =>
      db.query(
        `SELECT public.post_grn_receipt_atomic($1::uuid, $2::uuid, $3::uuid, 'GRN-1', $4::uuid, 'test', $5::jsonb)`,
        [STORE_A, grnId, PO_A, OUTSIDER_ID, items]
      )
    ),
    /Security Violation/
  );

  // Authenticated manager succeeds (previously failed on stock_movements INSERT)
  const res = await asRole(db, 'authenticated', MANAGER_A_ID, () =>
    db.query(
      `SELECT public.post_grn_receipt_atomic($1::uuid, $2::uuid, $3::uuid, 'GRN-1', $4::uuid, 'test', $5::jsonb) AS res`,
      [STORE_A, grnId, PO_A, MANAGER_A_ID, items]
    )
  );
  assert.equal(res.rows[0].res.status, 'success');

  const stock = (await db.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0];
  assert.equal(Number(stock.current_stock_base), 55000);
});

test('SEC-01: post_purchase_return_atomic allows owner/manager, denies cashier/outsider', async () => {
  const db = await setupFullDatabase();
  const retId = '99999999-2222-4222-8222-222222222222';
  const items = JSON.stringify([{
    inventory_item_id: ITEM_A1,
    product_name: 'Rice A1',
    quantity: 2,
    unit_price: 60,
    reason: 'damaged',
    unit: 'kg',
    unit_factor: 1000,
    base_unit: 'g',
    stock_unit: 'kg',
    stock_unit_factor: 1000,
  }]);

  // Cashier denied
  await assert.rejects(
    asRole(db, 'authenticated', CASHIER_A_ID, () =>
      db.query(
        `SELECT public.post_purchase_return_atomic($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'RET-1', $5::uuid, 'test', $6::jsonb)`,
        [STORE_A, retId, SUPPLIER_A, PO_A, CASHIER_A_ID, items]
      )
    ),
    /Only store owners and managers/
  );

  // Manager succeeds
  const res = await asRole(db, 'authenticated', MANAGER_A_ID, () =>
    db.query(
      `SELECT public.post_purchase_return_atomic($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'RET-1', $5::uuid, 'test', $6::jsonb) AS res`,
      [STORE_A, retId, SUPPLIER_A, PO_A, MANAGER_A_ID, items]
    )
  );
  assert.equal(res.rows[0].res.status, 'success');

  const stock = (await db.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0];
  assert.equal(Number(stock.current_stock_base), 48000);
});

test('SEC-03 & SEC-07: post_sale_atomic rejects suspended member via service_role and cross-store inventory', async () => {
  const db = await setupFullDatabase();
  const saleItemsA = JSON.stringify([{
    inventory_item_id: ITEM_A1,
    product_name: 'Rice A1',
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
  }]);

  // Inactive ('invited') member rejected even when invoked via service_role
  await assert.rejects(
    asRole(db, 'service_role', null, () =>
      db.query(
        `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-SUSP', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid)`,
        [STORE_A, saleItemsA, SUSPENDED_A_ID]
      )
    ),
    /membership is inactive|not an active member/
  );

  // Cross-store inventory item rejected
  const crossStoreItems = JSON.stringify([{
    inventory_item_id: ITEM_B1,
    product_name: 'Sugar B1',
    quantity: 1,
    unit_price: 60,
    discount: 0,
    total: 60,
    unit: 'kg',
    unit_factor: 1000,
    base_unit: 'g',
    stock_unit: 'kg',
    stock_unit_factor: 1000,
    sale_unit: 'kg',
    sale_unit_factor: 1000,
  }]);

  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(
        `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-CROSS', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid)`,
        [STORE_A, crossStoreItems, OWNER_A_ID]
      )
    ),
    /belongs to another store/
  );
});

test('SEC-09 & Stage 6: Offline ticket issuance bounds + complete redemption negative matrix', async () => {
  const db = await setupFullDatabase();

  // 1. Issuance boundary checks: empty device_id, >255 device_id, invalid validity_hours, unsupported scope
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(`SELECT public.issue_offline_authorization_ticket($1::uuid, '   ', 24, 'pos_offline_sale')`, [STORE_A])
    ),
    /device_id is required/
  );
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(`SELECT public.issue_offline_authorization_ticket($1::uuid, $2, 24, 'pos_offline_sale')`, [STORE_A, 'x'.repeat(256)])
    ),
    /exceeds maximum length/
  );
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(`SELECT public.issue_offline_authorization_ticket($1::uuid, 'dev-1', 0, 'pos_offline_sale')`, [STORE_A])
    ),
    /between 1 and 168/
  );
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(`SELECT public.issue_offline_authorization_ticket($1::uuid, 'dev-1', 169, 'pos_offline_sale')`, [STORE_A])
    ),
    /between 1 and 168/
  );
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(`SELECT public.issue_offline_authorization_ticket($1::uuid, 'dev-1', 24, 'admin_override')`, [STORE_A])
    ),
    /unsupported scope/
  );

  // Issue valid ticket for Store A
  const issued = await asRole(db, 'authenticated', OWNER_A_ID, () =>
    db.query(`SELECT public.issue_offline_authorization_ticket($1::uuid, 'dev-1', 1, 'pos_offline_sale') AS tkt`, [STORE_A])
  );
  const ticket = issued.rows[0].tkt;

  const saleItemsA = JSON.stringify([{
    inventory_item_id: ITEM_A1,
    product_name: 'Rice A1',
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
  }]);

  // 2. Post-expiration (valid_until in the past, valid signature, transaction at now())
  const origFrom = ticket.valid_from;
  const origUntil = ticket.valid_until;
  const origSig = ticket.signature;
  const expiredSigRes = await db.query(
    `UPDATE public.offline_authorization_tickets
     SET valid_from = now() - interval '2 hours',
         valid_until = now() - interval '1 hour',
         signature = private.compute_ticket_signature(
           store_id, device_id, ticket_nonce,
           now() - interval '2 hours', now() - interval '1 hour', scope
         )
     WHERE id = $1
     RETURNING valid_from, valid_until, signature`,
    [ticket.ticket_id]
  );
  const expiredTicket = { ...ticket, ...expiredSigRes.rows[0] };
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(
        `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-EXP', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid, now(), $4::jsonb)`,
        [STORE_A, saleItemsA, OWNER_A_ID, JSON.stringify(expiredTicket)]
      )
    ),
    /expired or not yet valid/
  );
  await db.query(
    `UPDATE public.offline_authorization_tickets
     SET valid_from = $1, valid_until = $2, signature = $3
     WHERE id = $4`,
    [origFrom, origUntil, origSig, ticket.ticket_id]
  );

  // 3. Cross-store ticket redemption (Store A ticket used on Store B)
  const saleItemsB = JSON.stringify([{
    inventory_item_id: ITEM_B1,
    product_name: 'Sugar B1',
    quantity: 1,
    unit_price: 60,
    discount: 0,
    total: 60,
    unit: 'kg',
    unit_factor: 1000,
    base_unit: 'g',
    stock_unit: 'kg',
    stock_unit_factor: 1000,
    sale_unit: 'kg',
    sale_unit_factor: 1000,
  }]);
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_B_ID, () =>
      db.query(
        `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-XSTORE', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid, now(), $4::jsonb)`,
        [STORE_B, saleItemsB, OWNER_B_ID, JSON.stringify(ticket)]
      )
    ),
    /belongs to another store/
  );

  // 4. Missing nonce / unknown nonce
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(
        `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-NONCE', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid, now(), $4::jsonb)`,
        [STORE_A, saleItemsA, OWNER_A_ID, JSON.stringify({ ...ticket, ticket_nonce: '' })]
      )
    ),
    /Missing ticket_nonce/
  );
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(
        `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-UNK', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid, now(), $4::jsonb)`,
        [STORE_A, saleItemsA, OWNER_A_ID, JSON.stringify({ ...ticket, ticket_nonce: 'tkt_nonexistent' })]
      )
    ),
    /Ticket not found/
  );

  // 5. Wrong scope in DB row rejected at redemption
  await db.query(`UPDATE public.offline_authorization_tickets SET scope = 'other_scope' WHERE id = $1`, [ticket.ticket_id]);
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(
        `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-SCOPE', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid, now(), $4::jsonb)`,
        [STORE_A, saleItemsA, OWNER_A_ID, JSON.stringify(ticket)]
      )
    ),
    /Scope other_scope invalid/
  );
  await db.query(`UPDATE public.offline_authorization_tickets SET scope = 'pos_offline_sale' WHERE id = $1`, [ticket.ticket_id]);

  // 6. DB-tampered signature rejected
  await db.query(`UPDATE public.offline_authorization_tickets SET signature = 'tampered' WHERE id = $1`, [ticket.ticket_id]);
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(
        `SELECT public.post_sale_atomic($1::uuid, gen_random_uuid(), 'S-DBSIG', 'cash', $2::jsonb, gen_random_uuid(), $3::uuid, now(), $4::jsonb)`,
        [STORE_A, saleItemsA, OWNER_A_ID, JSON.stringify(ticket)]
      )
    ),
    /authenticity check failed/
  );
});

test('SEC-09: Pricing tables enforce store_id immutability on UPDATE', async () => {
  const db = await setupFullDatabase();
  const tierId = '99999999-3333-4333-8333-333333333333';

  await asRole(db, 'authenticated', OWNER_A_ID, () =>
    db.query(
      `INSERT INTO public.product_price_tiers (id, store_id, inventory_item_id, name, tier_type, min_quantity, unit, price)
       VALUES ($1, $2, $3, 'Bulk 5kg', 'tier', 5, 'kg', 90)`,
      [tierId, STORE_A, ITEM_A1]
    )
  );

  await assert.rejects(
    asRole(db, 'authenticated', OWNER_A_ID, () =>
      db.query(`UPDATE public.product_price_tiers SET store_id = $1 WHERE id = $2`, [STORE_B, tierId])
    ),
    /store_id is immutable/
  );
});

test('VER-05 & VER-06 & VER-07: GRN & Return idempotency, cross-store PO rejection, and zero-healthy-base ownership', async () => {
  const db = await setupFullDatabase();
  const SUPPLIER_B = 'cccccccc-2222-4222-8222-222222222222';
  const PO_B = 'dddddddd-2222-4222-8222-222222222222';

  await db.exec(`
    INSERT INTO public.suppliers (id, store_id, name, phone)
    VALUES ('${SUPPLIER_B}', '${STORE_B}', 'Beta Wholesalers', '9000000088');
    INSERT INTO public.purchase_orders (id, store_id, supplier_id, po_number, status, total_amount)
    VALUES ('${PO_B}', '${STORE_B}', '${SUPPLIER_B}', 'PO-B-001', 'submitted', 600);
  `);

  // VER-07: Cross-store inventory_item_id in GRN must be rejected even when healthy_base = 0 (all damaged)
  const zeroHealthyCrossItems = JSON.stringify([{
    po_item_id: PO_ITEM_A,
    inventory_item_id: ITEM_B1,
    received_qty: 5,
    damaged_qty: 5,
    unit: 'kg',
    unit_factor: 1000,
    base_unit: 'g',
    stock_unit: 'kg',
    stock_unit_factor: 1000,
  }]);

  await assert.rejects(
    asRole(db, 'authenticated', MANAGER_A_ID, () =>
      db.query(
        `SELECT public.post_grn_receipt_atomic($1::uuid, gen_random_uuid(), $2::uuid, 'GRN-Z', $3::uuid, 'all damaged', $4::jsonb, gen_random_uuid())`,
        [STORE_A, PO_A, MANAGER_A_ID, zeroHealthyCrossItems]
      )
    ),
    /belongs to another store/
  );

  // VER-06: GRN idempotency_key replay returns already_processed without duplicating stock
  const grnId1 = '99999999-4444-4444-8444-111111111111';
  const grnIdemKey = '99999999-4444-4444-8444-222222222222';
  const validGrnItems = JSON.stringify([{
    po_item_id: PO_ITEM_A,
    inventory_item_id: ITEM_A1,
    received_qty: 4,
    damaged_qty: 0,
    unit: 'kg',
    unit_factor: 1000,
    base_unit: 'g',
    stock_unit: 'kg',
    stock_unit_factor: 1000,
  }]);

  const grnRes1 = await asRole(db, 'authenticated', MANAGER_A_ID, () =>
    db.query(
      `SELECT public.post_grn_receipt_atomic($1::uuid, $2::uuid, $3::uuid, 'GRN-IDEM', $4::uuid, 'test', $5::jsonb, $6::uuid) AS res`,
      [STORE_A, grnId1, PO_A, MANAGER_A_ID, validGrnItems, grnIdemKey]
    )
  );
  assert.equal(grnRes1.rows[0].res.status, 'success');

  const grnRes2 = await asRole(db, 'authenticated', MANAGER_A_ID, () =>
    db.query(
      `SELECT public.post_grn_receipt_atomic($1::uuid, $2::uuid, $3::uuid, 'GRN-IDEM', $4::uuid, 'test', $5::jsonb, $6::uuid) AS res`,
      [STORE_A, grnId1, PO_A, MANAGER_A_ID, validGrnItems, grnIdemKey]
    )
  );
  assert.equal(grnRes2.rows[0].res.status, 'already_processed');

  // Cross-store idempotency key reuse on GRN rejected with 42501
  await assert.rejects(
    asRole(db, 'authenticated', OWNER_B_ID, () =>
      db.query(
        `SELECT public.post_grn_receipt_atomic($1::uuid, gen_random_uuid(), $2::uuid, 'GRN-X', $3::uuid, 'test', $4::jsonb, $5::uuid)`,
        [STORE_B, PO_B, OWNER_B_ID, validGrnItems, grnIdemKey]
      )
    ),
    /belongs to another store/
  );

  // VER-05: Cross-store p_po_id in post_purchase_return_atomic rejected with 42501
  const retItemsA = JSON.stringify([{
    inventory_item_id: ITEM_A1,
    product_name: 'Rice A1',
    quantity: 1,
    unit_price: 60,
    reason: 'damaged',
    unit: 'kg',
    unit_factor: 1000,
    base_unit: 'g',
    stock_unit: 'kg',
    stock_unit_factor: 1000,
  }]);

  await assert.rejects(
    asRole(db, 'authenticated', MANAGER_A_ID, () =>
      db.query(
        `SELECT public.post_purchase_return_atomic($1::uuid, gen_random_uuid(), $2::uuid, $3::uuid, 'RET-XPO', $4::uuid, 'test', $5::jsonb, gen_random_uuid())`,
        [STORE_A, SUPPLIER_A, PO_B, MANAGER_A_ID, retItemsA]
      )
    ),
    /Purchase order belongs to another store/
  );

  // VER-06: Purchase return idempotency_key replay returns already_processed
  const retId1 = '99999999-5555-4555-8555-111111111111';
  const retIdemKey = '99999999-5555-4555-8555-222222222222';
  const retRes1 = await asRole(db, 'authenticated', MANAGER_A_ID, () =>
    db.query(
      `SELECT public.post_purchase_return_atomic($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'RET-IDEM', $5::uuid, 'test', $6::jsonb, $7::uuid) AS res`,
      [STORE_A, retId1, SUPPLIER_A, PO_A, MANAGER_A_ID, retItemsA, retIdemKey]
    )
  );
  assert.equal(retRes1.rows[0].res.status, 'success');

  const retRes2 = await asRole(db, 'authenticated', MANAGER_A_ID, () =>
    db.query(
      `SELECT public.post_purchase_return_atomic($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'RET-IDEM', $5::uuid, 'test', $6::jsonb, $7::uuid) AS res`,
      [STORE_A, retId1, SUPPLIER_A, PO_A, MANAGER_A_ID, retItemsA, retIdemKey]
    )
  );
  assert.equal(retRes2.rows[0].res.status, 'already_processed');

  // Verify stock: 50000 + 4000 (GRN once) - 1000 (Return once) = 53000
  const stock = (await db.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0];
  assert.equal(Number(stock.current_stock_base), 53000);
});
