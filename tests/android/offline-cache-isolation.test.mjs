/**
 * offline-cache-isolation.test.mjs
 *
 * Verifies Phase 4.5 application & offline security remediations:
 * - MutationQueue cross-user replay prevention
 * - StorageService.clearSessionCaches() wipes user/store caches while preserving device_id
 * - isStoreOwner() fails closed when store.owner_id is missing
 * - SalesService.getOrCreateDeviceId() & getCachedOfflineTicket() scoping
 */

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'test-anon-key';

function installMockWindow() {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    get length() {
      return store.size;
    },
    key: (idx) => Array.from(store.keys())[idx] ?? null,
  };
  globalThis.window = {
    localStorage: storage,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  globalThis.localStorage = storage;
  return store;
}

test('OFFLINE SECURITY: StorageService.clearSessionCaches clears tenant caches but preserves device_id', async () => {
  const store = installMockWindow();
  const { StorageService } = await import('../../src/lib/storage.ts');

  store.set('kirana_assist_items', JSON.stringify([{ id: 'item-1' }]));
  store.set('kirana_assist_sales', JSON.stringify([{ id: 'sale-1' }]));
  store.set('kirana_assist_stores', JSON.stringify([{ id: 'store-1' }]));
  store.set('kirana_assist_current_store_id', 'store-1');
  store.set('kirana_assist_offline_ticket', JSON.stringify({ ticket_nonce: 'tkt_123' }));
  store.set('kirana_assist_device_id', 'dev_stable_123');

  StorageService.clearSessionCaches();

  assert.equal(store.has('kirana_assist_items'), false);
  assert.equal(store.has('kirana_assist_sales'), false);
  assert.equal(store.has('kirana_assist_stores'), false);
  assert.equal(store.has('kirana_assist_current_store_id'), false);
  assert.equal(store.has('kirana_assist_offline_ticket'), false);
  assert.equal(store.get('kirana_assist_device_id'), 'dev_stable_123');
});

test('OFFLINE SECURITY: MutationQueue binds userId/storeId and clearQueue empties persisted mutations', async () => {
  const store = installMockWindow();
  const { mutationQueue } = await import('../../src/lib/mutation-queue.ts');

  mutationQueue.setActiveUser('user-a-uuid');
  const mutId = mutationQueue.enqueue('RPC', 'post_sale_atomic', {
    p_store_id: 'store-a-uuid',
    p_sale_id: 'sale-1-uuid',
    p_idempotency_key: 'idem-1-uuid',
  });

  assert.ok(mutId);
  const rawQueue = JSON.parse(store.get('kirana_assist_mutation_queue'));
  assert.equal(rawQueue.length, 1);
  assert.equal(rawQueue[0].userId, 'user-a-uuid');
  assert.equal(rawQueue[0].storeId, 'store-a-uuid');

  mutationQueue.setActiveUser(null);
  mutationQueue.clearQueue();
  assert.equal(store.has('kirana_assist_mutation_queue'), false);
});

test('CLIENT AUTH: isStoreOwner fails closed when store.owner_id is missing', async () => {
  const { isStoreOwner } = await import('../../src/lib/member-permissions.ts');

  const ownerUser = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Owner',
    phone: '',
    role: 'owner',
    store_id: '44444444-4444-4444-8444-444444444444',
  };

  assert.equal(
    isStoreOwner(ownerUser, {
      id: 'store-branch-1',
      name: 'Demo Branch',
      owner_name: 'Owner',
      phone: '',
    }),
    false
  );
});

test('OFFLINE TICKET CACHE: SalesService.getCachedOfflineTicket enforces store_id, device_id, and expiry', async () => {
  const store = installMockWindow();
  const { SalesService } = await import('../../src/lib/sales-service.ts');

  const deviceId = SalesService.getOrCreateDeviceId();
  assert.ok(deviceId.startsWith('dev_'));

  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const past = new Date(Date.now() - 60 * 1000).toISOString();

  store.set('kirana_assist_offline_ticket', JSON.stringify({
    store_id: 'store-a',
    device_id: deviceId,
    ticket_nonce: 'tkt_abc',
    signature: 'sig_abc',
    valid_until: future,
  }));

  assert.ok(SalesService.getCachedOfflineTicket('store-a'));
  assert.equal(SalesService.getCachedOfflineTicket('store-b'), null);

  // Expired ticket is rejected and evicted
  store.set('kirana_assist_offline_ticket', JSON.stringify({
    store_id: 'store-a',
    device_id: deviceId,
    ticket_nonce: 'tkt_exp',
    signature: 'sig_exp',
    valid_until: past,
  }));
  assert.equal(SalesService.getCachedOfflineTicket('store-a'), null);
  assert.equal(store.has('kirana_assist_offline_ticket'), false);
});

test('VER-03: StorageService.clearSessionCaches clears pricing_policies, procurement, and dynamic per-store keys', async () => {
  const store = installMockWindow();
  const { StorageService } = await import('../../src/lib/storage.ts');

  store.set('kirana_assist_pricing_policies', JSON.stringify([{ store_id: 'store-1' }]));
  store.set('kirana_assist_grns', JSON.stringify([{ id: 'grn-1' }]));
  store.set('kirana_assist_stock_movements', JSON.stringify([{ id: 'mv-1' }]));
  store.set('kirana_assist_purchase_orders', JSON.stringify([{ id: 'po-1' }]));
  store.set('kirana_assist_suppliers', JSON.stringify([{ id: 'sup-1' }]));
  store.set('kirana_returns_store-1', JSON.stringify([{ id: 'ret-1' }]));
  store.set('kirana_invoices_store-1', JSON.stringify([{ id: 'inv-1' }]));
  store.set('kirana_payments_store-1', JSON.stringify([{ id: 'pay-1' }]));
  store.set('kirana_assist_purchase_returns_store-1', JSON.stringify([{ id: 'ret-1' }]));
  store.set('kirana_assist_purchase_invoices_store-1', JSON.stringify([{ id: 'inv-1' }]));
  store.set('kirana_assist_purchase_payments_store-1', JSON.stringify([{ id: 'pay-1' }]));
  store.set('kirana_assist_device_id', 'dev_keep_me');

  StorageService.clearSessionCaches();

  for (const k of [
    'kirana_assist_pricing_policies',
    'kirana_assist_grns',
    'kirana_assist_stock_movements',
    'kirana_assist_purchase_orders',
    'kirana_assist_suppliers',
    'kirana_returns_store-1',
    'kirana_invoices_store-1',
    'kirana_payments_store-1',
    'kirana_assist_purchase_returns_store-1',
    'kirana_assist_purchase_invoices_store-1',
    'kirana_assist_purchase_payments_store-1',
  ]) {
    assert.equal(store.has(k), false, `Expected ${k} to be cleared`);
  }
  assert.equal(store.get('kirana_assist_device_id'), 'dev_keep_me');
});

test('VER-08: MutationQueue.processQueue rejects cross-user and cross-store mutations without calling RPC', async () => {
  const store = installMockWindow();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';

  const { setSupabaseInstance } = await import('../../src/lib/supabase.ts');
  const { mutationQueue } = await import('../../src/lib/mutation-queue.ts');

  let rpcCalls = 0;
  setSupabaseInstance({
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'user-b' } } } }),
    },
    rpc: async () => {
      rpcCalls += 1;
      return { data: { status: 'success' }, error: null };
    },
  });

  mutationQueue.clearQueue();
  mutationQueue.setActiveUser('user-a');
  mutationQueue.setActiveStore('store-a');
  mutationQueue.enqueue('RPC', 'post_sale_atomic', {
    p_store_id: 'store-a',
    p_sale_id: 'sale-xuser',
  });

  // Switch active user to user-b and flush: cross-user mutation must fail with 42501 and never hit rpc()
  mutationQueue.setActiveUser('user-b');
  await mutationQueue.processQueue();

  assert.equal(rpcCalls, 0);
  let q = JSON.parse(store.get('kirana_assist_mutation_queue'));
  assert.equal(q[0].status, 'FAILED');
  assert.match(q[0].lastError, /different or unauthenticated user/i);

  // Now test cross-store rejection for same user
  mutationQueue.clearQueue();
  mutationQueue.setActiveUser('user-b');
  mutationQueue.setActiveStore('store-a');
  mutationQueue.enqueue('RPC', 'post_sale_atomic', {
    p_store_id: 'store-a',
    p_sale_id: 'sale-xstore',
  });

  mutationQueue.setActiveStore('store-b');
  await mutationQueue.processQueue();

  assert.equal(rpcCalls, 0);
  q = JSON.parse(store.get('kirana_assist_mutation_queue'));
  assert.equal(q[0].status, 'FAILED');
  assert.match(q[0].lastError, /different store/i);

  mutationQueue.clearQueue();
  setSupabaseInstance(null);
});

test('VER-01 & VER-02: GrnService & PurchaseReturnService reject permanent RPC errors without direct stock_movements fallback', async () => {
  const store = installMockWindow();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';

  const { setSupabaseInstance } = await import('../../src/lib/supabase.ts');
  const { mutationQueue } = await import('../../src/lib/mutation-queue.ts');
  const { GrnService } = await import('../../src/lib/grn-service.ts');
  const { PurchaseReturnService } = await import('../../src/lib/purchase-return-service.ts');

  let directMovementInserts = 0;
  const mockFrom = (table) => ({
    select: () => ({
      eq: () => ({ order: async () => ({ data: [], error: null }) }),
    }),
    update: () => ({
      eq: () => Promise.resolve({ error: null }),
    }),
    insert: async () => {
      if (table === 'stock_movements') directMovementInserts += 1;
      return { error: null };
    },
  });

  setSupabaseInstance({
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'user-a' } } } }),
    },
    from: mockFrom,
    rpc: async () => ({
      data: null,
      error: { code: '42501', message: 'Security Violation: unauthorized' },
    }),
  });

  mutationQueue.setActiveUser('user-a');
  mutationQueue.setActiveStore('store-a');

  // VER-02: recordManualStockMovement never performs direct stock_movements INSERT or queue
  mutationQueue.clearQueue();
  await GrnService.recordManualStockMovement('store-a', 'item-1', 5, 'Manual test', 'user-a');
  assert.equal(directMovementInserts, 0);
  assert.equal(store.has('kirana_assist_mutation_queue'), false);

  // VER-01: PurchaseReturnService permanent RPC error throws and never enqueues stock_movements INSERT
  store.set('kirana_assist_items', JSON.stringify([{
    id: 'item-1',
    store_id: 'store-a',
    name: 'Rice',
    category: 'Grains',
    unit: 'kg',
    base_unit: 'g',
    current_stock: 10,
    current_stock_base: 10000,
    stock_unit_factor: 1000,
    min_stock_threshold: 1,
    cost_price: 50,
    selling_price: 60,
    quantity_version: 1,
  }]));

  const returnInput = {
    store_id: 'store-a',
    supplier_id: 'sup-1',
    return_number: 'RET-TEST-001',
    created_by: 'user-a',
  };
  const returnItems = [{
    inventory_item_id: 'item-1',
    product_name: 'Rice',
    quantity: 1,
    unit_price: 50,
    unit: 'kg',
    reason: 'damaged',
  }];

  await assert.rejects(
    PurchaseReturnService.createReturn(returnInput, returnItems),
    /You do not have permission/
  );
  assert.equal(directMovementInserts, 0);
  assert.equal(store.has('kirana_assist_mutation_queue'), false);

  // VER-01: Transient network error in PurchaseReturnService enqueues atomic RPC (not direct stock_movements INSERT)
  setSupabaseInstance({
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-a' } } } }) },
    from: mockFrom,
    rpc: async () => {
      throw new Error('fetch failed');
    },
  });

  await PurchaseReturnService.createReturn(returnInput, returnItems);
  const queued = JSON.parse(store.get('kirana_assist_mutation_queue'));
  assert.equal(queued.length, 1);
  assert.equal(queued[0].type, 'RPC');
  assert.equal(queued[0].table, 'post_purchase_return_atomic');

  mutationQueue.clearQueue();
  setSupabaseInstance(null);
});
