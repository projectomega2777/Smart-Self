import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AuthSessionTimeoutError,
  hasPersistedSupabaseSession,
  isDefinitiveAuthFailure,
  isSupabaseAuthTokenKey,
  safeInternalNextPath,
  shouldAttemptSessionRecovery,
  withAuthTimeout,
} from '../../src/lib/auth-session.ts';

function createStorage(entries) {
  const map = new Map(Object.entries(entries));
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return [...map.keys()][index] ?? null;
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
  };
}

test('AUTH SESSION: Supabase token keys are recognised without catching unrelated keys', () => {
  assert.equal(isSupabaseAuthTokenKey('sb-upnyfzqdrbshmewceuyj-auth-token'), true);
  assert.equal(isSupabaseAuthTokenKey('sb-project-ref-auth-token.0'), true);
  assert.equal(isSupabaseAuthTokenKey('sb-project-ref-auth-token.12'), true);
  assert.equal(isSupabaseAuthTokenKey('smart_self_language_preference'), false);
  assert.equal(isSupabaseAuthTokenKey('auth-token'), false);
  assert.equal(isSupabaseAuthTokenKey('sb-project-ref-auth-token-extra'), false);
});

test('AUTH SESSION: a persisted session survives slow or failed validation', () => {
  const valid = createStorage({
    'sb-project-auth-token': JSON.stringify({
      access_token: 'access',
      refresh_token: 'refresh',
    }),
  });
  assert.equal(hasPersistedSupabaseSession(valid), true);

  const chunked = createStorage({
    'sb-project-auth-token.0': '{"access_token":"access"',
  });
  assert.equal(hasPersistedSupabaseSession(chunked), true);

  const empty = createStorage({
    'sb-project-auth-token': JSON.stringify({
      access_token: '',
      refresh_token: '',
    }),
  });
  assert.equal(hasPersistedSupabaseSession(empty), false);

  assert.equal(hasPersistedSupabaseSession(null), false);
});

test('AUTH SESSION: only confirmed expiry is treated as a definitive failure', () => {
  assert.equal(
    isDefinitiveAuthFailure(new Error('Invalid Refresh Token: Refresh Token Not Found')),
    true
  );
  assert.equal(isDefinitiveAuthFailure(new Error('Auth session missing!')), true);
  assert.equal(isDefinitiveAuthFailure(new Error('JWT is invalid')), true);

  assert.equal(isDefinitiveAuthFailure(new Error('Failed to fetch')), false);
  assert.equal(isDefinitiveAuthFailure(new Error('network request failed')), false);
  assert.equal(isDefinitiveAuthFailure(new Error('Request timed out')), false);
  assert.equal(isDefinitiveAuthFailure(new Error('The operation was aborted')), false);
  assert.equal(isDefinitiveAuthFailure(null), false);
});

test('AUTH SESSION: persisted token plus transient error requests recovery', () => {
  assert.equal(
    shouldAttemptSessionRecovery(true, new Error('Failed to fetch')),
    true
  );
  assert.equal(
    shouldAttemptSessionRecovery(true, new Error('timed out')),
    true
  );
  assert.equal(
    shouldAttemptSessionRecovery(true, new Error('Invalid Refresh Token')),
    false
  );
  assert.equal(shouldAttemptSessionRecovery(false, new Error('Failed to fetch')), false);
});

test('AUTH SESSION: timeout helper distinguishes resolution from timeout', async () => {
  assert.equal(await withAuthTimeout(Promise.resolve('ok'), 100), 'ok');

  await assert.rejects(
    () => withAuthTimeout(new Promise(() => {}), 10),
    (error) => {
      assert.ok(error instanceof AuthSessionTimeoutError);
      assert.match(error.message, /timed out/i);
      return true;
    }
  );
});

test('AUTH SESSION: post-login redirects stay inside the application', () => {
  assert.equal(safeInternalNextPath(null), '/');
  assert.equal(safeInternalNextPath('/'), '/');
  assert.equal(safeInternalNextPath('/members'), '/members');
  assert.equal(safeInternalNextPath('/portal?tab=orders'), '/portal?tab=orders');

  assert.equal(safeInternalNextPath('https://evil.example'), '/');
  assert.equal(safeInternalNextPath('//evil.example'), '/');
  assert.equal(safeInternalNextPath('/\\evil.example'), '/');
  assert.equal(safeInternalNextPath('/auth'), '/');
  assert.equal(safeInternalNextPath('/auth/callback'), '/');
  assert.equal(safeInternalNextPath('/auth?next=%2Fmembers'), '/');
  assert.equal(safeInternalNextPath('/portal\u0000'), '/');
});
