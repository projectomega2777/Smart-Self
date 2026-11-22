import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const WORKSPACE = process.cwd();
const SCHEMA_SQL = path.join(WORKSPACE, 'supabase', 'schema.sql');
const MIGRATION_SQL = path.join(
  WORKSPACE,
  'supabase',
  'migrations',
  '20261111_secure_rls_remediation.sql'
);

const schemaSql = fs.readFileSync(SCHEMA_SQL, 'utf8');
const migrationSql = fs.readFileSync(MIGRATION_SQL, 'utf8');

// Static checks must inspect executable SQL, not explanatory comments that
// intentionally mention the vulnerable patterns being removed.
function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');
}

function policyStatements(sql) {
  return [...stripSqlComments(sql).matchAll(/CREATE\s+POLICY[\s\S]*?;/gi)].map((m) => m[0]);
}

const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CASHIER_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MANAGER_A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CO_OWNER_A = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const STAFF_A = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_A_SECOND = '33333333-3333-4333-8333-333333333333';
const STORE_B = '22222222-2222-4222-8222-222222222222';
const STORE_C = '44444444-4444-4444-8444-444444444444';

const CASCADE_OWNER = '99999999-9999-4999-8999-999999999991';
const CASCADE_STORE = '99999999-9999-4999-8999-999999999992';
const CASCADE_ITEM = '99999999-9999-4999-8999-999999999993';
const CASCADE_MEMBERSHIP = '99999999-9999-4999-8999-999999999994';

const LEGACY_OWNER = '12121212-1212-4212-8212-121212121212';
const LEGACY_STAFF = '13131313-1313-4313-8313-131313131313';
const LEGACY_STORE = '14141414-1414-4414-8414-141414141414';
const LEGACY_MEMBERSHIP = '15151515-1515-4515-8515-151515151515';

const ITEM = {
  read: 'a0000000-0000-4000-8000-000000000001',
  update: 'a0000000-0000-4000-8000-000000000002',
  delete: 'a0000000-0000-4000-8000-000000000003',
  move: 'a0000000-0000-4000-8000-000000000004',
  staff: 'a0000000-0000-4000-8000-000000000005',
  manager: 'a0000000-0000-4000-8000-000000000006',
  bRead: 'b0000000-0000-4000-8000-000000000001',
  bProtected: 'b0000000-0000-4000-8000-000000000002',
};

let db;

function assertDenied(err, pattern = /row-level security|permission denied|Security Violation/i) {
  assert.ok(err, 'Expected the operation to be rejected');
  assert.match(String(err.message), pattern);
}

async function expectDenied(promise, pattern) {
  try {
    await promise;
    assert.fail('Expected operation to be denied, but it succeeded');
  } catch (err) {
    if (err?.code === 'ERR_ASSERTION') throw err;
    assertDenied(err, pattern);
  }
}

async function resetToAdmin() {
  await db.exec('RESET ROLE;');
}

async function asUser(userId, fn) {
  await resetToAdmin();
  if (userId === null) {
    await db.exec("SET ROLE anon; SET request.jwt.claim.sub = '';");
  } else {
    await db.exec(
      `SET ROLE authenticated; SET request.jwt.claim.sub = '${userId}';`
    );
  }
  try {
    return await fn();
  } finally {
    await resetToAdmin();
  }
}

async function asServiceRole(fn) {
  await resetToAdmin();
  await db.exec('SET ROLE service_role;');
  try {
    return await fn();
  } finally {
    await resetToAdmin();
  }
}

async function queryRows(sql, params = []) {
  const result = await db.query(sql, params);
  return result.rows;
}

// A second, deliberately partial database lets the suite prove that the
// migration repairs an already-populated store_members table instead of
// relying on CREATE TABLE IF NOT EXISTS.
async function createBareDatabase() {
  const instance = new PGlite();
  await instance.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;

    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id UUID PRIMARY KEY);

    CREATE FUNCTION auth.uid()
    RETURNS UUID
    LANGUAGE sql
    STABLE
    AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
    $$;
  `);
  return instance;
}

const LEGACY_STORES_SQL = `
  CREATE TABLE public.stores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID,
    name TEXT NOT NULL DEFAULT 'Legacy store',
    owner_name TEXT NOT NULL DEFAULT 'Legacy owner',
    phone TEXT NOT NULL DEFAULT '+910000000000'
  );

  CREATE TABLE public.inventory_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
  );

  CREATE TABLE public.store_members (
    id UUID,
    store_id UUID,
    user_id UUID,
    role TEXT
  );
`;

before(async () => {
  db = new PGlite();

  // Minimal Supabase-compatible prelude. Production Supabase already
  // provides these roles/schema/functions; recreating them lets the real
  // migration and policies run inside an embedded PostgreSQL instance.
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;

    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id UUID PRIMARY KEY);

    CREATE FUNCTION auth.uid()
    RETURNS UUID
    LANGUAGE sql
    STABLE
    AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
    $$;
  `);

  // Apply the canonical fresh-install schema, then the migration on top of it.
  // Applying the migration twice proves it is re-runnable.
  await db.exec(schemaSql);
  await db.exec(migrationSql);
  await db.exec(migrationSql);

  // Remove the anonymous demo seed from the test database so counts are exact.
  await db.exec(`DELETE FROM public.stores WHERE owner_id IS NULL;`);

  await db.exec(`
    INSERT INTO auth.users (id) VALUES
      ('${USER_A}'), ('${USER_B}'), ('${CASHIER_A}'),
      ('${MANAGER_A}'), ('${CO_OWNER_A}'), ('${STAFF_A}');

    INSERT INTO public.stores (id, owner_id, name, owner_name, phone) VALUES
      ('${STORE_A}', '${USER_A}', 'Store A', 'Owner A', '+910000000001'),
      ('${STORE_A_SECOND}', '${USER_A}', 'Store A Second', 'Owner A', '+910000000002'),
      ('${STORE_B}', '${USER_B}', 'Store B', 'Owner B', '+910000000003'),
      ('${STORE_C}', '${USER_B}', 'Store C', 'Owner B', '+910000000004');

    INSERT INTO public.store_members (store_id, user_id, role) VALUES
      ('${STORE_A}', '${CASHIER_A}', 'cashier'),
      ('${STORE_A}', '${MANAGER_A}', 'manager'),
      ('${STORE_A}', '${STAFF_A}', 'staff');

    INSERT INTO public.inventory_items
      (id, store_id, name, current_stock, min_stock_threshold)
    VALUES
      ('${ITEM.read}',      '${STORE_A}', 'Item A read',     10, 5),
      ('${ITEM.update}',    '${STORE_A}', 'Item A update',   10, 5),
      ('${ITEM.delete}',    '${STORE_A}', 'Item A delete',   10, 5),
      ('${ITEM.move}',      '${STORE_A}', 'Item A move',     10, 5),
      ('${ITEM.staff}',     '${STORE_A}', 'Item A staff',    10, 5),
      ('${ITEM.manager}',   '${STORE_A}', 'Item A manager',  10, 5),
      ('${ITEM.bRead}',     '${STORE_B}', 'Item B read',     10, 5),
      ('${ITEM.bProtected}','${STORE_B}', 'Item B protected',10, 5);
  `);
});

after(async () => {
  if (db) await db.close();
});

// ── Static SQL review ──────────────────────────────────────────────────────

test('STATIC: no permissive or public policies remain', () => {
  for (const [label, sql] of [
    ['schema.sql', stripSqlComments(schemaSql)],
    ['migration', stripSqlComments(migrationSql)],
  ]) {
    assert.doesNotMatch(sql, /USING\s*\(\s*true\s*\)/i, `${label}: USING (true)`);
    assert.doesNotMatch(sql, /WITH\s+CHECK\s*\(\s*true\s*\)/i, `${label}: WITH CHECK (true)`);
    assert.doesNotMatch(sql, /\bFOR\s+ALL\b/i, `${label}: FOR ALL policy`);
    assert.doesNotMatch(sql, /Allow public (read|write|all) access/i, `${label}: legacy public policy`);
  }
});

test('STATIC: all policies target authenticated and cover full CRUD', () => {
  for (const [label, sql] of [
    ['schema.sql', schemaSql],
    ['migration', migrationSql],
  ]) {
    const statements = policyStatements(sql);
    assert.equal(statements.length, 12, `${label}: expected 12 policies`);
    for (const statement of statements) {
      assert.match(statement, /TO\s+authenticated/i, `${label}: every policy must target authenticated`);
    }

    for (const name of [
      'stores_select_policy', 'stores_insert_policy', 'stores_update_policy', 'stores_delete_policy',
      'store_members_select_policy', 'store_members_insert_policy', 'store_members_update_policy', 'store_members_delete_policy',
      'inventory_items_select_policy', 'inventory_items_insert_policy', 'inventory_items_update_policy', 'inventory_items_delete_policy',
    ]) {
      assert.ok(sql.includes(name), `${label}: missing ${name}`);
    }
  }
});

test('STATIC: helpers use fixed search_path and triggers are invoker-safe', () => {
  for (const [label, sql] of [
    ['schema.sql', schemaSql],
    ['migration', migrationSql],
  ]) {
    assert.ok(sql.includes('SET search_path = \'\''), `${label}: helpers must pin search_path`);
    assert.ok(sql.includes('pg_catalog.pg_policies'), `${label}: must drop policies by catalog`);
    assert.ok(sql.includes('IS DISTINCT FROM OLD.store_id'), `${label}: store_id guard must handle NULL`);
    assert.ok(sql.includes('REVOKE ALL ON TABLE public.stores'), `${label}: must revoke broad table grants`);
    assert.ok(/ALTER TABLE public\.stores\s+ENABLE ROW LEVEL SECURITY/i.test(sql), `${label}: stores RLS`);
    assert.ok(/ALTER TABLE public\.store_members\s+ENABLE ROW LEVEL SECURITY/i.test(sql), `${label}: members RLS`);
    assert.ok(/ALTER TABLE public\.inventory_items\s+ENABLE ROW LEVEL SECURITY/i.test(sql), `${label}: inventory RLS`);
  }

  const triggerBlock = migrationSql.match(
    /CREATE OR REPLACE FUNCTION public\.prevent_inventory_store_id_change\(\)[\s\S]*?\$\$;/
  );
  assert.ok(triggerBlock, 'trigger function must be present');
  assert.match(triggerBlock[0], /SECURITY INVOKER/, 'trigger function must not be SECURITY DEFINER');
  assert.doesNotMatch(triggerBlock[0], /SECURITY DEFINER/, 'trigger function must not be SECURITY DEFINER');
});

test('STATIC: authorization helpers are private-only and not public RPCs', () => {
  for (const [label, sql] of [
    ['schema.sql', schemaSql],
    ['migration', migrationSql],
  ]) {
    const executable = stripSqlComments(sql);

    assert.match(executable, /CREATE SCHEMA IF NOT EXISTS private/i, `${label}: private schema`);
    assert.match(
      executable,
      /CREATE OR REPLACE FUNCTION private\.is_store_owner/i,
      `${label}: private.is_store_owner`
    );
    assert.match(
      executable,
      /CREATE OR REPLACE FUNCTION private\.is_store_member/i,
      `${label}: private.is_store_member`
    );
    assert.match(
      executable,
      /CREATE OR REPLACE FUNCTION private\.has_store_role/i,
      `${label}: private.has_store_role`
    );

    // Re-declaring a helper in public would re-create the PostgREST RPC route.
    assert.doesNotMatch(
      executable,
      /CREATE OR REPLACE FUNCTION public\.(is_store_owner|is_store_member|has_store_role)/i,
      `${label}: helpers must not be created in public`
    );
    assert.match(
      executable,
      /DROP FUNCTION IF EXISTS public\.is_store_owner/i,
      `${label}: legacy public helper must be dropped`
    );

    assert.match(
      executable,
      /REVOKE ALL ON SCHEMA private FROM PUBLIC/i,
      `${label}: private schema must not inherit PUBLIC privileges`
    );
    assert.match(
      executable,
      /REVOKE ALL ON SCHEMA private FROM authenticated/i,
      `${label}: authenticated must not hold private schema USAGE`
    );
    assert.doesNotMatch(
      executable,
      /GRANT\s+USAGE\s+ON\s+SCHEMA\s+private/i,
      `${label}: no schema USAGE grant (EXECUTE is sufficient for RLS)`
    );
    assert.match(
      executable,
      /GRANT EXECUTE ON FUNCTION private\.is_store_owner\(UUID\) TO authenticated/i,
      `${label}: authenticated needs EXECUTE for policy evaluation`
    );

    for (const statement of policyStatements(sql)) {
      assert.doesNotMatch(
        statement,
        /\bpublic\.(is_store_owner|is_store_member|has_store_role)\b/i,
        `${label}: policy still references a public helper`
      );
    }
  }
});

test('STATIC: store_members reconciliation and owner cascade checks are present', () => {
  for (const [label, sql] of [
    ['schema.sql', schemaSql],
    ['migration', migrationSql],
  ]) {
    const executable = stripSqlComments(sql);

    assert.match(
      executable,
      /ALTER TABLE public\.store_members\s+ADD COLUMN IF NOT EXISTS id UUID/i,
      `${label}: must add missing surrogate id column`
    );
    assert.match(
      executable,
      /ADD CONSTRAINT store_members_store_id_user_id_key/i,
      `${label}: must reconcile the membership unique constraint`
    );
    assert.match(
      executable,
      /VALIDATE CONSTRAINT store_members_store_id_fkey/i,
      `${label}: must reconcile store_id FK`
    );
    assert.match(
      executable,
      /VALIDATE CONSTRAINT store_members_user_id_fkey/i,
      `${label}: must reconcile user_id FK`
    );
    assert.match(
      executable,
      /VALIDATE CONSTRAINT store_members_role_check/i,
      `${label}: must reconcile the role check`
    );
    assert.match(
      executable,
      /stores_owner_id_fkey/i,
      `${label}: must verify the owner_id cascade FK`
    );
    assert.match(
      executable,
      /RAISE EXCEPTION[\s\S]*?NULL store_id/i,
      `${label}: must fail clearly on unresolved NULL store_id`
    );
    assert.match(
      executable,
      /RAISE EXCEPTION[\s\S]*?duplicate \(store_id, user_id\)/i,
      `${label}: must fail clearly on duplicate memberships`
    );
    assert.match(
      executable,
      /RAISE EXCEPTION[\s\S]*?role outside \(owner, manager, cashier, staff\)/i,
      `${label}: must fail clearly on invalid roles`
    );
  }
});

// ── Live catalog / privilege verification ─────────────────────────────────

test('DATABASE: catalog shows RLS enabled and only authenticated policies', async () => {
  await resetToAdmin();

  const rls = await queryRows(`
    SELECT relname, relrowsecurity
    FROM pg_class
    WHERE relname IN ('stores', 'store_members', 'inventory_items')
      AND relnamespace = 'public'::regnamespace
    ORDER BY relname
  `);
  assert.equal(rls.length, 3);
  for (const row of rls) assert.equal(row.relrowsecurity, true, `${row.relname} RLS`);

  const policies = await queryRows(`
    SELECT tablename, policyname, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
    ORDER BY tablename, policyname
  `);
  assert.equal(policies.length, 12, 'exactly 12 policies expected');
  for (const policy of policies) {
    assert.deepEqual(policy.roles, ['authenticated'], `${policy.policyname} must only target authenticated`);
  }

  const updatePolicies = policies.filter((p) => p.cmd === 'UPDATE');
  assert.equal(updatePolicies.length, 3);
  for (const policy of updatePolicies) {
    assert.ok(policy.qual, `${policy.policyname} needs USING`);
    assert.ok(policy.with_check, `${policy.policyname} needs WITH CHECK`);
  }

  const grants = await queryRows(`
    SELECT
      has_table_privilege('authenticated', 'public.stores', 'SELECT') AS auth_select,
      has_table_privilege('authenticated', 'public.stores', 'TRUNCATE') AS auth_truncate,
      has_table_privilege('anon', 'public.stores', 'SELECT') AS anon_select,
      has_table_privilege('anon', 'public.inventory_items', 'INSERT') AS anon_insert
  `);
  assert.equal(grants[0].auth_select, true);
  assert.equal(grants[0].auth_truncate, false, 'authenticated must not be able to TRUNCATE');
  assert.equal(grants[0].anon_select, false, 'anon must have no SELECT privilege');
  assert.equal(grants[0].anon_insert, false, 'anon must have no INSERT privilege');
});

test('DATABASE: helpers are private-only with EXECUTE but no schema USAGE', async () => {
  await resetToAdmin();

  const functions = await queryRows(`
    SELECT n.nspname, p.proname, p.prosecdef, p.proconfig
      FROM pg_proc AS p
      JOIN pg_namespace AS n ON n.oid = p.pronamespace
     WHERE p.proname IN ('is_store_owner', 'is_store_member', 'has_store_role')
     ORDER BY p.proname
  `);
  assert.equal(functions.length, 3, 'exactly three authorization helpers');
  for (const fn of functions) {
    assert.equal(fn.nspname, 'private', `${fn.proname} must live in private`);
    assert.equal(fn.prosecdef, true, `${fn.proname} must remain SECURITY DEFINER`);
    assert.ok(
      Array.isArray(fn.proconfig) && fn.proconfig.some((v) => v.startsWith('search_path=')),
      `${fn.proname} must pin search_path`
    );
  }

  const publicSurface = await queryRows(`
    SELECT
      to_regprocedure('public.is_store_owner(uuid)')::text AS owner_fn,
      to_regprocedure('public.is_store_member(uuid)')::text AS member_fn,
      to_regprocedure('public.has_store_role(uuid,text[])')::text AS role_fn
  `);
  assert.equal(publicSurface[0].owner_fn, null, 'public.is_store_owner must not exist');
  assert.equal(publicSurface[0].member_fn, null, 'public.is_store_member must not exist');
  assert.equal(publicSurface[0].role_fn, null, 'public.has_store_role must not exist');

  const privileges = await queryRows(`
    SELECT
      has_schema_privilege('authenticated', 'private', 'USAGE') AS auth_usage,
      has_schema_privilege('authenticated', 'private', 'CREATE') AS auth_create,
      has_schema_privilege('anon', 'private', 'USAGE') AS anon_usage,
      has_function_privilege('authenticated', 'private.is_store_owner(uuid)', 'EXECUTE') AS auth_owner_exec,
      has_function_privilege('authenticated', 'private.is_store_member(uuid)', 'EXECUTE') AS auth_member_exec,
      has_function_privilege('authenticated', 'private.has_store_role(uuid,text[])', 'EXECUTE') AS auth_role_exec,
      has_function_privilege('anon', 'private.is_store_owner(uuid)', 'EXECUTE') AS anon_exec
  `);
  assert.equal(privileges[0].auth_usage, false, 'authenticated must not have private schema USAGE');
  assert.equal(privileges[0].auth_create, false, 'authenticated must not create objects in private');
  assert.equal(privileges[0].anon_usage, false, 'anon must not have private schema USAGE');
  assert.equal(privileges[0].auth_owner_exec, true, 'RLS evaluation needs EXECUTE');
  assert.equal(privileges[0].auth_member_exec, true, 'RLS evaluation needs EXECUTE');
  assert.equal(privileges[0].auth_role_exec, true, 'RLS evaluation needs EXECUTE');
  assert.equal(privileges[0].anon_exec, false, 'anon must not execute helpers');
});

test('DATABASE: direct private-helper calls are denied to client roles', async () => {
  await asUser(USER_A, async () => {
    await expectDenied(
      queryRows('SELECT private.is_store_owner($1)', [STORE_A]),
      /permission denied for schema private/i
    );
    await expectDenied(
      queryRows('SELECT private.is_store_member($1)', [STORE_A]),
      /permission denied for schema private/i
    );
    await expectDenied(
      queryRows("SELECT private.has_store_role($1, ARRAY['owner']::TEXT[])", [STORE_A]),
      /permission denied for schema private/i
    );
    await expectDenied(
      queryRows('CREATE TABLE private.rpc_probe (id INTEGER)'),
      /permission denied for schema private/i
    );
  });

  await asUser(null, async () => {
    await expectDenied(
      queryRows('SELECT private.is_store_owner($1)', [STORE_A]),
      /permission denied for schema private/i
    );
  });
});

test('DATABASE: policies still evaluate through private helpers', async () => {
  // The direct call above is denied, so a successful policy-scoped query is
  // proof that the policy expression itself can EXECUTE the private helper.
  await asUser(USER_A, async () => {
    const store = await queryRows('SELECT id FROM public.stores WHERE id = $1', [STORE_A]);
    assert.equal(store.length, 1, 'owner policy must evaluate');

    const roster = await queryRows(
      'SELECT id FROM public.store_members WHERE store_id = $1',
      [STORE_A]
    );
    assert.ok(roster.length >= 3, 'owner must read the store roster through the helper');
  });

  await asUser(MANAGER_A, async () => {
    const store = await queryRows('SELECT id FROM public.stores WHERE id = $1', [STORE_A]);
    assert.equal(store.length, 1, 'member policy must evaluate');
  });
});

// ── User A: positive authorization ────────────────────────────────────────

test('USER A: can read own store and own inventory', async () => {
  await asUser(USER_A, async () => {
    const stores = await queryRows('SELECT id FROM public.stores ORDER BY id');
    assert.deepEqual(stores.map((r) => r.id).sort(), [STORE_A, STORE_A_SECOND].sort());

    const items = await queryRows('SELECT id FROM public.inventory_items ORDER BY id');
    const ids = items.map((r) => r.id);
    assert.ok(ids.includes(ITEM.read));
    assert.ok(!ids.includes(ITEM.bRead), 'must not see Store B inventory');
  });
});

test('USER A: can insert, update and delete own inventory', async () => {
  const newId = 'a0000000-0000-4000-8000-000000000010';

  await asUser(USER_A, async () => {
    const inserted = await queryRows(
      `INSERT INTO public.inventory_items (id, store_id, name, current_stock)
       VALUES ($1, $2, 'Inserted item', 3)
       RETURNING id`,
      [newId, STORE_A]
    );
    assert.equal(inserted[0].id, newId);

    const updated = await queryRows(
      `UPDATE public.inventory_items SET current_stock = 9
       WHERE id = $1 RETURNING current_stock`,
      [newId]
    );
    assert.equal(Number(updated[0].current_stock), 9);

    const deleted = await queryRows(
      'DELETE FROM public.inventory_items WHERE id = $1 RETURNING id',
      [newId]
    );
    assert.equal(deleted[0].id, newId);
  });
});

test('USER A: can update own store settings but cannot change ownership', async () => {
  await asUser(USER_A, async () => {
    const updated = await queryRows(
      `UPDATE public.stores SET name = 'Store A renamed' WHERE id = $1 RETURNING name`,
      [STORE_A]
    );
    assert.equal(updated[0].name, 'Store A renamed');

    await expectDenied(
      queryRows(
        `UPDATE public.stores SET owner_id = $1 WHERE id = $2`,
        [USER_B, STORE_A]
      ),
      /row-level security/i
    );

    await expectDenied(
      queryRows(
        `UPDATE public.stores SET owner_id = NULL WHERE id = $1`,
        [STORE_A]
      ),
      /row-level security/i
    );
  });
});

// ── User B: cross-tenant denial ───────────────────────────────────────────

test('USER B: cannot read User A store or inventory', async () => {
  await asUser(USER_B, async () => {
    const stores = await queryRows('SELECT id FROM public.stores ORDER BY id');
    assert.deepEqual(stores.map((r) => r.id).sort(), [STORE_B, STORE_C].sort());

    const items = await queryRows('SELECT id FROM public.inventory_items ORDER BY id');
    assert.deepEqual(items.map((r) => r.id).sort(), [ITEM.bRead, ITEM.bProtected].sort());
  });
});

test('USER B: cannot update or delete User A inventory', async () => {
  await asUser(USER_B, async () => {
    const updated = await queryRows(
      `UPDATE public.inventory_items SET current_stock = 999 WHERE id = $1 RETURNING id`,
      [ITEM.update]
    );
    assert.equal(updated.length, 0, 'RLS must hide the row from UPDATE');

    const deleted = await queryRows(
      'DELETE FROM public.inventory_items WHERE id = $1 RETURNING id',
      [ITEM.read]
    );
    assert.equal(deleted.length, 0, 'RLS must hide the row from DELETE');
  });
});

test('USER B: cannot insert inventory into User A store', async () => {
  await asUser(USER_B, async () => {
    await expectDenied(
      queryRows(
        `INSERT INTO public.inventory_items (store_id, name, current_stock)
         VALUES ($1, 'Cross-tenant item', 1)`,
        [STORE_A]
      ),
      /row-level security/i
    );
  });
});

test('USER B: cannot modify User A store', async () => {
  await asUser(USER_B, async () => {
    const updated = await queryRows(
      `UPDATE public.stores SET name = 'Hijacked' WHERE id = $1 RETURNING id`,
      [STORE_A]
    );
    assert.equal(updated.length, 0);

    const deleted = await queryRows(
      'DELETE FROM public.stores WHERE id = $1 RETURNING id',
      [STORE_A]
    );
    assert.equal(deleted.length, 0);
  });
});

// ── Store-id reassignment and ownership attacks ──────────────────────────

test('ATTACK: moving inventory to another owned store is rejected by trigger', async () => {
  await asUser(USER_A, async () => {
    await expectDenied(
      queryRows(
        `UPDATE public.inventory_items SET store_id = $1 WHERE id = $2`,
        [STORE_A_SECOND, ITEM.move]
      ),
      /Security Violation: Cannot reassign inventory item/i
    );

    await expectDenied(
      queryRows(
        `UPDATE public.inventory_items SET store_id = $1 WHERE id = $2`,
        [STORE_B, ITEM.move]
      ),
      /Security Violation: Cannot reassign inventory item/i
    );

    await expectDenied(
      queryRows(
        'UPDATE public.inventory_items SET store_id = NULL WHERE id = $1',
        [ITEM.move]
      ),
      /Security Violation: Cannot reassign inventory item/i
    );
  });
});

test('ATTACK: cannot insert a store owned by another user', async () => {
  await asUser(USER_A, async () => {
    await expectDenied(
      queryRows(
        `INSERT INTO public.stores (owner_id, name) VALUES ($1, 'Forged store')`,
        [USER_B]
      ),
      /row-level security/i
    );
  });
});

test('ATTACK: co-owner membership role cannot change store ownership', async () => {
  await asUser(USER_A, async () => {
    const inserted = await queryRows(
      `INSERT INTO public.store_members (store_id, user_id, role)
       VALUES ($1, $2, 'owner') RETURNING id`,
      [STORE_A, CO_OWNER_A]
    );
    assert.ok(inserted[0].id);
  });

  await asUser(CO_OWNER_A, async () => {
    const visible = await queryRows('SELECT id FROM public.stores WHERE id = $1', [STORE_A]);
    assert.equal(visible.length, 1, 'member can read the store');

    const updated = await queryRows(
      `UPDATE public.stores SET name = 'Co-owner hijack' WHERE id = $1 RETURNING id`,
      [STORE_A]
    );
    assert.equal(updated.length, 0, 'store_members role must not confer store ownership');

    await expectDenied(
      queryRows(
        `INSERT INTO public.store_members (store_id, user_id, role)
         VALUES ($1, $2, 'cashier')`,
        [STORE_A, USER_B]
      ),
      /row-level security/i
    );
  });
});

// ── Anonymous and invalid session ────────────────────────────────────────

test('ANONYMOUS: cannot read or modify protected records', async () => {
  await asUser(null, async () => {
    await expectDenied(queryRows('SELECT id FROM public.stores'), /permission denied/i);
    await expectDenied(queryRows('SELECT id FROM public.inventory_items'), /permission denied/i);
    await expectDenied(queryRows('SELECT id FROM public.store_members'), /permission denied/i);

    await expectDenied(
      queryRows(
        `INSERT INTO public.inventory_items (store_id, name) VALUES ($1, 'anon')`,
        [STORE_A]
      ),
      /permission denied/i
    );
    await expectDenied(
      queryRows(`UPDATE public.inventory_items SET current_stock = 0 WHERE id = $1`, [ITEM.read]),
      /permission denied/i
    );
    await expectDenied(
      queryRows('DELETE FROM public.inventory_items WHERE id = $1', [ITEM.read]),
      /permission denied/i
    );
  });
});

test('EXPIRED/INVALID SESSION: authenticated role with no subject is denied', async () => {
  await resetToAdmin();
  await db.exec("SET ROLE authenticated; SET request.jwt.claim.sub = '';");
  try {
    const stores = await queryRows('SELECT id FROM public.stores');
    assert.equal(stores.length, 0, 'no JWT subject must yield no visible rows');

    const items = await queryRows('SELECT id FROM public.inventory_items');
    assert.equal(items.length, 0);

    await expectDenied(
      queryRows(
        `INSERT INTO public.inventory_items (store_id, name) VALUES ($1, 'expired')`,
        [STORE_A]
      ),
      /row-level security/i
    );
  } finally {
    await resetToAdmin();
  }
});

// ── Staff membership roles ────────────────────────────────────────────────

test('STAFF: cashier can read and mutate store A inventory but cannot delete', async () => {
  await asUser(CASHIER_A, async () => {
    const stores = await queryRows('SELECT id FROM public.stores');
    assert.deepEqual(stores.map((r) => r.id), [STORE_A]);

    const visibleB = await queryRows('SELECT id FROM public.inventory_items WHERE store_id = $1', [STORE_B]);
    assert.equal(visibleB.length, 0, 'cashier must not see another store');

    const updated = await queryRows(
      `UPDATE public.inventory_items SET current_stock = 42 WHERE id = $1 RETURNING current_stock`,
      [ITEM.staff]
    );
    assert.equal(Number(updated[0].current_stock), 42);

    const deleted = await queryRows(
      'DELETE FROM public.inventory_items WHERE id = $1 RETURNING id',
      [ITEM.staff]
    );
    assert.equal(deleted.length, 0, 'cashier must not delete inventory');

    await expectDenied(
      queryRows(
        `INSERT INTO public.store_members (store_id, user_id, role)
         VALUES ($1, $2, 'manager')`,
        [STORE_A, CASHIER_A]
      ),
      /row-level security/i
    );

    const selfPromote = await queryRows(
      `UPDATE public.store_members SET role = 'manager'
       WHERE store_id = $1 AND user_id = $2 RETURNING id`,
      [STORE_A, CASHIER_A]
    );
    assert.equal(selfPromote.length, 0, 'cashier cannot promote themselves');
  });
});

test('STAFF: staff role can read/write inventory but cannot delete or manage members', async () => {
  await asUser(STAFF_A, async () => {
    const stores = await queryRows('SELECT id FROM public.stores ORDER BY id');
    assert.deepEqual(stores.map((r) => r.id), [STORE_A], 'staff sees only their store');

    const updated = await queryRows(
      `UPDATE public.inventory_items SET current_stock = 7
       WHERE id = $1 RETURNING current_stock`,
      [ITEM.staff]
    );
    assert.equal(Number(updated[0].current_stock), 7, 'staff can edit inventory');

    const deleted = await queryRows(
      'DELETE FROM public.inventory_items WHERE id = $1 RETURNING id',
      [ITEM.staff]
    );
    assert.equal(deleted.length, 0, 'staff must not delete inventory');

    await expectDenied(
      queryRows(
        `INSERT INTO public.store_members (store_id, user_id, role)
         VALUES ($1, $2, 'manager')`,
        [STORE_A, STAFF_A]
      ),
      /row-level security/i
    );

    const selfPromote = await queryRows(
      `UPDATE public.store_members SET role = 'manager'
       WHERE store_id = $1 AND user_id = $2 RETURNING id`,
      [STORE_A, STAFF_A]
    );
    assert.equal(selfPromote.length, 0, 'staff cannot promote themselves');
  });
});

test('STAFF: manager can delete inventory in their store only', async () => {
  await asUser(MANAGER_A, async () => {
    const deleted = await queryRows(
      'DELETE FROM public.inventory_items WHERE id = $1 RETURNING id',
      [ITEM.manager]
    );
    assert.equal(deleted[0].id, ITEM.manager);

    const crossTenant = await queryRows(
      'DELETE FROM public.inventory_items WHERE id = $1 RETURNING id',
      [ITEM.bProtected]
    );
    assert.equal(crossTenant.length, 0, 'manager must not delete another store inventory');
  });
});

test('STAFF: roster visibility is limited to the member store and self', async () => {
  await asUser(CASHIER_A, async () => {
    const roster = await queryRows(
      'SELECT store_id, user_id FROM public.store_members ORDER BY user_id'
    );
    assert.ok(roster.length >= 1);
    assert.ok(roster.every((row) => row.store_id === STORE_A));
  });

  await asUser(USER_B, async () => {
    const roster = await queryRows('SELECT store_id FROM public.store_members');
    assert.equal(roster.length, 0, 'outsider must not see store A roster');
  });
});

test('STAFF: staff cannot delete memberships directly (handled via owner/RPC)', async () => {
  await asUser(CASHIER_A, async () => {
    const other = await queryRows(
      `DELETE FROM public.store_members
       WHERE store_id = $1 AND user_id = $2 RETURNING id`,
      [STORE_A, MANAGER_A]
    );
    assert.equal(other.length, 0, 'cashier cannot remove another member');

    const self = await queryRows(
      `DELETE FROM public.store_members
       WHERE store_id = $1 AND user_id = $2 RETURNING id`,
      [STORE_A, CASHIER_A]
    );
    assert.equal(self.length, 0, 'non-owners cannot delete membership via raw SQL');
  });
});

// ── Privilege hardening and service role ─────────────────────────────────

test('HARDENING: TRUNCATE is denied to authenticated and anonymous roles', async () => {
  await resetToAdmin();
  await db.exec('SET ROLE authenticated;');
  try {
    await expectDenied(db.exec('TRUNCATE public.inventory_items'), /permission denied/i);
  } finally {
    await resetToAdmin();
  }

  await db.exec('SET ROLE anon;');
  try {
    await expectDenied(db.exec('TRUNCATE public.inventory_items'), /permission denied/i);
  } finally {
    await resetToAdmin();
  }
});

test('SERVICE ROLE: trusted server role retains access to all tenants', async () => {
  await asServiceRole(async () => {
    const stores = await queryRows('SELECT id FROM public.stores ORDER BY id');
    const ids = stores.map((r) => r.id);
    assert.ok(ids.includes(STORE_A));
    assert.ok(ids.includes(STORE_B));
  });
});

// ── Account deletion and legacy schema compatibility ─────────────────────

test('DATABASE: deleting an owner account cascades to stores, memberships and inventory', async () => {
  await resetToAdmin();

  await db.exec(`
    INSERT INTO auth.users (id) VALUES ('${CASCADE_OWNER}');

    INSERT INTO public.stores (id, owner_id, name, owner_name, phone) VALUES
      ('${CASCADE_STORE}', '${CASCADE_OWNER}', 'Cascade store', 'Cascade owner', '+910000000099');

    INSERT INTO public.store_members (id, store_id, user_id, role) VALUES
      ('${CASCADE_MEMBERSHIP}', '${CASCADE_STORE}', '${CASCADE_OWNER}', 'owner'),
      (gen_random_uuid(), '${CASCADE_STORE}', '${STAFF_A}', 'cashier'),
      (gen_random_uuid(), '${STORE_B}', '${CASCADE_OWNER}', 'staff');

    INSERT INTO public.inventory_items (id, store_id, name) VALUES
      ('${CASCADE_ITEM}', '${CASCADE_STORE}', 'Cascade item');
  `);

  // Simulates the Supabase Admin API deleting the owner's auth user.
  await db.exec(`DELETE FROM auth.users WHERE id = '${CASCADE_OWNER}';`);

  const after = await queryRows(
    `
      SELECT
        (SELECT count(*) FROM public.stores WHERE id = $1)::int AS stores_remaining,
        (SELECT count(*) FROM public.store_members WHERE store_id = $1)::int AS store_members_remaining,
        (SELECT count(*) FROM public.store_members WHERE user_id = $2)::int AS owner_memberships_remaining,
        (SELECT count(*) FROM public.inventory_items WHERE store_id = $1)::int AS inventory_remaining,
        (SELECT count(*) FROM public.store_members WHERE store_id = $3 AND user_id = $4)::int AS unrelated_staff_membership,
        (SELECT count(*) FROM public.stores WHERE id = $5)::int AS unrelated_store_remaining
    `,
    [CASCADE_STORE, CASCADE_OWNER, STORE_A, STAFF_A, STORE_B]
  );

  assert.equal(after[0].stores_remaining, 0, 'owned store must be deleted');
  assert.equal(after[0].store_members_remaining, 0, 'store memberships must cascade');
  assert.equal(after[0].owner_memberships_remaining, 0, 'memberships for the deleted user must cascade');
  assert.equal(after[0].inventory_remaining, 0, 'store inventory must be deleted');
  assert.equal(after[0].unrelated_staff_membership, 1, 'unrelated membership must remain');
  assert.equal(after[0].unrelated_store_remaining, 1, 'unrelated store must remain');
});

test('DATABASE: migration removes pre-existing public helpers and rebuilds policies', async () => {
  const legacy = await createBareDatabase();
  try {
    await legacy.exec(`
      ${LEGACY_STORES_SQL}

      INSERT INTO auth.users (id) VALUES ('${LEGACY_OWNER}'), ('${LEGACY_STAFF}');
      INSERT INTO public.stores (id, owner_id, name)
      VALUES ('${LEGACY_STORE}', '${LEGACY_OWNER}', 'Legacy store');
      INSERT INTO public.store_members (id, store_id, user_id, role)
      VALUES ('${LEGACY_MEMBERSHIP}', '${LEGACY_STORE}', '${LEGACY_STAFF}', 'cashier');

      -- Reproduce the previous deployment: helpers in public and a policy
      -- that depends on one of them.
      CREATE OR REPLACE FUNCTION public.is_store_owner(target_store_id UUID)
      RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
      AS $$
        SELECT EXISTS (
          SELECT 1 FROM public.stores AS s
          WHERE s.id = target_store_id AND s.owner_id = auth.uid()
        );
      $$;

      CREATE OR REPLACE FUNCTION public.is_store_member(target_store_id UUID)
      RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
      AS $$
        SELECT EXISTS (
          SELECT 1 FROM public.store_members AS m
          WHERE m.store_id = target_store_id AND m.user_id = auth.uid()
        );
      $$;

      CREATE OR REPLACE FUNCTION public.has_store_role(target_store_id UUID, allowed_roles TEXT[])
      RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
      AS $$
        SELECT EXISTS (
          SELECT 1 FROM public.store_members AS m
          WHERE m.store_id = target_store_id
            AND m.user_id = auth.uid()
            AND m.role = ANY (allowed_roles)
        );
      $$;

      GRANT EXECUTE ON FUNCTION public.is_store_owner(UUID) TO authenticated;
      GRANT EXECUTE ON FUNCTION public.is_store_member(UUID) TO authenticated;
      GRANT EXECUTE ON FUNCTION public.has_store_role(UUID, TEXT[]) TO authenticated;

      ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
      CREATE POLICY "stores_select_policy" ON public.stores
        FOR SELECT TO authenticated
        USING (owner_id = auth.uid() OR public.is_store_member(id));
    `);

    await legacy.exec(migrationSql);

    const publicHelpers = await legacy.query(`
      SELECT
        to_regprocedure('public.is_store_owner(uuid)')::text AS owner_fn,
        to_regprocedure('public.is_store_member(uuid)')::text AS member_fn,
        to_regprocedure('public.has_store_role(uuid,text[])')::text AS role_fn
    `);
    assert.equal(publicHelpers.rows[0].owner_fn, null, 'public.is_store_owner must be dropped');
    assert.equal(publicHelpers.rows[0].member_fn, null, 'public.is_store_member must be dropped');
    assert.equal(publicHelpers.rows[0].role_fn, null, 'public.has_store_role must be dropped');

    const policy = await legacy.query(`
      SELECT qual
        FROM pg_policies
       WHERE schemaname = 'public'
         AND tablename = 'stores'
         AND policyname = 'stores_select_policy'
    `);
    assert.equal(policy.rows.length, 1);
    assert.match(policy.rows[0].qual, /private\.is_store_member/i);
    assert.doesNotMatch(policy.rows[0].qual, /public\.is_store_member/i);

    await legacy.exec(
      `SET ROLE authenticated; SET request.jwt.claim.sub = '${LEGACY_STAFF}';`
    );
    try {
      const visible = await legacy.query('SELECT id FROM public.stores');
      assert.equal(visible.rows.length, 1, 'rebuilt policy must still grant member access');

      await assert.rejects(
        () => legacy.query('SELECT public.is_store_owner($1)', [LEGACY_STORE]),
        /does not exist|permission denied/i
      );
    } finally {
      await legacy.exec('RESET ROLE;');
    }
  } finally {
    await legacy.close();
  }
});

test('DATABASE: populated legacy store_members is repaired without losing rows', async () => {
  const legacy = await createBareDatabase();
  try {
    await legacy.exec(`
      ${LEGACY_STORES_SQL}

      INSERT INTO auth.users (id) VALUES ('${LEGACY_OWNER}'), ('${LEGACY_STAFF}');
      INSERT INTO public.stores (id, owner_id, name)
      VALUES ('${LEGACY_STORE}', '${LEGACY_OWNER}', 'Legacy store');

      INSERT INTO public.store_members (id, store_id, user_id, role) VALUES
        ('${LEGACY_MEMBERSHIP}', '${LEGACY_STORE}', '${LEGACY_OWNER}', 'owner'),
        (gen_random_uuid(), '${LEGACY_STORE}', '${LEGACY_STAFF}', 'cashier');
    `);

    // Apply twice: repairs the legacy table and proves re-runnability.
    await legacy.exec(migrationSql);
    await legacy.exec(migrationSql);

    const columns = await legacy.query(`
      SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'store_members'
       ORDER BY ordinal_position
    `);
    const columnsByName = Object.fromEntries(
      columns.rows.map((column) => [column.column_name, column])
    );
    const expectedColumns = ['created_at', 'id', 'role', 'store_id', 'user_id'];
    for (const name of expectedColumns) {
      assert.ok(columnsByName[name], `column ${name} must exist`);
      assert.equal(columnsByName[name].is_nullable, 'NO', `${name} must be NOT NULL`);
    }
    assert.match(columnsByName.id.column_default, /gen_random_uuid/i);
    assert.match(columnsByName.created_at.column_default, /now\(\)/i);
    assert.equal(columnsByName.created_at.data_type, 'timestamp with time zone');

    const constraints = await legacy.query(`
      SELECT c.conname, c.contype, pg_get_constraintdef(c.oid) AS definition
        FROM pg_constraint AS c
       WHERE c.conrelid = 'public.store_members'::regclass
    `);
    const constraintsByName = Object.fromEntries(
      constraints.rows.map((constraint) => [constraint.conname, constraint])
    );
    assert.equal(constraintsByName.store_members_pkey?.contype, 'p', 'primary key restored');
    assert.equal(
      constraintsByName.store_members_store_id_user_id_key?.contype,
      'u',
      'unique membership constraint restored'
    );
    assert.match(
      constraintsByName.store_members_store_id_user_id_key.definition,
      /UNIQUE \(store_id, user_id\)/i
    );
    assert.match(
      constraintsByName.store_members_store_id_fkey.definition,
      /REFERENCES stores\(id\) ON DELETE CASCADE/i
    );
    assert.match(
      constraintsByName.store_members_user_id_fkey.definition,
      /REFERENCES auth\.users\(id\) ON DELETE CASCADE/i
    );
    assert.match(constraintsByName.store_members_role_check.definition, /CHECK/i);

    const ownerFk = await legacy.query(`
      SELECT pg_get_constraintdef(c.oid) AS definition
        FROM pg_constraint AS c
       WHERE c.conrelid = 'public.stores'::regclass
         AND c.contype = 'f'
         AND c.conkey = ARRAY[
             (SELECT attnum FROM pg_attribute
               WHERE attrelid = 'public.stores'::regclass
                 AND attname = 'owner_id')
             ]::SMALLINT[]
    `);
    assert.equal(ownerFk.rows.length, 1, 'stores.owner_id FK must be restored');
    assert.match(ownerFk.rows[0].definition, /REFERENCES auth\.users\(id\) ON DELETE CASCADE/i);

    const indexes = await legacy.query(`
      SELECT indexname
        FROM pg_indexes
       WHERE schemaname = 'public'
         AND tablename = 'store_members'
    `);
    const indexNames = indexes.rows.map((index) => index.indexname);
    for (const expected of [
      'store_members_pkey',
      'store_members_store_id_user_id_key',
      'idx_store_members_store_id',
      'idx_store_members_user_id',
      'idx_store_members_user_store',
    ]) {
      assert.ok(indexNames.includes(expected), `missing index ${expected}`);
    }

    const rows = await legacy.query(`
      SELECT id, store_id, user_id, role, created_at
        FROM public.store_members
       ORDER BY role
    `);
    assert.equal(rows.rows.length, 2, 'existing membership rows must be preserved');
    assert.deepEqual(rows.rows.map((row) => row.role), ['cashier', 'owner']);
    assert.ok(rows.rows.every((row) => row.created_at !== null), 'created_at backfilled');
  } finally {
    await legacy.close();
  }
});

test('DATABASE: unresolvable legacy store_members data aborts with a clear message', async () => {
  async function expectMigrationFailure(extraSql, pattern) {
    const legacy = await createBareDatabase();
    try {
      await legacy.exec(`
        ${LEGACY_STORES_SQL}
        ALTER TABLE public.store_members ADD COLUMN created_at TIMESTAMPTZ;

        INSERT INTO auth.users (id) VALUES ('${LEGACY_OWNER}'), ('${LEGACY_STAFF}');
        INSERT INTO public.stores (id, owner_id, name)
        VALUES ('${LEGACY_STORE}', '${LEGACY_OWNER}', 'Legacy store');
      `);
      await legacy.exec(extraSql);

      await assert.rejects(() => legacy.exec(migrationSql), pattern);
    } finally {
      await legacy.close();
    }
  }

  await expectMigrationFailure(
    `INSERT INTO public.store_members (id, store_id, user_id, role)
     VALUES (gen_random_uuid(), NULL, '${LEGACY_STAFF}', 'cashier');`,
    /NULL store_id/i
  );

  await expectMigrationFailure(
    `INSERT INTO public.store_members (id, store_id, user_id, role) VALUES
       (gen_random_uuid(), '${LEGACY_STORE}', '${LEGACY_STAFF}', 'cashier'),
       (gen_random_uuid(), '${LEGACY_STORE}', '${LEGACY_STAFF}', 'manager');`,
    /duplicate \(store_id, user_id\)/i
  );

  await expectMigrationFailure(
    `INSERT INTO public.store_members (id, store_id, user_id, role)
     VALUES (gen_random_uuid(), '${LEGACY_STORE}', '${LEGACY_STAFF}', 'superadmin');`,
    /role outside \(owner, manager, cashier, staff\)/i
  );

  await expectMigrationFailure(
    `INSERT INTO public.store_members (id, store_id, user_id, role)
     VALUES (gen_random_uuid(), '${LEGACY_STORE}', '${CASCADE_OWNER}', 'cashier');`,
    /does not exist in auth.users/i
  );
});

test('REGRESSION: membership policy evaluation does not recurse', async () => {
  await asUser(USER_A, async () => {
    const members = await queryRows('SELECT id FROM public.store_members');
    assert.ok(Array.isArray(members), 'query must complete without infinite recursion');
  });
});
