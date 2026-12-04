import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Static assertions for Owner Portal access control.
 *
 * Verifies that the POS/Owner Portal surfaces are wired so that:
 * - the primary store owner can switch between POS and Owner Portal from
 *   every main surface (`PosPortalSwitcher`), and
 * - staff (manager/cashier/staff) can use the POS but never open Owner
 *   Portal routes (`OwnerRouteGuard` + strict `isStoreOwner` gating).
 *
 * Authorization itself remains enforced by PostgreSQL RLS; these checks only
 * pin the client-side UX gate in place.
 */

function readProjectFile(...segments) {
  return fs.readFileSync(path.resolve(...segments), 'utf-8');
}

const guardSource = readProjectFile('src/components/OwnerRouteGuard.tsx');
const clientShellSource = readProjectFile('src/components/ClientShell.tsx');
const portalSidebarSource = readProjectFile(
  'src/components/portal/PortalSidebar.tsx'
);
const dashboardSidebarSource = readProjectFile(
  'src/components/dashboard/Sidebar.tsx'
);
const switcherSource = readProjectFile('src/components/PosPortalSwitcher.tsx');
const enSource = readProjectFile('src/locales/en.ts');
const hiSource = readProjectFile('src/locales/hi.ts');

test('OWNER PORTAL ACCESS: OwnerRouteGuard gates portal routes by strict store ownership', () => {
  assert.ok(
    fs.existsSync(path.resolve('src/components/OwnerRouteGuard.tsx')),
    'OwnerRouteGuard.tsx must exist'
  );
  assert.ok(
    guardSource.includes('isStoreOwner(user, currentStore)'),
    'OwnerRouteGuard must decide with isStoreOwner(user, currentStore)'
  );
  assert.ok(
    guardSource.includes("t('nav.ownerPortalOnlyTitle')"),
    'OwnerRouteGuard must render the owner-only title'
  );
  assert.ok(
    guardSource.includes("t('nav.goToPos')"),
    'OwnerRouteGuard must offer a link back to the POS'
  );
  assert.match(
    guardSource,
    /href\s*=\s*"\/"/,
    'OwnerRouteGuard must link to "/" (POS surface)'
  );
  // Staff never auto-redirected; they get the access-denied card instead.
  assert.ok(
    guardSource.includes('No auto-redirect') ||
      guardSource.includes('never auto-redirect'),
    'OwnerRouteGuard must not auto-redirect (static-export redirect loops)'
  );
});

test('OWNER PORTAL ACCESS: ClientShell wraps owner-only portal routes with the guard', () => {
  assert.ok(
    clientShellSource.includes('OwnerRouteGuard'),
    'ClientShell must import and render OwnerRouteGuard'
  );
  for (const route of ['/portal', '/members', '/purchases']) {
    assert.ok(
      clientShellSource.includes(`'${route}'`),
      `ClientShell owner-only route list must include ${route}`
    );
  }
  assert.match(
    clientShellSource,
    /<OwnerRouteGuard>\{children\}<\/OwnerRouteGuard>/,
    'ClientShell must wrap children in <OwnerRouteGuard> for owner-only routes'
  );
});

test('OWNER PORTAL ACCESS: PortalSidebar is owner-strict and offers the POS switcher', () => {
  assert.ok(
    portalSidebarSource.includes('PosPortalSwitcher'),
    'PortalSidebar must import and render PosPortalSwitcher'
  );
  assert.match(
    portalSidebarSource,
    /<PosPortalSwitcher/,
    'PortalSidebar must render the cross-surface pill'
  );
  assert.ok(
    portalSidebarSource.includes('isStoreOwner(user, currentStore)'),
    'PortalSidebar must use the strict isStoreOwner check'
  );
  assert.equal(
    /user\.role === 'manager'/.test(portalSidebarSource),
    false,
    'PortalSidebar must never treat manager as an owner'
  );
  assert.match(
    portalSidebarSource,
    /id:\s*'inventory'[\s\S]{0,400}?storeOwnerOnly:\s*true/,
    'PortalSidebar inventory (/portal) item must be storeOwnerOnly'
  );
  assert.match(
    portalSidebarSource,
    /id:\s*'purchases'[\s\S]{0,400}?storeOwnerOnly:\s*true/,
    'PortalSidebar purchases item must be storeOwnerOnly'
  );
});

test('OWNER PORTAL ACCESS: POS desktop sidebar is owner-strict with portal switcher', () => {
  assert.ok(
    dashboardSidebarSource.includes('PosPortalSwitcher'),
    'dashboard Sidebar must import PosPortalSwitcher'
  );
  assert.match(
    dashboardSidebarSource,
    /<PosPortalSwitcher/,
    'dashboard Sidebar must render the cross-surface pill'
  );
  assert.ok(
    dashboardSidebarSource.includes('isStoreOwner(user, currentStore)'),
    'dashboard Sidebar must use the strict isStoreOwner check'
  );
  assert.match(
    dashboardSidebarSource,
    /id:\s*'purchases'[\s\S]{0,400}?storeOwnerOnly:\s*true/,
    'dashboard Sidebar purchases item must be storeOwnerOnly'
  );
  assert.match(
    dashboardSidebarSource,
    /id:\s*'owner-portal'[\s\S]{0,400}?storeOwnerOnly:\s*true/,
    'dashboard Sidebar owner-portal item must stay storeOwnerOnly'
  );
  assert.match(
    dashboardSidebarSource,
    /id:\s*'members'[\s\S]{0,400}?storeOwnerOnly:\s*true/,
    'dashboard Sidebar members item must stay storeOwnerOnly'
  );
});

test('OWNER PORTAL ACCESS: PosPortalSwitcher stays owner-only', () => {
  assert.ok(
    switcherSource.includes('isStoreOwner'),
    'PosPortalSwitcher must keep the owner-only isStoreOwner gate'
  );
  assert.match(
    switcherSource,
    /isStoreOwner\(user,\s*currentStore\)/,
    'PosPortalSwitcher must decide with isStoreOwner(user, currentStore)'
  );
});

test('OWNER PORTAL ACCESS: locales carry the staff/owner-gate strings in EN and HI', () => {
  const requiredKeys = [
    'ownerPortalOnlyTitle',
    'ownerPortalOnlyBody',
    'goToPos',
    'staffWorkspace',
    'staffBadge',
  ];
  for (const key of requiredKeys) {
    assert.ok(
      enSource.includes(`${key}:`),
      `en.ts nav block must define ${key}`
    );
    assert.ok(
      hiSource.includes(`${key}:`),
      `hi.ts nav block must define ${key}`
    );
  }
  // Hindi strings must be real Devanagari, not placeholders.
  assert.match(hiSource, /staffWorkspace:\s*'[^']*[\u0900-\u097F]/);
  assert.match(hiSource, /ownerPortalOnlyTitle:\s*'[^']*[\u0900-\u097F]/);
  assert.match(hiSource, /goToPos:\s*'[^']*[\u0900-\u097F]/);
});

test('OWNER PORTAL ACCESS: mobile cockpit offers owner-only shortcuts only to the owner', () => {
  const cockpitSource = readProjectFile(
    'src/components/mobile/MobileHomeCockpit.tsx'
  );
  assert.match(
    cockpitSource,
    /const isOwner = isStoreOwner\(user, currentStore\)/,
    'mobile cockpit must derive isOwner from isStoreOwner(user, currentStore)'
  );
  assert.doesNotMatch(
    cockpitSource,
    /canManageMembers/,
    'mobile cockpit must not keep the ambiguous canManageMembers alias'
  );
  // The /purchases tile and the Recent Bills "/portal" link are owner-only
  // routes; a staff tap would otherwise land on the access-denied card.
  assert.match(
    cockpitSource,
    /\{isOwner && \(\s*<button[\s\S]{0,600}?router\.push\('\/purchases'\)/,
    'mobile cockpit /purchases tile must be owner-gated'
  );
  assert.match(
    cockpitSource,
    /\{isOwner && \(\s*<button[\s\S]{0,500}?router\.push\('\/portal'\)/,
    'mobile cockpit Recent Bills /portal link must be owner-gated'
  );
});
