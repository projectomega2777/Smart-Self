import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { en } from '../../src/locales/en.ts';
import { hi } from '../../src/locales/hi.ts';

const WORKSPACE = process.cwd();

function read(relativePath) {
  return readFileSync(join(WORKSPACE, relativePath), 'utf8');
}

function flattenKeys(value, prefix = '') {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return child && typeof child === 'object'
      ? flattenKeys(child, path)
      : [path];
  });
}

function referencedTranslationKeys(files) {
  const keys = new Set();
  for (const file of files) {
    const content = read(file);
    for (const match of content.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) {
      keys.add(match[1]);
    }
  }
  return [...keys];
}

test('MEMBERS: dedicated route and portal navigation are wired', () => {
  assert.ok(existsSync(join(WORKSPACE, 'src/app/members/page.tsx')));
  assert.ok(
    existsSync(join(WORKSPACE, 'src/components/members/MemberManagement.tsx'))
  );

  const page = read('src/app/members/page.tsx');
  assert.match(page, /MemberManagement/);
  assert.match(page, /currentStore=\{currentStore\}/);
  assert.match(page, /currentUser=\{user\}/);

  const sidebar = read('src/components/dashboard/Sidebar.tsx');
  assert.match(sidebar, /id:\s*'members'[\s\S]*?action:\s*\(\)\s*=>\s*router\.push\('\/members'\)/);
  assert.match(sidebar, /id:\s*'members'[\s\S]*?ownerOnly:\s*true/);
  assert.match(sidebar, /id:\s*'members'[\s\S]*?storeOwnerOnly:\s*true/);
  assert.match(
    sidebar,
    /const isOwner = isStoreOwner\(user, currentStore\)/
  );
  assert.doesNotMatch(sidebar, /user\.role === 'manager'/);
  assert.match(
    sidebar,
    /if\s*\(item\.ownerOnly\s*&&\s*!isOwner\)\s*\{\s*return\s+null;\s*\}/
  );

  const portal = read('src/app/portal/page.tsx');
  assert.match(portal, /href="\/members"/);
  assert.match(portal, /isStoreOwner\(user,\s*currentStore\)/);

  const shell = read('src/components/ClientShell.tsx');
  assert.match(shell, /pathname\.startsWith\('\/portal'\)[\s\S]*?pathname\.startsWith\('\/members'\)/);
});

test('MEMBERS: Settings no longer renders member controls', () => {
  const settings = read('src/app/settings/page.tsx');
  assert.doesNotMatch(settings, /MemberManagement/);
  assert.doesNotMatch(settings, /components\/settings\/MemberManagement/);
  assert.ok(
    !existsSync(join(WORKSPACE, 'src/components/settings/MemberManagement.tsx')),
    'the retired member component must be removed'
  );

  // Settings still owns store configuration, preferences and account controls.
  assert.match(settings, /ThemeSelector/);
  assert.match(settings, /sectionStore/);
  assert.match(settings, /sectionAccount/);
});

test('MEMBERS: UI exposes search, filters, invitations, roles and confirmation', () => {
  const ui = read('src/components/members/MemberManagement.tsx');

  assert.match(ui, /filterMembers\(/, 'search/filter helper must be used');
  assert.match(ui, /roleFilter/);
  assert.match(ui, /statusFilter/);
  assert.match(ui, /searchPlaceholder/);

  assert.match(ui, /MemberService\.getMemberDirectory/, 'members must come from the cloud');
  assert.match(ui, /MemberService\.inviteMember/, 'invitations must use the RPC service');
  assert.match(ui, /MemberService\.updateMemberRole/);
  assert.match(ui, /MemberService\.removeMember/);
  assert.match(ui, /MemberService\.getMyInvitations/);
  assert.match(ui, /MemberService\.acceptInvitation/);
  assert.match(ui, /MemberService\.cancelInvitation/);

  assert.match(ui, /ConfirmDialog/, 'removal must be confirmed');
  assert.match(ui, /confirmRemove/);
  assert.match(ui, /ownerOnlyTitle/, 'non-owners need an access-denied view');
  assert.match(ui, /canManageMembers/);
  assert.match(ui, /memberRemovalDenial/);
  assert.match(ui, /memberRoleChangeDenial/);

  for (const role of ['owner', 'manager', 'cashier', 'staff']) {
    assert.ok(en.members[role], `missing role label: ${role}`);
    assert.ok(hi.members[role], `missing Hindi role label: ${role}`);
  }
});

test('MEMBERS: member service is remote-first and fails closed', () => {
  const service = read('src/lib/member-service.ts');

  assert.match(service, /from\('store_members'\)/);
  assert.match(service, /from\('store_invitations'\)/);
  assert.match(service, /rpc\(\s*'invite_store_member_by_email'/);
  assert.match(service, /rpc\(\s*'accept_store_invitation'/);
  assert.match(service, /rpc\(\s*'my_store_invitations'/);
  assert.match(service, /rpc\(\s*'revoke_store_invitation'/);
  assert.match(service, /canManageMembers/);
  assert.match(service, /isStoreOwner/);

  // No fabricated roster, offline membership writes or privileged credentials.
  assert.doesNotMatch(service, /localStorage/i);
  assert.doesNotMatch(service, /mutation-queue/i);
  assert.doesNotMatch(service, /service_role/i);
  assert.doesNotMatch(service, /SUPABASE_SERVICE/i);
  assert.doesNotMatch(service, /SUPABASE_SECRET/i);

  // A successful PostgREST write with zero returned rows means RLS filtered
  // the row; that must be reported as forbidden, never as success.
  assert.match(
    service,
    /!\s*Array\.isArray\(data\)\s*\|\|\s*data\.length\s*===\s*0/
  );

  const ui = read('src/components/members/MemberManagement.tsx');
  assert.doesNotMatch(ui, /service_role/i);
  assert.doesNotMatch(ui, /SUPABASE_SERVICE/i);
  assert.doesNotMatch(ui, /SUPABASE_SECRET/i);
});

test('AUTH: session recovery never redirects on an indeterminate check', () => {
  const authContext = read('src/context/AuthContext.tsx');
  const gate = read('src/components/AuthGate.tsx');

  assert.match(authContext, /hasPersistedSupabaseSession/);
  assert.match(authContext, /isDefinitiveAuthFailure/);
  assert.match(authContext, /withAuthTimeout/);
  assert.match(authContext, /refreshSession/);
  assert.match(authContext, /isSessionRecoveryRequired/);
  assert.match(authContext, /sessionExpired/);
  assert.match(authContext, /scope:\s*'local'/);

  assert.match(gate, /isSessionRecoveryRequired/);
  assert.match(gate, /sessionExpired/);
  assert.match(gate, /reason\s*=\s*sessionExpired\s*\?\s*'&reason=expired'\s*:\s*''/);
  assert.match(
    gate,
    /if\s*\(isPublic\s*\|\|\s*isLoading\s*\|\|\s*isSessionRecoveryRequired\)\s*return;/
  );
});

test('LOCALIZATION: English and Hindi auth/member dictionaries stay in parity', () => {
  assert.deepEqual(
    Object.keys(en.members).sort(),
    Object.keys(hi.members).sort(),
    'members dictionary parity'
  );
  assert.deepEqual(
    Object.keys(en.auth).sort(),
    Object.keys(hi.auth).sort(),
    'auth dictionary parity'
  );

  const enKeys = new Set(flattenKeys(en));
  const hiKeys = new Set(flattenKeys(hi));

  const files = [
    'src/components/AuthGate.tsx',
    'src/app/auth/page.tsx',
    'src/app/members/page.tsx',
    'src/components/members/MemberManagement.tsx',
  ];

  for (const key of referencedTranslationKeys(files)) {
    if (!key.startsWith('auth.') && !key.startsWith('members.')) continue;
    assert.ok(enKeys.has(key), `missing English translation key: ${key}`);
    assert.ok(hiKeys.has(key), `missing Hindi translation key: ${key}`);
  }

  for (const key of ['members.notConfigured', 'members.permissionDenied', 'members.networkError', 'members.migrationRequiredBody']) {
    assert.ok(enKeys.has(key), `missing error key: ${key}`);
    assert.ok(hiKeys.has(key), `missing Hindi error key: ${key}`);
  }
});
