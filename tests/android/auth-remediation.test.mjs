import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const WORKSPACE = process.cwd();

function read(relativePath) {
  return readFileSync(join(WORKSPACE, relativePath), 'utf8');
}

test('AUTH: real Supabase authentication is wired', () => {
  const authContext = read('src/context/AuthContext.tsx');

  assert.match(authContext, /signInWithPassword/, 'email/password must use Supabase');
  assert.match(authContext, /signInWithOAuth/, 'Google must use Supabase OAuth');
  assert.match(authContext, /provider:\s*['"]google['"]/, 'Google provider must be selected');
  assert.match(authContext, /\/auth\/callback/, 'OAuth must redirect to the callback route');
  assert.match(authContext, /getSession/, 'session restoration must use getSession');
  assert.match(authContext, /onAuthStateChange/, 'session changes must be observed');
  assert.match(authContext, /signOut/, 'logout must use Supabase signOut');
});

test('AUTH: demo login and hardcoded demo identities are removed', () => {
  const files = [
    'src/context/AuthContext.tsx',
    'src/app/auth/page.tsx',
    'src/lib/storage.ts',
    'src/lib/sample-data.ts',
    'src/lib/types.ts',
  ];

  for (const file of files) {
    const content = read(file);
    assert.doesNotMatch(content, /DEMO_USER/, `${file} must not use DEMO_USER`);
    assert.doesNotMatch(
      content,
      /ramesh\.kirana@gmail\.com/,
      `${file} must not contain the demo email`
    );
    assert.doesNotMatch(content, /DEMO_OTP/, `${file} must not contain a demo OTP`);
    assert.doesNotMatch(content, /loginWithGoogle/, `${file} must not use fake Google login`);
    assert.doesNotMatch(content, /loginWithPhone/, `${file} must not use fake phone login`);
  }

  const authContext = read('src/context/AuthContext.tsx');
  assert.doesNotMatch(
    authContext,
    /usr-\$\{Date\.now\(\)\}/,
    'auth must never fabricate a local user id'
  );
});

test('AUTH: email validation, password visibility toggle and errors are present', () => {
  const authPage = read('src/app/auth/page.tsx');

  assert.match(authPage, /emailPattern/, 'email format must be validated');
  assert.match(authPage, /showPassword/, 'password visibility state is required');
  assert.match(authPage, /type=\{showPassword \? 'text' : 'password'\}/);
  assert.match(authPage, /EyeOff/, 'password hide control is required');
  assert.match(authPage, /Eye/, 'password show control is required');
  assert.match(authPage, /authError/, 'authentication errors must be displayed');
  assert.match(authPage, /role="alert"/, 'errors must be announced accessibly');
});

test('AUTH: protected routes are guarded client-side', () => {
  const gatePath = join(WORKSPACE, 'src/components/AuthGate.tsx');
  assert.ok(existsSync(gatePath), 'AuthGate.tsx must exist');

  const shell = read('src/components/ClientShell.tsx');
  assert.match(shell, /AuthGate/, 'ClientShell must wrap page content in AuthGate');

  const gate = read('src/components/AuthGate.tsx');
  assert.match(gate, /isAuthenticated/, 'gate must check the authenticated user');
  assert.match(gate, /router\.replace/, 'gate must redirect unauthenticated users');
  assert.match(gate, /\/auth\?next=/, 'gate must preserve the requested route');
});

test('AUTH: session lifecycle, expiry handling and role derivation are fail-closed', () => {
  const authContext = read('src/context/AuthContext.tsx');
  const supabaseClient = read('src/lib/supabase.ts');
  const callback = read('src/app/auth/callback/page.tsx');

  assert.match(supabaseClient, /persistSession:\s*true/);
  assert.match(supabaseClient, /autoRefreshToken:\s*true/);
  assert.match(supabaseClient, /detectSessionInUrl:\s*true/);
  assert.match(supabaseClient, /flowType:\s*'pkce'/);

  assert.match(authContext, /isLoading/);
  assert.match(authContext, /setUser\(null\)/);
  assert.match(authContext, /scope:\s*'local'/);
  assert.match(authContext, /role:\s*profile\.role/);
  assert.match(authContext, /role:\s*'staff'/);
  assert.doesNotMatch(
    authContext,
    /user_metadata\??\.role/,
    'roles must never be read from client-controlled user metadata'
  );

  assert.match(callback, /getSession/);
  assert.match(callback, /onAuthStateChange/);
  assert.match(callback, /No Supabase session was returned/);
});

test('AUTH: no service-role key or demo fallback in auth sources', () => {
  const files = [
    'src/context/AuthContext.tsx',
    'src/app/auth/page.tsx',
    'src/app/auth/callback/page.tsx',
    'src/lib/supabase.ts',
    'src/components/AuthGate.tsx',
  ];

  for (const file of files) {
    const content = read(file);
    assert.doesNotMatch(content, /service_role/i, `${file} must not reference service_role`);
    assert.doesNotMatch(content, /SERVICE_ROLE/i, `${file} must not reference SERVICE_ROLE`);
  }
});
