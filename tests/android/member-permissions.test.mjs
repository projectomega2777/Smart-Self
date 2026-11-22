import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canManageMembers,
  filterMembers,
  invitationDisplayStatus,
  isStoreOwner,
  isUuid,
  memberRemovalDenial,
  memberRoleChangeDenial,
  normalizeMemberRole,
  resolveMemberStoreId,
} from '../../src/lib/member-permissions.ts';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const MANAGER_ID = '22222222-2222-4222-8222-222222222222';
const STAFF_ID = '33333333-3333-4333-8333-333333333333';
const STORE_UUID = '44444444-4444-4444-8444-444444444444';

function makeUser(overrides = {}) {
  return {
    id: OWNER_ID,
    name: 'Owner',
    phone: '',
    email: 'owner@example.com',
    role: 'owner',
    auth_provider: 'email',
    store_id: STORE_UUID,
    ...overrides,
  };
}

function makeStore(overrides = {}) {
  return {
    id: STORE_UUID,
    owner_id: OWNER_ID,
    name: 'Store',
    branch_code: 'BR-01',
    branch_name: 'Main',
    owner_name: 'Owner',
    phone: '+910000000000',
    ...overrides,
  };
}

function makeMember(overrides = {}) {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    store_id: STORE_UUID,
    user_id: MANAGER_ID,
    role: 'manager',
    created_at: '2026-01-01T00:00:00.000Z',
    name: 'Manager',
    email: 'manager@example.com',
    status: 'active',
    ...overrides,
  };
}

test('MEMBER PERMISSIONS: UUID validation rejects local demo store ids', () => {
  assert.equal(isUuid(STORE_UUID), true);
  assert.equal(isUuid('store-branch-1'), false);
  assert.equal(isUuid(''), false);
  assert.equal(isUuid(null), false);
});

test('MEMBER PERMISSIONS: member store falls back to the account store UUID', () => {
  const user = makeUser();
  assert.equal(
    resolveMemberStoreId(makeStore({ id: STORE_UUID }), user),
    STORE_UUID
  );
  assert.equal(
    resolveMemberStoreId(makeStore({ id: 'store-branch-1' }), user),
    STORE_UUID
  );
  assert.equal(
    resolveMemberStoreId(makeStore({ id: 'store-branch-1' }), makeUser({ store_id: 'store-branch-2' })),
    null
  );
  assert.equal(resolveMemberStoreId(null, user), STORE_UUID);
});

test('MEMBER PERMISSIONS: only the primary owner may manage members', () => {
  const store = makeStore();
  assert.equal(isStoreOwner(makeUser(), store), true);
  assert.equal(canManageMembers(makeUser(), store), true);

  assert.equal(isStoreOwner(makeUser({ role: 'manager' }), store), false);
  assert.equal(canManageMembers(makeUser({ role: 'manager' }), store), false);

  assert.equal(
    isStoreOwner(makeUser(), makeStore({ owner_id: MANAGER_ID })),
    false,
    'a stale owner label must not grant another tenant'
  );
  assert.equal(isStoreOwner(null, store), false);
  assert.equal(isStoreOwner(makeUser(), null), false);
});

test('MEMBER PERMISSIONS: roles are normalised to a least-privilege value', () => {
  assert.equal(normalizeMemberRole('owner'), 'owner');
  assert.equal(normalizeMemberRole('manager'), 'manager');
  assert.equal(normalizeMemberRole('cashier'), 'cashier');
  assert.equal(normalizeMemberRole('staff'), 'staff');
  assert.equal(normalizeMemberRole('superadmin'), 'staff');
  assert.equal(normalizeMemberRole(null), 'staff');
});

test('MEMBER PERMISSIONS: role changes cannot demote the owner or self', () => {
  const user = makeUser();
  const store = makeStore();
  const manager = makeMember();

  assert.equal(
    memberRoleChangeDenial(user, store, manager, 'cashier', OWNER_ID),
    null
  );
  assert.equal(
    memberRoleChangeDenial(user, store, manager, 'superadmin', OWNER_ID),
    'invalid_role'
  );
  assert.equal(
    memberRoleChangeDenial(user, store, manager, 'cashier', MANAGER_ID),
    'primary_owner'
  );
  assert.equal(
    memberRoleChangeDenial(user, store, manager, 'owner', null),
    null,
    'an owner may promote a co-owner label; the primary owner guard still applies'
  );
  assert.equal(
    memberRoleChangeDenial(user, store, makeMember({ role: 'owner' }), 'manager', null),
    'primary_owner'
  );
  assert.equal(
    memberRoleChangeDenial(user, store, makeMember({ user_id: OWNER_ID }), 'manager', null),
    'self'
  );
  assert.equal(
    memberRoleChangeDenial(
      makeUser({ role: 'manager' }),
      store,
      manager,
      'cashier',
      OWNER_ID
    ),
    'not_owner'
  );
});

test('MEMBER PERMISSIONS: removal cannot target the owner or self', () => {
  const user = makeUser();
  const store = makeStore();
  const manager = makeMember();

  assert.equal(memberRemovalDenial(user, store, manager, OWNER_ID), null);
  assert.equal(
    memberRemovalDenial(user, store, manager, MANAGER_ID),
    'primary_owner'
  );
  assert.equal(
    memberRemovalDenial(user, store, makeMember({ user_id: OWNER_ID }), null),
    'self'
  );
  assert.equal(
    memberRemovalDenial(user, store, makeMember({ role: 'owner' }), null),
    'primary_owner'
  );
  assert.equal(
    memberRemovalDenial(
      makeUser({ role: 'cashier', id: STAFF_ID }),
      store,
      manager,
      OWNER_ID
    ),
    'not_owner'
  );
});

test('MEMBER PERMISSIONS: search and filters are case-insensitive', () => {
  const members = [
    makeMember(),
    makeMember({
      id: '66666666-6666-4666-8666-666666666666',
      user_id: STAFF_ID,
      role: 'cashier',
      name: 'Asha Sharma',
      email: 'asha@example.com',
      status: 'invited',
    }),
  ];

  assert.equal(filterMembers(members, 'asha', 'all').length, 1);
  assert.equal(filterMembers(members, 'MANAGER@EXAMPLE.COM', 'all').length, 1);
  assert.equal(filterMembers(members, '', 'cashier').length, 1);
  assert.equal(filterMembers(members, '', 'owner').length, 0);
  assert.equal(filterMembers(members, 'missing', 'all').length, 0);
});

test('MEMBER PERMISSIONS: expired invitations are displayed as expired', () => {
  const now = Date.parse('2026-11-16T12:00:00.000Z');
  const invitation = {
    id: '77777777-7777-4777-8777-777777777777',
    store_id: STORE_UUID,
    email: 'invitee@example.com',
    role: 'cashier',
    created_at: '2026-11-10T12:00:00.000Z',
    expires_at: '2026-11-17T12:00:00.000Z',
    status: 'pending',
  };

  assert.equal(invitationDisplayStatus(invitation, now), 'pending');
  assert.equal(
    invitationDisplayStatus(
      { ...invitation, expires_at: '2026-11-15T12:00:00.000Z' },
      now
    ),
    'expired'
  );
  assert.equal(
    invitationDisplayStatus({ ...invitation, status: 'revoked' }, now),
    'revoked'
  );
});
