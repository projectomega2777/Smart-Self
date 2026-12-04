import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const srcDir = path.resolve('src');

function readFile(relPath) {
  return fs.readFileSync(path.join(srcDir, relPath), 'utf8');
}

function fileExists(relPath) {
  return fs.existsSync(path.join(srcDir, relPath));
}

// Test 1: /join page exists and calls getMyInvitations and acceptInvitation
test('MEMBER JOIN FLOW: /join page exists and uses MemberService correctly', () => {
  const joinPage = readFile('app/join/page.tsx');
  assert.ok(fileExists('app/join/page.tsx'), 'src/app/join/page.tsx should exist');
  assert.match(joinPage, /MemberService\.getMyInvitations\(\)/, 'join page should call getMyInvitations');
  assert.match(joinPage, /MemberService\.acceptInvitation\(/, 'join page should call acceptInvitation');
  assert.match(joinPage, /router\.replace\(['"]\/['"]\)/, 'join page should redirect to / on accept');
  assert.match(
    joinPage,
    /\/auth\?next=%2Fjoin/,
    'join page should send unauthenticated users to /auth?next=/join'
  );
  assert.match(joinPage, /!isAuthenticated/, 'join page should check isAuthenticated');
});

// Test 2: auth/page.tsx no longer contains hard '/onboarding' route after signup
test('MEMBER JOIN FLOW: auth/page.tsx does not redirect to /onboarding after signup', () => {
  const authPage = readFile('app/auth/page.tsx');
  // Should not have the old onboarding redirect pattern
  assert.doesNotMatch(authPage, /onboardingPath.*encodeURIComponent.*onboarding/, 'should not have onboarding redirect after signup');
  // Should redirect to /join instead
  assert.match(authPage, /router\.replace\('\/join'\)/, 'should redirect to /join after signup with session');
});

// Test 3: AuthContext.tsx references readPersistedSessionUserId and compares to cached profile id
test('MEMBER JOIN FLOW: AuthContext uses readPersistedSessionUserId for identity verification', () => {
  const authContext = readFile('context/AuthContext.tsx');
  assert.match(authContext, /readPersistedSessionUserId/, 'AuthContext should import readPersistedSessionUserId');
  // Compare can be either order: persistedUserId === cachedProfile?.id OR cachedProfile?.id === persistedUserId
  assert.match(authContext, /(readPersistedSessionUserId\(\)[\s\S]*?cachedProfile\?\.id|cachedProfile\?\.id[\s\S]*?readPersistedSessionUserId\(\))/, 'AuthContext should compare persisted user ID with cached profile ID');
  assert.match(authContext, /StorageService\.clearSessionCaches\(\)/, 'AuthContext should clear caches on identity mismatch');
  assert.match(authContext, /mutationQueue\.clearQueue\(\)/, 'AuthContext should clear mutation queue on identity mismatch');
  assert.doesNotMatch(
    authContext,
    /!persistedUserId\s*\|\|/,
    'identity check must fail closed when the token subject cannot be read'
  );
  assert.match(
    authContext,
    /has_resolved_store/,
    'cached profile restore must use the persisted has_resolved_store flag'
  );
});

// Test 3b: owner can share a usable invite message
test('MEMBER JOIN FLOW: owner can share an invite message with the join link', () => {
  const members = readFile('components/members/MemberManagement.tsx');
  assert.match(members, /shareInviteMessage/, 'owner UI should build the share message');
  assert.match(members, /navigator\.clipboard/, 'owner UI should copy the invite message');
  assert.match(members, /inviteRequiresSignup/, 'owner UI should explain that an invite does not create a login');
});

// Test 4: PortalSidebar.tsx contains /join nav entry
test('MEMBER JOIN FLOW: PortalSidebar has /join nav entry for non-store-owners', () => {
  const sidebar = readFile('components/portal/PortalSidebar.tsx');
  assert.match(sidebar, /href: '\/join'/, 'PortalSidebar should have /join nav item');
  assert.match(sidebar, /nonStoreOwnerOnly/, 'join nav item should be nonStoreOwnerOnly');
  assert.match(sidebar, /showBadge.*!hasResolvedStore/, 'join nav item should show badge when no resolved store');
});

// Test 5: src/ contains no service_role string
test('MEMBER JOIN FLOW: no service_role key in client code', () => {
  function checkDir(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== 'node_modules') {
          checkDir(fullPath);
        }
      } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
        const content = fs.readFileSync(fullPath, 'utf8');
        // Allow service_role in comments or type definitions only
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (line.includes('service_role') && !line.trim().startsWith('//') && !line.includes('service_role_key')) {
            // Check if it's in a comment
            if (!line.includes('/*') && !line.includes('*/')) {
              throw new Error(`service_role found in ${fullPath}:${i + 1}: ${line.trim()}`);
            }
          }
        }
      }
    }
  }
  checkDir(srcDir);
  assert.ok(true, 'No service_role strings found in client source');
});

// Test 6: en.ts and hi.ts export the same set of new join/resend keys
test('MEMBER JOIN FLOW: en.ts and hi.ts have matching new localization keys', () => {
  const enContent = readFile('locales/en.ts');
  const hiContent = readFile('locales/hi.ts');

  // Extract all keys from both files
  function extractKeys(content) {
    const keys = new Set();
    const lines = content.split('\n');
    let inObject = false;
    let braceDepth = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      // Match key: value patterns
      const match = trimmed.match(/^([a-zA-Z][a-zA-Z0-9]*):/);
      if (match) {
        keys.add(match[1]);
      }
    }
    return keys;
  }

  const enKeys = extractKeys(enContent);
  const hiKeys = extractKeys(hiContent);

  // New keys that should exist in both
  const requiredKeys = [
    'resendConfirmation',
    'confirmationResent',
    'switchAccount',
    'joinTeamPrompt',
    'shareInvite',
    'shareInviteMessage',
    'shareInviteCopied',
    'inviteRequiresSignup',
    'loadingInvitations',
    'joinStore',
    'pendingInvitationsTitle',
    'pendingInvitationsBody',
  ];

  for (const key of requiredKeys) {
    assert.ok(enKeys.has(key), `en.ts missing key: ${key}`);
    assert.ok(hiKeys.has(key), `hi.ts missing key: ${key}`);
  }
});