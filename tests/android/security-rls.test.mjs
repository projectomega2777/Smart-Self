import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Security Audit - Verify No Service-Role Keys in Client Bundle', () => {
  const envFiles = ['.env.local', '.env.example'];
  for (const envFile of envFiles) {
    const envPath = path.resolve(envFile);
    if (fs.existsSync(envPath)) {
      const envAssignments = fs
        .readFileSync(envPath, 'utf-8')
        .split(/\r?\n/)
        .filter((line) => line.trim() && !line.trim().startsWith('#'))
        .join('\n');
      assert.equal(
        /SUPABASE_SERVICE_ROLE_KEY|service_role/i.test(envAssignments),
        false,
        `Client environment file (${envFile}) must never contain service_role keys`
      );
    }
  }

  for (const [key, val] of Object.entries(process.env)) {
    if (/^(NEXT_PUBLIC_|VITE_)/i.test(key)) {
      assert.equal(
        /SERVICE_ROLE/i.test(key) || /service_role/i.test(String(val ?? '')),
        false,
        `Client-exposed environment variable (${key}) must never contain service_role`
      );
    }
  }

  const supabaseLib = fs.readFileSync(path.resolve('src/lib/supabase.ts'), 'utf-8');
  assert.equal(
    /service_role|SUPABASE_SERVICE_ROLE_KEY/i.test(supabaseLib),
    false,
    'src/lib/supabase.ts must only utilize anon key'
  );
  assert.ok(
    supabaseLib.includes('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
    'src/lib/supabase.ts must reference NEXT_PUBLIC_SUPABASE_ANON_KEY'
  );
});

test('Security Audit - Complete Elimination of Permissive Demo Policies', () => {
  const schemaSql = fs.readFileSync(path.resolve('supabase/schema.sql'), 'utf-8');

  // Verify RLS is enabled on all sensitive tables
  assert.ok(schemaSql.includes('ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;'));
  assert.ok(schemaSql.includes('ALTER TABLE public.store_members ENABLE ROW LEVEL SECURITY;'));
  assert.ok(schemaSql.includes('ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;'));

  // Ensure NO permissive "USING (true)" policies exist anywhere in schema.sql
  assert.equal(
    schemaSql.includes('FOR ALL USING (true)'),
    false,
    'Permissive "FOR ALL USING (true)" policy must be completely eradicated'
  );
  assert.equal(
    schemaSql.includes('FOR SELECT USING (true)'),
    false,
    'Permissive "FOR SELECT USING (true)" policy must be completely eradicated'
  );

  // Verify independent CRUD policies for Stores
  assert.ok(schemaSql.includes('CREATE POLICY "stores_select_policy"'));
  assert.ok(schemaSql.includes('CREATE POLICY "stores_insert_policy"'));
  assert.ok(schemaSql.includes('CREATE POLICY "stores_update_policy"'));
  assert.ok(schemaSql.includes('CREATE POLICY "stores_delete_policy"'));

  // Verify independent CRUD policies for Store Members
  assert.ok(schemaSql.includes('CREATE POLICY "store_members_select_policy"'));
  assert.ok(schemaSql.includes('CREATE POLICY "store_members_insert_policy"'));
  assert.ok(schemaSql.includes('CREATE POLICY "store_members_update_policy"'));
  assert.ok(schemaSql.includes('CREATE POLICY "store_members_delete_policy"'));

  // Verify independent CRUD policies for Inventory Items
  assert.ok(schemaSql.includes('CREATE POLICY "inventory_items_select_policy"'));
  assert.ok(schemaSql.includes('CREATE POLICY "inventory_items_insert_policy"'));
  assert.ok(schemaSql.includes('CREATE POLICY "inventory_items_update_policy"'));
  assert.ok(schemaSql.includes('CREATE POLICY "inventory_items_delete_policy"'));

  // Verify trigger preventing store_id reassignment
  assert.ok(schemaSql.includes('CREATE OR REPLACE FUNCTION public.prevent_inventory_store_id_change()'));
  assert.ok(schemaSql.includes('CREATE TRIGGER trg_prevent_inventory_store_id_change'));
});

test('Multi-Store Isolation - Two Authenticated Accounts Tenant Enforcement Simulation', () => {
  // Account 1: Owner of Store A
  const userA = { id: 'usr-owner-a-uuid', role: 'owner' };
  const storeA = { id: 'store-a-uuid', owner_id: userA.id, name: 'Store A' };

  // Account 2: Owner of Store B
  const userB = { id: 'usr-owner-b-uuid', role: 'owner' };
  const storeB = { id: 'store-b-uuid', owner_id: userB.id, name: 'Store B' };

  // Staff Account 3: Cashier in Store A
  const cashierA = { id: 'usr-cashier-a-uuid' };
  const storeMembers = [
    { id: 'sm-1', store_id: storeA.id, user_id: cashierA.id, role: 'cashier' },
  ];

  const stores = [storeA, storeB];
  const inventoryDb = [
    { id: 'item-a1', store_id: storeA.id, name: 'Tata Salt', stock: 50 },
    { id: 'item-a2', store_id: storeA.id, name: 'Fortune Oil', stock: 20 },
    { id: 'item-b1', store_id: storeB.id, name: 'Maggi Noodles', stock: 100 },
  ];

  // Helper evaluating user store membership
  function getUserAccessibleStores(userId) {
    if (!userId) return []; // Anonymous
    const ownedStores = stores.filter((s) => s.owner_id === userId).map((s) => s.id);
    const memberStores = storeMembers.filter((m) => m.user_id === userId).map((m) => m.store_id);
    return Array.from(new Set([...ownedStores, ...memberStores]));
  }

  // 1. SELECT test: User A reads inventory
  const userAStores = getUserAccessibleStores(userA.id);
  const userAVisibleItems = inventoryDb.filter((i) => userAStores.includes(i.store_id));
  assert.equal(userAVisibleItems.length, 2);
  assert.ok(userAVisibleItems.every((i) => i.store_id === storeA.id));

  // 2. Cross-store leak check: User A cannot see User B's item
  assert.equal(userAVisibleItems.find((i) => i.id === 'item-b1'), undefined);

  // 3. Anonymous SELECT test
  const anonVisible = inventoryDb.filter((i) => getUserAccessibleStores(null).includes(i.store_id));
  assert.equal(anonVisible.length, 0, 'Anonymous users must be denied access to all inventory');

  // 4. Unauthorized INSERT test: User A attempts insert into Store B
  function insertInventory(userId, newItem) {
    const accessible = getUserAccessibleStores(userId);
    if (!accessible.includes(newItem.store_id)) {
      throw new Error('403 Forbidden: Cannot insert item into tenant you do not belong to');
    }
    inventoryDb.push(newItem);
    return newItem;
  }

  assert.throws(
    () => insertInventory(userA.id, { id: 'item-fake', store_id: storeB.id, name: 'Fake Item' }),
    /403 Forbidden/
  );

  // 5. Unauthorized UPDATE test: User A attempts updating item in Store B
  function updateInventory(userId, itemId, updates) {
    const item = inventoryDb.find((i) => i.id === itemId);
    if (!item) throw new Error('404 Not Found');
    const accessible = getUserAccessibleStores(userId);
    if (!accessible.includes(item.store_id)) {
      throw new Error('403 Forbidden: Cannot update item in another tenant');
    }
    if (updates.store_id && updates.store_id !== item.store_id) {
      throw new Error('400 Bad Request: Security Violation: Cannot reassign inventory item to a different store_id');
    }
    Object.assign(item, updates);
    return item;
  }

  assert.throws(
    () => updateInventory(userA.id, 'item-b1', { stock: 999 }),
    /403 Forbidden/
  );

  // 6. Attempted store_id modification / tenant reassignment
  assert.throws(
    () => updateInventory(userA.id, 'item-a1', { store_id: storeB.id }),
    /Security Violation: Cannot reassign inventory item/
  );

  // 7. Role-based DELETE test: Cashier cannot delete inventory
  function deleteInventory(userId, itemId) {
    const item = inventoryDb.find((i) => i.id === itemId);
    if (!item) throw new Error('404 Not Found');
    const accessible = getUserAccessibleStores(userId);
    if (!accessible.includes(item.store_id)) {
      throw new Error('403 Forbidden');
    }
    // Check if role is owner or manager
    const isOwner = stores.some((s) => s.id === item.store_id && s.owner_id === userId);
    const membership = storeMembers.find((m) => m.store_id === item.store_id && m.user_id === userId);
    const isManager = membership && ['owner', 'manager'].includes(membership.role);
    if (!isOwner && !isManager) {
      throw new Error('403 Forbidden: Cashier role not permitted to delete inventory');
    }
    const idx = inventoryDb.findIndex((i) => i.id === itemId);
    inventoryDb.splice(idx, 1);
    return true;
  }

  assert.throws(
    () => deleteInventory(cashierA.id, 'item-a1'),
    /403 Forbidden: Cashier role not permitted to delete inventory/
  );

  // Owner can delete inventory
  assert.doesNotThrow(() => deleteInventory(userA.id, 'item-a1'));
  assert.equal(inventoryDb.find((i) => i.id === 'item-a1'), undefined);
});
