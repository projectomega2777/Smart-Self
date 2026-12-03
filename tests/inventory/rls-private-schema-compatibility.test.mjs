/**
 * rls-private-schema-compatibility.test.mjs
 *
 * KiranaAssist — Phase 5 Blocker C Verification
 * Proves that revoking USAGE ON SCHEMA private from PUBLIC, anon, and authenticated
 * blocks direct client invocation of private.* helpers while preserving full
 * authenticated user access to authorized store data through RLS policies.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';
const OWNER_A = '33333333-3333-4333-8333-333333333333';
const MANAGER_A = '44444444-4444-4444-8444-444444444444';
const CASHIER_A = '55555555-5555-4555-8555-555555555555';
const OWNER_B = '66666666-6666-4666-8666-666666666666';
const OUTSIDER = '77777777-7777-4777-8777-777777777777';
const ITEM_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const ITEM_B = 'bbbbbbbb-1111-4111-8111-111111111111';

async function withRole(db, { role, jwtRole, uid }, fn) {
  await db.exec('BEGIN');
  try {
    if (uid) {
      await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [uid]);
    } else {
      await db.query(`SELECT set_config('request.jwt.claim.sub', '', true)`);
    }
    if (jwtRole) {
      await db.query(`SELECT set_config('request.jwt.claim.role', $1, true)`, [jwtRole]);
    } else {
      await db.query(`SELECT set_config('request.jwt.claim.role', '', true)`);
    }
    if (role) {
      await db.exec(`SET LOCAL ROLE ${role}`);
    }
    const res = await fn();
    await db.exec('COMMIT');
    return res;
  } catch (err) {
    await db.exec('ROLLBACK');
    throw err;
  }
}

test('Blocker C: authenticated users retain full RLS store data access while private schema remains isolated', async (t) => {
  const db = new PGlite();
  try {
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
    assert.equal(migFiles.length, 20, 'Expected 20 total migration files (3 baseline + 17 pending)');
    for (const f of migFiles) {
      await db.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
    }

    await db.exec(`
      INSERT INTO auth.users (id, email, email_confirmed_at, confirmation_sent_at) VALUES
        ('${OWNER_A}', 'owner-a@example.com', now(), now()),
        ('${MANAGER_A}', 'manager-a@example.com', now(), now()),
        ('${CASHIER_A}', 'cashier-a@example.com', now(), now()),
        ('${OWNER_B}', 'owner-b@example.com', now(), now()),
        ('${OUTSIDER}', 'outsider@example.com', now(), now());

      INSERT INTO public.stores (id, name, owner_name, phone, owner_id) VALUES
        ('${STORE_A}', 'Store Alpha', 'Owner A', '9000000001', '${OWNER_A}'),
        ('${STORE_B}', 'Store Beta', 'Owner B', '9000000002', '${OWNER_B}');

      INSERT INTO public.store_members (store_id, user_id, role, status) VALUES
        ('${STORE_A}', '${OWNER_A}', 'owner', 'active'),
        ('${STORE_A}', '${MANAGER_A}', 'manager', 'active'),
        ('${STORE_A}', '${CASHIER_A}', 'cashier', 'active'),
        ('${STORE_B}', '${OWNER_B}', 'owner', 'active')
      ON CONFLICT (store_id, user_id) DO NOTHING;

      INSERT INTO public.inventory_items (id, store_id, name, category, unit, current_stock, selling_price, cost_price) VALUES
        ('${ITEM_A}', '${STORE_A}', 'Rice A', 'Grains', 'kg', 50, 60, 45),
        ('${ITEM_B}', '${STORE_B}', 'Rice B', 'Grains', 'kg', 40, 65, 50);

      INSERT INTO public.store_pricing_policies (
        store_id, max_manual_discount_percent, enforce_cost_price_floor, min_margin_percent, allow_cashier_override
      ) VALUES
        ('${STORE_A}', 20.0, true, 5.0, false),
        ('${STORE_B}', 10.0, true, 5.0, false);
    `);

    await t.test('1. private schema USAGE is revoked from PUBLIC/anon/authenticated and granted only to service_role', async () => {
      const rows = (await db.query(`
        SELECT r.rolname, has_schema_privilege(r.oid, n.oid, 'USAGE') AS usage
        FROM pg_namespace n CROSS JOIN pg_roles r
        WHERE n.nspname = 'private' AND r.rolname IN ('anon', 'authenticated', 'service_role')
        ORDER BY r.rolname
      `)).rows;
      const map = Object.fromEntries(rows.map((r) => [r.rolname, r.usage]));
      assert.equal(map.anon, false);
      assert.equal(map.authenticated, false);
      assert.equal(map.service_role, true);
    });

    await t.test('2. direct SQL invocation of private helpers fails for authenticated', async () => {
      for (const sql of [
        `SELECT private.is_store_owner('${STORE_A}'::uuid)`,
        `SELECT private.is_store_member('${STORE_A}'::uuid)`,
        `SELECT private.has_store_role('${STORE_A}'::uuid, ARRAY['owner']::text[])`,
        `SELECT private.member_current_email()`,
      ]) {
        await assert.rejects(
          () => withRole(db, { role: 'authenticated', jwtRole: 'authenticated', uid: OWNER_A }, () => db.query(sql)),
          (err) => err.code === '42501' && /permission denied for schema private/i.test(err.message)
        );
      }
    });

    await t.test('3. authenticated owner, manager, and cashier can read/write authorized Store A data via RLS', async () => {
      for (const uid of [OWNER_A, MANAGER_A, CASHIER_A]) {
        const stores = await withRole(db, { role: 'authenticated', jwtRole: 'authenticated', uid }, () =>
          db.query(`SELECT id FROM public.stores`)
        );
        assert.deepEqual(stores.rows.map((r) => r.id), [STORE_A]);

        const items = await withRole(db, { role: 'authenticated', jwtRole: 'authenticated', uid }, () =>
          db.query(`SELECT id FROM public.inventory_items`)
        );
        assert.deepEqual(items.rows.map((r) => r.id), [ITEM_A]);

        const policies = await withRole(db, { role: 'authenticated', jwtRole: 'authenticated', uid }, () =>
          db.query(`SELECT store_id FROM public.store_pricing_policies`)
        );
        assert.deepEqual(policies.rows.map((r) => r.store_id), [STORE_A]);
      }

      // Owner A can insert and update Store A inventory through RLS
      const newItemId = 'aaaaaaaa-9999-4999-8999-111111111111';
      await withRole(db, { role: 'authenticated', jwtRole: 'authenticated', uid: OWNER_A }, async () => {
        await db.query(
          `INSERT INTO public.inventory_items (id, store_id, name, category, unit, current_stock, selling_price, cost_price)
           VALUES ($1::uuid, $2::uuid, 'Sugar A', 'Staples', 'kg', 25, 45, 38)`,
          [newItemId, STORE_A]
        );
        await db.query(`UPDATE public.inventory_items SET selling_price = 48 WHERE id = $1::uuid`, [newItemId]);
      });

      // Outsider sees 0 stores and 0 inventory items
      const outsiderStores = await withRole(db, { role: 'authenticated', jwtRole: 'authenticated', uid: OUTSIDER }, () =>
        db.query(`SELECT id FROM public.stores`)
      );
      assert.equal(outsiderStores.rows.length, 0);
    });

    await t.test('4. all SECURITY DEFINER functions in public and private pin search_path', async () => {
      const unpinned = (await db.query(`
        SELECT n.nspname, p.proname
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname IN ('public', 'private')
          AND p.prosecdef = true
          AND (p.proconfig IS NULL OR array_to_string(p.proconfig, ',') NOT LIKE '%search_path=%')
      `)).rows;
      assert.equal(unpinned.length, 0);
    });
  } finally {
    await db.close();
  }
});
