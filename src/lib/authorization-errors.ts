/**
 * Authorization-error classification for the offline mutation queue.
 *
 * RLS/JWT failures are permanent for the current session. Retrying them with
 * exponential backoff only delays the inevitable and can create a retry storm
 * against Supabase. The queue keeps the mutation (and the local cache) intact
 * but marks it FAILED so it can be reviewed or retried after the user signs in
 * with an account that is authorized for the record's store.
 */
export interface AuthorizationErrorLike {
  code?: unknown;
  status?: unknown;
  message?: unknown;
}

export function isPermanentAuthorizationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;

  const candidate = error as AuthorizationErrorLike;
  const code = String(candidate.code ?? '');
  const status = String(candidate.status ?? '');
  const message = String(candidate.message ?? '');

  // PostgREST surfaces HTTP 401/403; PostgreSQL uses SQLSTATE 42501 for
  // RLS violations and permission-denied errors.
  if (status === '401' || status === '403') return true;
  if (code === '42501' || code === 'PGRST301' || code === 'PGRST302') return true;

  return /row-level security|permission denied|not authenticated|jwt expired|invalid jwt|no api key/i.test(
    message
  );
}
