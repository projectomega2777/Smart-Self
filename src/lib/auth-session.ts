/**
 * Session restoration helpers.
 *
 * Supabase persists the current session in localStorage under a key such as
 * `sb-<project-ref>-auth-token`. A slow network or a transient `getSession()`
 * failure must never be treated as a sign-out: doing that forces a valid user
 * back to `/auth`. These helpers let the auth provider distinguish
 *
 *   – a confirmed empty/expired session, and
 *   – an indeterminate result that should be retried or surfaced as a
 *     recoverable error instead of a redirect.
 */

export const AUTH_SESSION_TIMEOUT_MS = 8000;

/**
 * The small subset of the Storage API used by the helpers. Keeping this
 * structural makes the recovery logic testable without a browser.
 */
export interface BrowserStorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
}

/** `sb-<ref>-auth-token` and the `.0`, `.1` chunks used by large sessions. */
const SUPABASE_AUTH_TOKEN_KEY = /^sb-[a-z0-9-]+-auth-token(?:\.\d+)?$/i;

const DEFINITIVE_AUTH_FAILURES = [
  'invalid refresh token',
  'refresh token not found',
  'refresh_token_not_found',
  'session not found',
  'session_not_found',
  'auth session missing',
  'invalid grant',
  'token has been revoked',
  'user not found',
  'jwt is invalid',
];

const TRANSIENT_AUTH_FAILURES = [
  'failed to fetch',
  'fetch failed',
  'networkerror',
  'network request failed',
  'network error',
  'load failed',
  'timeout',
  'timed out',
  'econnrefused',
  'econnreset',
  'enotfound',
  'offline',
  'aborted',
  'temporarily unavailable',
];

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message || '';
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const candidate = error as { message?: unknown; details?: unknown };
    if (typeof candidate.message === 'string') return candidate.message;
    if (typeof candidate.details === 'string') return candidate.details;
  }
  return '';
}

export function isSupabaseAuthTokenKey(key: string): boolean {
  return SUPABASE_AUTH_TOKEN_KEY.test(key);
}

/**
 * Returns the browser's localStorage when it is actually available. Safari
 * private mode and embedded webviews can throw on property access.
 */
export function getBrowserStorage(): BrowserStorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * True when Supabase has a persisted token. This is evidence that the user
 * was signed in before, so an inconclusive session check must not redirect.
 */
export function hasPersistedSupabaseSession(
  storage: BrowserStorageLike | null = getBrowserStorage()
): boolean {
  if (!storage) return false;

  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key || !isSupabaseAuthTokenKey(key)) continue;

      const raw = storage.getItem(key);
      if (!raw || raw === 'null' || raw === '{}' || raw === '[]') continue;

      try {
        const parsed = JSON.parse(raw) as Record<string, unknown> | null;
        const hasAccessToken =
          typeof parsed?.access_token === 'string' &&
          parsed.access_token.trim() !== '';
        const hasRefreshToken =
          typeof parsed?.refresh_token === 'string' &&
          parsed.refresh_token.trim() !== '';
        if (parsed && typeof parsed === 'object' && (hasAccessToken || hasRefreshToken)) {
          return true;
        }
      } catch {
        // A chunked session segment is not valid JSON on its own. Its
        // presence still proves that a session was persisted.
        if (/\.0$/i.test(key)) return true;
      }
    }
  } catch {
    return false;
  }

  return false;
}

/**
 * True only when Supabase stated that the refresh token/session no longer
 * exists. Network failures and timeouts deliberately return false.
 */
export function isDefinitiveAuthFailure(error: unknown): boolean {
  const message = errorText(error).toLowerCase();
  if (!message) return false;
  if (TRANSIENT_AUTH_FAILURES.some((pattern) => message.includes(pattern))) {
    return false;
  }
  return DEFINITIVE_AUTH_FAILURES.some((pattern) => message.includes(pattern));
}

/**
 * A persisted session plus a non-definitive error means the session may still
 * be valid. The caller should retry instead of emitting a synthetic sign-out.
 */
export function shouldAttemptSessionRecovery(
  persistedSession: boolean,
  error?: unknown
): boolean {
  return persistedSession && !isDefinitiveAuthFailure(error);
}

export class AuthSessionTimeoutError extends Error {
  constructor(message = 'Session check timed out') {
    super(message);
    this.name = 'AuthSessionTimeoutError';
  }
}

/**
 * Bounds a Supabase auth call without ever resolving it as `{ session: null }`.
 * Callers can therefore tell a timeout apart from a real empty session.
 */
export function withAuthTimeout<T>(
  promise: PromiseLike<T>,
  timeoutMs = AUTH_SESSION_TIMEOUT_MS
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AuthSessionTimeoutError());
    }, timeoutMs);

    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/**
 * Only same-origin application paths are accepted as post-login destinations.
 * `/auth` is rejected to avoid redirect loops.
 */
export function safeInternalNextPath(
  candidate: string | null | undefined,
  fallback = '/'
): string {
  if (!candidate) return fallback;
  if (!candidate.startsWith('/') || candidate.startsWith('//')) {
    return fallback;
  }
  // Browsers normalise backslashes to slashes for special schemes, so
  // `/\evil.example` would otherwise become a protocol-relative redirect.
  if (candidate.includes('\\') || /[\u0000-\u001f\u007f]/.test(candidate)) {
    return fallback;
  }
  const candidatePath = candidate.split(/[?#]/, 1)[0];
  if (candidatePath === '/auth' || candidatePath.startsWith('/auth/')) {
    return fallback;
  }
  return candidate;
}
