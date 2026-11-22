/**
 * KiranaAssist — Real Supabase staging RLS verification
 *
 * This script is NOT executed by `npm test` and must never point at production.
 * It requires a throwaway Supabase staging project that already has the
 * 20261111_secure_rls_remediation.sql migration applied, plus two (optionally
 * three) confirmed test users.
 *
 * Required environment variables:
 *   STAGING_SUPABASE_URL
 *   STAGING_SUPABASE_ANON_KEY
 *   RLS_USER_A_EMAIL / RLS_USER_A_PASSWORD
 *   RLS_USER_B_EMAIL / RLS_USER_B_PASSWORD
 *
 * Optional staff verification:
 *   RLS_STAFF_EMAIL / RLS_STAFF_PASSWORD
 *
 * Run:
 *   npm run test:rls:staging
 *
 * Exit codes: 0 = all executed assertions passed, 1 = assertion failure,
 *             2 = missing configuration (nothing was executed).
 *
 * PostgREST checks:
 *   * /rest/v1/rpc/is_store_owner, is_store_member and has_store_role must
 *     not resolve (404/401/403) for anonymous or authenticated callers.
 *   * The OpenAPI root must not advertise those RPC paths.
 *   * Accept-Profile: private must be rejected because the private schema is
 *     not in the project's exposed schema list.
 *
 * Security: only the public anon key and normal user credentials are used.
 * No service-role key is required or accepted.
 */

import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

const URL = process.env.STAGING_SUPABASE_URL;
const ANON_KEY = process.env.STAGING_SUPABASE_ANON_KEY;
const A_EMAIL = process.env.RLS_USER_A_EMAIL;
const A_PASSWORD = process.env.RLS_USER_A_PASSWORD;
const B_EMAIL = process.env.RLS_USER_B_EMAIL;
const B_PASSWORD = process.env.RLS_USER_B_PASSWORD;
const STAFF_EMAIL = process.env.RLS_STAFF_EMAIL;
const STAFF_PASSWORD = process.env.RLS_STAFF_PASSWORD;

const required = {
  STAGING_SUPABASE_URL: URL,
  STAGING_SUPABASE_ANON_KEY: ANON_KEY,
  RLS_USER_A_EMAIL: A_EMAIL,
  RLS_USER_A_PASSWORD: A_PASSWORD,
  RLS_USER_B_EMAIL: B_EMAIL,
  RLS_USER_B_PASSWORD: B_PASSWORD,
};

const missing = Object.entries(required)
  .filter(([, value]) => !value)
  .map(([key]) => key);

if (missing.length > 0) {
  console.error(`SKIP: missing staging configuration: ${missing.join(', ')}`);
  console.error('No staging request was made. See NEXT_STEPS.md.');
  process.exit(2);
}

if (/prod/i.test(URL)) {
  console.error('REFUSING: STAGING_SUPABASE_URL looks like a production URL.');
  process.exit(2);
}

const results = [];
let storeA = null;
let storeA2 = null;
let storeB = null;
let itemA = null;
let itemB = null;

function record(name, status, detail = '') {
  results.push({ name, status, detail });
  console.log(`${status === 'PASS' ? 'PASS' : 'FAIL'}: ${name}${detail ? ` — ${detail}` : ''}`);
}

async function check(name, fn) {
  try {
    await fn();
    record(name, 'PASS');
  } catch (error) {
    record(name, 'FAIL', error?.message || String(error));
    throw error;
  }
}

function makeClient() {
  return createClient(URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function signIn(label, email, password) {
  const client = makeClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  assert.equal(error, null, `${label} sign-in failed: ${error?.message}`);
  assert.ok(data.user?.id, `${label} sign-in returned no user`);
  assert.ok(data.session?.access_token, `${label} sign-in returned no access token`);
  return { client, userId: data.user.id, accessToken: data.session.access_token };
}

async function rawRequest(path, { token, method = 'GET', body, headers = {} } = {}) {
  return fetch(`${URL}${path}`, {
    method,
    headers: {
      apikey: ANON_KEY,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const HELPER_RPCS = ['is_store_owner', 'is_store_member', 'has_store_role'];

function uniqueName(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function main() {
  const anon = makeClient();
  const a = await signIn('User A', A_EMAIL, A_PASSWORD);
  const b = await signIn('User B', B_EMAIL, B_PASSWORD);

  try {
    // ── Fixture creation (as the legitimate owners) ──────────────────────
    const aStoreName = uniqueName('RLS-A');
    const aStoreInsert = await a.client
      .from('stores')
      .insert({ owner_id: a.userId, name: aStoreName })
      .select('*')
      .single();
    assert.equal(aStoreInsert.error, null, `A could not create store: ${aStoreInsert.error?.message}`);
    storeA = aStoreInsert.data;

    const a2Insert = await a.client
      .from('stores')
      .insert({ owner_id: a.userId, name: uniqueName('RLS-A2') })
      .select('*')
      .single();
    assert.equal(a2Insert.error, null, `A could not create second store: ${a2Insert.error?.message}`);
    storeA2 = a2Insert.data;

    const bInsertStore = await b.client
      .from('stores')
      .insert({ owner_id: b.userId, name: uniqueName('RLS-B') })
      .select('*')
      .single();
    assert.equal(bInsertStore.error, null, `B could not create store: ${bInsertStore.error?.message}`);
    storeB = bInsertStore.data;

    const aItem = await a.client
      .from('inventory_items')
      .insert({ store_id: storeA.id, name: uniqueName('RLS-Item-A'), current_stock: 10 })
      .select('*')
      .single();
    assert.equal(aItem.error, null, `A could not create item: ${aItem.error?.message}`);
    itemA = aItem.data;

    const bItem = await b.client
      .from('inventory_items')
      .insert({ store_id: storeB.id, name: uniqueName('RLS-Item-B'), current_stock: 10 })
      .select('*')
      .single();
    assert.equal(bItem.error, null, `B could not create item: ${bItem.error?.message}`);
    itemB = bItem.data;

    // ── User A positive access ────────────────────────────────────────────
    await check('User A can read own store', async () => {
      const { data, error } = await a.client.from('stores').select('id').eq('id', storeA.id);
      assert.equal(error, null, error?.message);
      assert.equal(data.length, 1);
    });

    await check('User A can read own inventory', async () => {
      const { data, error } = await a.client
        .from('inventory_items')
        .select('id')
        .eq('id', itemA.id);
      assert.equal(error, null, error?.message);
      assert.equal(data.length, 1);
    });

    await check('User A can update own inventory', async () => {
      const { data, error } = await a.client
        .from('inventory_items')
        .update({ current_stock: 42 })
        .eq('id', itemA.id)
        .select('current_stock');
      assert.equal(error, null, error?.message);
      assert.equal(data.length, 1);
      assert.equal(data[0].current_stock, 42);
    });

    // ── User B cross-tenant denial ───────────────────────────────────────
    await check('User B cannot read User A store', async () => {
      const { data, error } = await b.client.from('stores').select('id').eq('id', storeA.id);
      assert.equal(error, null, error?.message);
      assert.equal(data.length, 0);
    });

    await check('User B cannot read User A inventory', async () => {
      const { data, error } = await b.client
        .from('inventory_items')
        .select('id')
        .eq('id', itemA.id);
      assert.equal(error, null, error?.message);
      assert.equal(data.length, 0);
    });

    await check('User B cannot update User A inventory', async () => {
      const { data, error } = await b.client
        .from('inventory_items')
        .update({ current_stock: 999 })
        .eq('id', itemA.id)
        .select('id');
      assert.equal(error, null, error?.message);
      assert.equal(data.length, 0);
    });

    await check('User B cannot delete User A inventory', async () => {
      const { data, error } = await b.client
        .from('inventory_items')
        .delete()
        .eq('id', itemA.id)
        .select('id');
      assert.equal(error, null, error?.message);
      assert.equal(data.length, 0);
    });

    await check('User B cannot insert into User A store', async () => {
      const { error } = await b.client
        .from('inventory_items')
        .insert({ store_id: storeA.id, name: uniqueName('RLS-Forged') });
      assert.ok(error, 'cross-tenant INSERT should be rejected');
      assert.match(
        `${error.code} ${error.message}`,
        /42501|row-level security|permission denied/i
      );
    });

    await check('User B cannot modify User A store', async () => {
      const { data, error } = await b.client
        .from('stores')
        .update({ name: 'hijacked' })
        .eq('id', storeA.id)
        .select('id');
      assert.equal(error, null, error?.message);
      assert.equal(data.length, 0);
    });

    // ── Ownership / store_id attacks ─────────────────────────────────────
    await check('User A cannot transfer store ownership', async () => {
      const { error } = await a.client
        .from('stores')
        .update({ owner_id: b.userId })
        .eq('id', storeA.id)
        .select('id');
      assert.ok(error, 'ownership transfer must be rejected');
      assert.match(`${error.code} ${error.message}`, /42501|row-level security/i);
    });

    await check('User A cannot move inventory to another owned store', async () => {
      const { error } = await a.client
        .from('inventory_items')
        .update({ store_id: storeA2.id })
        .eq('id', itemA.id)
        .select('id');
      assert.ok(error, 'store_id reassignment must be rejected');
      assert.match(`${error.code} ${error.message}`, /42501|Security Violation/i);
    });

    // ── Anonymous / signed-out access ────────────────────────────────────
    await check('Anonymous cannot read stores', async () => {
      const { data, error } = await anon.from('stores').select('id').limit(1);
      assert.ok(error || (Array.isArray(data) && data.length === 0));
    });

    await check('Anonymous cannot read inventory', async () => {
      const { data, error } = await anon.from('inventory_items').select('id').limit(1);
      assert.ok(error || (Array.isArray(data) && data.length === 0));
    });

    await check('Signed-out session cannot read protected records', async () => {
      const expired = makeClient();
      const { data, error } = await expired.from('stores').select('id').limit(1);
      assert.ok(error || (Array.isArray(data) && data.length === 0));
    });

    // ── Public RPC surface: private helpers must not resolve ─────────────
    for (const rpcName of HELPER_RPCS) {
      await check(`Authenticated RPC ${rpcName} does not resolve`, async () => {
        const { data, error } = await a.client.rpc(rpcName, {
          target_store_id: storeA.id,
        });
        assert.ok(error, `${rpcName} must not be callable through PostgREST`);
        assert.equal(data, null);
        assert.match(
          `${error.code} ${error.message}`,
          /PGRST202|404|not find|does not exist|permission denied/i
        );
      });
    }

    await check('Anonymous RPC helper does not resolve', async () => {
      const { data, error } = await anon.rpc('is_store_owner', {
        target_store_id: storeA.id,
      });
      assert.ok(error, 'anonymous helper RPC must not resolve');
      assert.equal(data, null);
    });

    await check('PostgREST rejects the non-exposed private schema profile', async () => {
      const response = await rawRequest('/rest/v1/store_members?select=id&limit=1', {
        token: a.accessToken,
        headers: { 'Accept-Profile': 'private' },
      });
      assert.ok(
        [401, 403, 404, 406].includes(response.status),
        `expected the private profile to be rejected, got HTTP ${response.status}`
      );
    });

    await check('Raw RPC endpoints return 404/401/403 for helper names', async () => {
      for (const rpcName of HELPER_RPCS) {
        const response = await rawRequest(`/rest/v1/rpc/${rpcName}`, {
          token: a.accessToken,
          method: 'POST',
          body: { target_store_id: storeA.id },
          headers: { 'Content-Type': 'application/json' },
        });
        assert.ok(
          [401, 403, 404].includes(response.status),
          `${rpcName} returned HTTP ${response.status}`
        );
      }
    });

    await check('PostgREST OpenAPI does not advertise helper RPC paths', async () => {
      const response = await rawRequest('/rest/v1/', {
        token: a.accessToken,
        headers: { Accept: 'application/openapi+json' },
      });
      assert.equal(response.status, 200, `OpenAPI root returned HTTP ${response.status}`);
      const spec = await response.json();
      const paths = Object.keys(spec.paths || {});
      for (const rpcName of HELPER_RPCS) {
        assert.ok(
          !paths.includes(`/rpc/${rpcName}`),
          `OpenAPI advertises /rpc/${rpcName}`
        );
      }
    });

    // ── Optional staff verification ──────────────────────────────────────
    if (STAFF_EMAIL && STAFF_PASSWORD) {
      const staff = await signIn('Staff', STAFF_EMAIL, STAFF_PASSWORD);

      const membership = await a.client
        .from('store_members')
        .insert({ store_id: storeA.id, user_id: staff.userId, role: 'cashier' })
        .select('id')
        .single();
      assert.equal(membership.error, null, `Owner could not add staff: ${membership.error?.message}`);

      await check('Staff can read their store', async () => {
        const { data, error } = await staff.client
          .from('stores')
          .select('id')
          .eq('id', storeA.id);
        assert.equal(error, null, error?.message);
        assert.equal(data.length, 1);
      });

      await check('Staff cannot read an unrelated store', async () => {
        const { data, error } = await staff.client
          .from('stores')
          .select('id')
          .eq('id', storeB.id);
        assert.equal(error, null, error?.message);
        assert.equal(data.length, 0);
      });

      await check('Cashier cannot delete inventory', async () => {
        const { data, error } = await staff.client
          .from('inventory_items')
          .delete()
          .eq('id', itemA.id)
          .select('id');
        assert.equal(error, null, error?.message);
        assert.equal(data.length, 0);
      });
    } else {
      console.log('SKIP: staff verification (RLS_STAFF_EMAIL/PASSWORD not set)');
    }

    // ── Owner cleanup (also proves legitimate DELETE works) ──────────────
    await check('User A can delete own inventory', async () => {
      const { data, error } = await a.client
        .from('inventory_items')
        .delete()
        .eq('id', itemA.id)
        .select('id');
      assert.equal(error, null, error?.message);
      assert.equal(data.length, 1);
      itemA = null;
    });

    await check('User A can delete own stores', async () => {
      const first = await a.client.from('stores').delete().eq('id', storeA.id).select('id');
      assert.equal(first.error, null, first.error?.message);
      assert.equal(first.data.length, 1);
      storeA = null;

      const second = await a.client.from('stores').delete().eq('id', storeA2.id).select('id');
      assert.equal(second.error, null, second.error?.message);
      assert.equal(second.data.length, 1);
      storeA2 = null;
    });

    await check('User B can delete own store', async () => {
      const result = await b.client.from('stores').delete().eq('id', storeB.id).select('id');
      assert.equal(result.error, null, result.error?.message);
      assert.equal(result.data.length, 1);
      storeB = null;
    });
  } finally {
    // Best-effort cleanup so a failed assertion does not leave staging data behind.
    if (itemA) await a.client.from('inventory_items').delete().eq('id', itemA.id);
    if (itemB) await b.client.from('inventory_items').delete().eq('id', itemB.id);
    if (storeA) await a.client.from('stores').delete().eq('id', storeA.id);
    if (storeA2) await a.client.from('stores').delete().eq('id', storeA2.id);
    if (storeB) await b.client.from('stores').delete().eq('id', storeB.id);
  }
}

let exitCode = 0;
try {
  await main();
} catch (error) {
  exitCode = 1;
  console.error(`\nSTAGING VERIFICATION FAILED: ${error?.message || error}`);
}

const passed = results.filter((r) => r.status === 'PASS').length;
const failed = results.filter((r) => r.status === 'FAIL').length;
console.log(`\nSummary: ${passed} passed, ${failed} failed, ${results.length} total`);
process.exit(exitCode);
