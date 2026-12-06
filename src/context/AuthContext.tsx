'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Session, User as SupabaseUser } from '@supabase/supabase-js';
import { Store, User, UserRole } from '@/lib/types';
import { StorageService } from '@/lib/storage';
import { STORE_BRANCHES } from '@/lib/sample-data';
import { syncEngine } from '@/lib/sync-engine';
import { mutationQueue } from '@/lib/mutation-queue';
import { getSupabase, isGoogleOAuthEnabled } from '@/lib/supabase';
import {
  AuthSessionTimeoutError,
  getAuthRedirectUrl,
  getBrowserStorage,
  hasPersistedSupabaseSession,
  isDefinitiveAuthFailure,
  readPersistedSessionUserId,
  withAuthTimeout,
} from '@/lib/auth-session';

interface AuthContextType {
  user: User | null;
  currentStore: Store;
  stores: Store[];
  isAuthenticated: boolean;
  isLoading: boolean;
  /**
   * True when the session check was inconclusive (timeout/network) but a
   * persisted token exists. The gate must show a retry state, not a login
   * redirect.
   */
  isSessionRecoveryRequired: boolean;
  /** True only after Supabase confirmed that the session is gone/expired. */
  sessionExpired: boolean;
  /** True when we are rendering from a cached profile without live Supabase confirmation. */
  isOfflineSession: boolean;
  /** True when the authenticated user has a resolved store (owned store or active membership). */
  hasResolvedStore: boolean;
  signInWithEmail: (email: string, password: string) => Promise<{ hasResolvedStore: boolean }>;
  signUpWithEmail: (
    email: string,
    password: string,
    fullName?: string
  ) => Promise<{ needsEmailConfirmation: boolean; hasResolvedStore: boolean }>;
  signInWithGoogle: (nextPath?: string) => Promise<void>;
  sendPhoneVerificationOtp: (phoneE164: string) => Promise<void>;
  verifyPhoneOtp: (phoneE164: string, token: string) => Promise<void>;
  completeOnboarding: (input: {
    fullName: string;
    storeName: string;
    phone: string;
    address?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  switchStore: (storeId: string) => void;
  updateStoreProfile: (store: Store) => void;
  refreshSession: () => Promise<void>;
  resendConfirmationEmail: (email: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const VALID_ROLES: UserRole[] = ['owner', 'manager', 'cashier', 'staff'];

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function getAuthProvider(authUser: SupabaseUser): User['auth_provider'] {
  const provider = readString(authUser.app_metadata?.provider);
  if (provider === 'google') return 'google';
  if (provider === 'phone') return 'phone';
  return 'email';
}

/**
 * The UI role is informational only. Authorization is always enforced by
 * PostgreSQL RLS using auth.uid(); this lookup never grants permissions.
 * It reads the user's own store_members row (or stores.owner_id) so the
 * displayed role is derived from database state, not client input.
 */
async function loadAuthoritativeProfile(authUser: SupabaseUser): Promise<{
  role: UserRole;
  storeId?: string;
  hasStore: boolean;
}> {
  const supabase = getSupabase();
  if (!supabase) return { role: 'staff', hasStore: false };

  // Ownership takes precedence over a membership row. A primary owner may have
  // a legacy/missing store_members row, and a stale membership label must never
  // downgrade the authority derived from stores.owner_id.
  try {
    const { data: ownedStore, error } = await withAuthTimeout(
      supabase
        .from('stores')
        .select('id')
        .eq('owner_id', authUser.id)
        .limit(1)
        .maybeSingle(),
      4000
    );

    if (!error && ownedStore?.id) {
      return { role: 'owner', storeId: ownedStore.id as string, hasStore: true };
    }
  } catch {
    // Ignore profile-enrichment failures; RLS still protects every request.
  }

  try {
    const { data: membership, error } = await withAuthTimeout(
      supabase
        .from('store_members')
        .select('store_id, role')
        .eq('user_id', authUser.id)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle(),
      4000
    );

    if (
      !error &&
      membership &&
      VALID_ROLES.includes(membership.role as UserRole)
    ) {
      return {
        role: membership.role as UserRole,
        storeId: membership.store_id as string,
        hasStore: true,
      };
    }
  } catch {
    // A missing/legacy store_members table must not block authentication.
    // Fall through to the least-privilege default.
  }

  return { role: 'staff', hasStore: false };
}

async function mapSupabaseUser(
  authUser: SupabaseUser,
  fallbackStoreId: string
): Promise<{ user: User; hasResolvedStore: boolean }> {
  const profile = await loadAuthoritativeProfile(authUser);
  const metadata = authUser.user_metadata || {};
  const email = authUser.email || undefined;
  const name =
    readString(metadata.full_name) ||
    readString(metadata.name) ||
    readString(metadata.display_name) ||
    (email ? email.split('@')[0] : 'Store User');
  const avatar =
    readString(metadata.avatar_url) || readString(metadata.picture);

  const user: User = {
    id: authUser.id,
    name,
    phone: authUser.phone || '',
    email,
    role: profile.role,
    avatar,
    auth_provider: getAuthProvider(authUser),
    store_id: profile.storeId || fallbackStoreId,
  };

  return { user, hasResolvedStore: profile.hasStore };
}

function toAuthErrorMessage(error: unknown): string {
  const message =
    error instanceof Error ? error.message : String(error ?? '');
  const normalized = message.toLowerCase();

  if (
    normalized.includes('invalid login credentials') ||
    normalized.includes('invalid credentials') ||
    normalized.includes('user not found')
  ) {
    return 'Invalid email or password.';
  }
  if (normalized.includes('email not confirmed')) {
    return 'Your email address has not been confirmed. Check your inbox before signing in.';
  }
  if (
    normalized.includes('too many requests') ||
    normalized.includes('rate limit')
  ) {
    return 'Too many sign-in attempts. Please wait a moment and try again.';
  }
  if (
    normalized.includes('provider is not enabled') ||
    normalized.includes('unsupported provider')
  ) {
    return 'Google sign-in is not enabled for this Supabase project. Ask the project administrator to enable the Google provider.';
  }
  if (
    normalized.includes('failed to fetch') ||
    normalized.includes('networkerror') ||
    normalized.includes('network request failed')
  ) {
    return 'Unable to reach Supabase. Check your internet connection and try again.';
  }
  if (normalized.includes('signup is disabled')) {
    return 'Account creation is disabled. Contact the store owner.';
  }
  if (normalized.includes('password should be at least')) {
    return 'Password must be at least 6 characters.';
  }
  if (normalized.includes('new password should be different')) {
    return 'New password must be different from your current password.';
  }
  if (normalized.includes('expired') || normalized.includes('invalid token')) {
    return 'This verification link has expired or is invalid. Please request a new one.';
  }

  if (process.env.NODE_ENV === 'production') {
    return 'Authentication failed. Please try again.';
  }

  return message.trim() || 'Authentication failed. Please try again.';
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [stores, setStores] = useState<Store[]>(STORE_BRANCHES);
  const [currentStore, setCurrentStore] = useState<Store>(STORE_BRANCHES[0]);
  const [hasResolvedStore, setHasResolvedStore] = useState(false);

  const currentStoreIdRef = useRef(currentStore.id);
  const currentUserIdRef = useRef<string | null>(null);
  const authRequestIdRef = useRef(0);
  const hadAuthenticatedSessionRef = useRef(false);
  const manualSignOutRef = useRef(false);
  const [isSessionRecoveryRequired, setIsSessionRecoveryRequired] =
    useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [isOfflineSession, setIsOfflineSession] = useState(false);

  useEffect(() => {
    currentStoreIdRef.current = currentStore.id;
  }, [currentStore.id]);

  // Local store/branch context is intentionally independent of authentication.
  // It is local-first UI state; authorization for cloud rows comes from RLS.
  useEffect(() => {
    const loadedStores = StorageService.getStores();
    setStores(loadedStores);

    StorageService.getStore().then((st) => {
      setCurrentStore(st);
    });

    const unsubscribe = syncEngine.subscribe((payload) => {
      if (payload.type === 'STORE_SWITCHED' && payload.storeId) {
        const found = loadedStores.find((s) => s.id === payload.storeId);
        if (found) setCurrentStore(found);
      }
    });

    return () => unsubscribe();
  }, []);

  const applySession = useCallback(async (nextSession: Session | null) => {
    const requestId = ++authRequestIdRef.current;

    const authUser = nextSession?.user;
    if (!authUser) {
      currentUserIdRef.current = null;
      mutationQueue.setActiveUser(null);
      mutationQueue.setActiveStore(null);
      // A signed-out/expired session must not leave a profile behind for the
      // next offline cold boot to restore.
      StorageService.setCachedAuthUser(null);
      setUser(null);
      setHasResolvedStore(false);
      setIsLoading(false);
      setIsOfflineSession(false);
      return { user: null, hasResolvedStore: false };
    }

    // Clear tenant caches & queue if an implicit account switch occurs without explicit logout
    if (currentUserIdRef.current && currentUserIdRef.current !== authUser.id) {
      mutationQueue.clearQueue();
      StorageService.clearSessionCaches();
    }
    mutationQueue.setActiveUser(authUser.id);

    // Avoid a full-screen loading flash on token refresh for the same user.
    const isSameUser = currentUserIdRef.current === authUser.id;
    if (!isSameUser) setIsLoading(true);

    // A real session was returned. Clear any earlier recovery/expiry notice.
    hadAuthenticatedSessionRef.current = true;
    setIsSessionRecoveryRequired(false);
    setSessionExpired(false);
    setIsOfflineSession(false);

    try {
      const isOnline = typeof navigator !== 'undefined' && navigator.onLine === true;
      const { user: mappedUser, hasResolvedStore } = await mapSupabaseUser(
        authUser,
        currentStoreIdRef.current
      );
      if (requestId !== authRequestIdRef.current) return { user: null, hasResolvedStore: false };
      currentUserIdRef.current = mappedUser.id;
      mutationQueue.setActiveStore(mappedUser.store_id || null);
      setUser(mappedUser);
      setHasResolvedStore(hasResolvedStore);

      // Persist cached profile snapshot for offline-first restore (non-secret fields only)
      StorageService.setCachedAuthUser(mappedUser, hasResolvedStore);

      // Sync cloud store metadata so currentStore uses the real Supabase UUID and owner_id
      // instead of local demo fixtures (e.g. 'store-branch-1').
      // Skip network lookups when offline — use cached profile's role/store when ids match.
      const supabase = getSupabase();
      if (supabase && mappedUser.store_id && isOnline) {
        try {
          const { data: cloudStores, error: storesErr } = await withAuthTimeout(
            supabase
              .from('stores')
              .select('id, name, owner_name, phone, owner_id, address, created_at')
              .order('created_at', { ascending: true }),
            4000
          );
          if (!storesErr && Array.isArray(cloudStores) && cloudStores.length > 0) {
            const typedStores: Store[] = cloudStores.map((row: Record<string, unknown>) => ({
              id: String(row.id),
              name: String(row.name ?? 'My Store'),
              owner_name: String(row.owner_name ?? mappedUser.name),
              phone: String(row.phone ?? ''),
              owner_id: typeof row.owner_id === 'string' ? row.owner_id : undefined,
              gstin: typeof row.gstin === 'string' ? row.gstin : undefined,
              address: typeof row.address === 'string' ? row.address : undefined,
              branch_code: typeof row.branch_code === 'string' ? row.branch_code : '',
              branch_name: typeof row.branch_name === 'string' ? row.branch_name : '',
              created_at: typeof row.created_at === 'string' ? row.created_at : undefined,
            }));
            setStores(typedStores);
            StorageService.setStores(typedStores);
            const activeValid = typedStores.find((s) => s.id === currentStoreIdRef.current);
            const preferred =
              activeValid ||
              typedStores.find((s) => s.id === mappedUser.store_id) ||
              typedStores[0];
            if (preferred) {
              setCurrentStore(preferred);
              StorageService.setCurrentStoreId(preferred.id);
              mutationQueue.setActiveStore(preferred.id);
            }
          }
        } catch {
          // Offline or transient error: keep existing local store state.
        }
      } else if (!isOnline && supabase && mappedUser.store_id) {
        // Offline: skip network, keep local store state. Use cached profile's role/store when ids match.
        // The mapped profile already has the correct store_id from the cached session.
      }
      return { user: mappedUser, hasResolvedStore };
    } catch {
      if (requestId !== authRequestIdRef.current) return { user: null, hasResolvedStore: false };
      // Authentication succeeded; only profile enrichment failed. Never fall
      // back to a demo identity. Use a least-privilege display profile instead.
      const email = authUser.email || undefined;
      const fallbackUser: User = {
        id: authUser.id,
        name: email ? email.split('@')[0] : 'Store User',
        phone: authUser.phone || '',
        email,
        role: 'staff',
        auth_provider: getAuthProvider(authUser),
        store_id: currentStoreIdRef.current,
      };
      currentUserIdRef.current = fallbackUser.id;
      mutationQueue.setActiveStore(fallbackUser.store_id || null);
      setUser(fallbackUser);
      setHasResolvedStore(false);
      // Do NOT cache fallback profile — it has no authoritative role/store.
      return { user: fallbackUser, hasResolvedStore: false };
    } finally {
      if (requestId === authRequestIdRef.current) setIsLoading(false);
    }
  }, []);

  /**
   * Forces a token refresh and classifies the result. A timeout/network error
   * is "indeterminate", never a synthetic signed-out session.
   */
  const tryRefreshSession = useCallback(async (): Promise<{
    session: Session | null;
    definitive: boolean;
    indeterminate: boolean;
    error: unknown;
  }> => {
    const supabase = getSupabase();
    if (!supabase) {
      return {
        session: null,
        definitive: true,
        indeterminate: false,
        error: null,
      };
    }

    try {
      const { data, error } = await withAuthTimeout(
        supabase.auth.refreshSession()
      );

      if (error) {
        const definitive = isDefinitiveAuthFailure(error);
        return {
          session: null,
          definitive,
          indeterminate: !definitive,
          error,
        };
      }

      return {
        session: data.session ?? null,
        definitive: !data.session,
        indeterminate: false,
        error: null,
      };
    } catch (error) {
      const definitive = isDefinitiveAuthFailure(error);
      return {
        session: null,
        definitive,
        indeterminate: !definitive,
        error,
      };
    }
  }, []);

  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) {
      setIsLoading(false);
      setIsSessionRecoveryRequired(false);
      return;
    }

    let active = true;

    const markIndeterminate = (reason: unknown) => {
      if (!active || currentUserIdRef.current) return;
      // A persisted session + timeout/network failure is not proof of
      // sign-out. Keep the gate in a retryable state instead of redirecting.
      console.warn(
        'Session check was inconclusive; keeping recovery available:',
        reason
      );
      setIsSessionRecoveryRequired(true);
      setIsLoading(false);
    };

    const finishWithoutSession = async (definitive: boolean) => {
      if (!active || currentUserIdRef.current) return;
      if (definitive) {
        setSessionExpired(
          hadAuthenticatedSessionRef.current ||
            hasPersistedSupabaseSession()
        );
      }
      await applySession(null);
    };

    const recoverPersistedSession = async (reason: unknown) => {
      const refreshed = await tryRefreshSession();
      if (!active || currentUserIdRef.current) return;

      if (refreshed.session) {
        await applySession(refreshed.session);
        return;
      }
      if (refreshed.indeterminate) {
        // Instead of marking indeterminate (showing recovery card), restore cached profile as offline session
        const cachedProfile = StorageService.getCachedAuthUser();
        // Decode the persisted access token offline and require the cached
        // profile to belong to that same user. A profile cached for a
        // different account must never be rendered. If the token subject
        // cannot be read, fail closed and require a network check.
        const persistedUserId = readPersistedSessionUserId();
        const profileMatchesToken =
          Boolean(persistedUserId) && cachedProfile?.id === persistedUserId;
        if (cachedProfile && profileMatchesToken) {
          console.warn('Session check indeterminate; restoring cached profile as offline session');
          currentUserIdRef.current = cachedProfile.id;
          mutationQueue.setActiveUser(cachedProfile.id);
          mutationQueue.setActiveStore(cachedProfile.store_id || null);
          hadAuthenticatedSessionRef.current = true;
          setUser(cachedProfile);
          setHasResolvedStore(cachedProfile.has_resolved_store === true);
          setIsLoading(false);
          setIsOfflineSession(true);
          setIsSessionRecoveryRequired(false);
          // Register online listener to attempt refresh when connectivity returns
          if (typeof window !== 'undefined') {
            const onOnline = () => {
              window.removeEventListener('online', onOnline);
              void refreshSession();
            };
            window.addEventListener('online', onOnline);
          }
          return;
        }
        markIndeterminate(refreshed.error ?? reason);
        return;
      }
      await finishWithoutSession(true);
    };

    const restoreSession = async () => {
      const persisted = hasPersistedSupabaseSession();
      const cachedProfile = StorageService.getCachedAuthUser();

      // The cached profile must belong to the same user as the persisted
      // access token. Decoding the JWT locally costs nothing and prevents a
      // leftover profile from another account being rendered offline. If the
      // subject cannot be read, fail closed and use the network path.
      const persistedUserId = readPersistedSessionUserId();
      const cachedProfileMatchesToken =
        Boolean(persistedUserId) && cachedProfile?.id === persistedUserId;
      if (persisted && cachedProfile && !cachedProfileMatchesToken) {
        // Different user: clear all caches and queue to prevent identity leak
        StorageService.clearSessionCaches();
        mutationQueue.clearQueue();
      }

      // OPTIMISTIC OFFLINE-FIRST: If we have a persisted session AND a cached profile
      // that matches the token's user, restore the cached profile IMMEDIATELY
      // without waiting for network. This makes cold boot instant offline.
      // Background verification will replace with live session if available,
      // or keep offline session if indeterminate.
      if (persisted && cachedProfile && cachedProfileMatchesToken) {
        console.log('Optimistic restore: applying cached profile immediately');
        currentUserIdRef.current = cachedProfile.id;
        mutationQueue.setActiveUser(cachedProfile.id);
        mutationQueue.setActiveStore(cachedProfile.store_id || null);
        hadAuthenticatedSessionRef.current = true;
        setUser(cachedProfile);
        // Persisted at cache time; background verification refines it.
        setHasResolvedStore(cachedProfile.has_resolved_store === true);
        setIsLoading(false);
        setIsOfflineSession(true);
        setIsSessionRecoveryRequired(false);
        // Register online listener to attempt refresh when connectivity returns
        if (typeof window !== 'undefined') {
          const onOnline = () => {
            window.removeEventListener('online', onOnline);
            void refreshSession();
          };
          window.addEventListener('online', onOnline);
        }
        // Still run background verification to upgrade to live session if possible
        void backgroundVerifySession();
        return;
      }

      // No cached profile, or token/user mismatch: fall back to network-dependent logic
      try {
        const result = await withAuthTimeout(supabase.auth.getSession());
        if (!active) return;

        if (!result.error && result.data.session) {
          await applySession(result.data.session);
          return;
        }

        if (result.error) {
          console.warn('Unable to restore Supabase session:', result.error);
          if (persisted) {
            await recoverPersistedSession(result.error);
            return;
          }
          await finishWithoutSession(isDefinitiveAuthFailure(result.error));
          return;
        }

        // getSession resolved with no session. When a token is still
        // persisted, attempt one forced refresh before treating it as a
        // genuine sign-out (covers a transient storage/PKCE race).
        if (persisted) {
          await recoverPersistedSession(null);
          return;
        }

        await finishWithoutSession(false);
      } catch (error) {
        if (!active) return;

        console.warn('Unable to restore Supabase session:', error);

        if (persisted && !isDefinitiveAuthFailure(error)) {
          await recoverPersistedSession(error);
          return;
        }
        if (persisted) {
          await finishWithoutSession(true);
          return;
        }
        if (error instanceof AuthSessionTimeoutError) {
          // No persisted token: there is nothing to restore. Show the normal
          // sign-in screen rather than trapping the user in a retry loop.
          await finishWithoutSession(false);
          return;
        }
        await finishWithoutSession(false);
      }
    };

    // Background verification: tries to get a live session and upgrade from offline to online
    const backgroundVerifySession = async () => {
      if (!active) return;
      const supabase = getSupabase();
      if (!supabase) return;

      // Check if a Supabase token is persisted (same logic as hasPersistedSupabaseSession)
      const storage = getBrowserStorage();
      const persisted = storage ? hasPersistedSupabaseSession(storage) : false;

      try {
        const result = await withAuthTimeout(supabase.auth.getSession());
        if (!active) return;

        if (!result.error && result.data.session) {
          // Live session found — upgrade from offline to online
          await applySession(result.data.session);
          return;
        }

        if (result.error) {
          const definitive = isDefinitiveAuthFailure(result.error);
          if (definitive) {
            // Definitive failure (invalid/revoked token) — sign out
            await finishWithoutSession(true);
            return;
          }
          // Indeterminate: keep offline session, no recovery card (already have cached profile)
          console.warn('Background verify indeterminate; keeping offline session');
          return;
        }

        // No session returned but persisted token exists
        if (persisted) {
          // Try one forced refresh
          const refreshed = await tryRefreshSession();
          if (!active) return;
          if (refreshed.session) {
            await applySession(refreshed.session);
            return;
          }
          if (refreshed.indeterminate) {
            // Keep offline session
            console.warn('Background refresh indeterminate; keeping offline session');
            return;
          }
          // Definitive failure
          await finishWithoutSession(true);
          return;
        }
      } catch (error) {
        if (!active) return;
        const definitive = isDefinitiveAuthFailure(error);
        if (definitive) {
          await finishWithoutSession(true);
          return;
        }
        // Indeterminate: keep offline session
        console.warn('Background verify error; keeping offline session');
      }
    };

    void restoreSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;

      if (event === 'SIGNED_OUT') {
        const wasSignedIn =
          hadAuthenticatedSessionRef.current ||
          currentUserIdRef.current !== null;
        hadAuthenticatedSessionRef.current = false;
        setIsSessionRecoveryRequired(false);
        if (wasSignedIn && !manualSignOutRef.current) {
          setSessionExpired(true);
        }
        void applySession(null);
        return;
      }

      // INITIAL_SESSION / SIGNED_IN / TOKEN_REFRESHED / USER_UPDATED.
      // Do not await Supabase calls inside this callback; applySession runs
      // asynchronously so the auth lock is released first.
      if (nextSession) void applySession(nextSession);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [applySession, tryRefreshSession]);

  const refreshSession = useCallback(async () => {
    const supabase = getSupabase();
    if (!supabase) {
      setIsLoading(false);
      setIsSessionRecoveryRequired(false);
      return;
    }

    const isOnline = typeof navigator !== 'undefined' && navigator.onLine === true;
    setIsSessionRecoveryRequired(false);
    setIsLoading(true);

    try {
      const refreshed = await tryRefreshSession();

      if (refreshed.session) {
        await applySession(refreshed.session);
        return;
      }

      if (refreshed.indeterminate) {
        if (currentUserIdRef.current) {
          // Keep the current signed-in UI (offline or online); a later token refresh can recover.
          // If we're in offline session mode, stay in it.
          setIsLoading(false);
          return;
        }
        // No current user and indeterminate — only show recovery card if no cached profile exists
        const cachedProfile = StorageService.getCachedAuthUser();
        if (!cachedProfile) {
          setIsSessionRecoveryRequired(true);
        }
        setIsLoading(false);
        return;
      }

      // Definitive failure (invalid/revoked token)
      const wasSignedIn =
        hadAuthenticatedSessionRef.current ||
        currentUserIdRef.current !== null;
      hadAuthenticatedSessionRef.current = false;
      if (wasSignedIn) setSessionExpired(true);

      // If offline, network absence is not proof of sign-out — keep offline session if we have one
      if (!isOnline && currentUserIdRef.current) {
        console.warn('Definitive auth failure while offline; keeping offline session');
        setIsLoading(false);
        return;
      }

      await applySession(null);
    } catch (error) {
      console.warn('Session refresh failed:', error);
      if (currentUserIdRef.current) {
        // If we have a current user (offline session), keep it on indeterminate errors
        const definitive = isDefinitiveAuthFailure(error);
        if (!definitive || !isOnline) {
          setIsLoading(false);
          return;
        }
      }
      if (!isDefinitiveAuthFailure(error)) {
        setIsSessionRecoveryRequired(true);
      } else {
        await applySession(null);
      }
    } finally {
      setIsLoading(false);
    }
  }, [applySession, tryRefreshSession]);

  const resendConfirmationEmail = useCallback(async (email: string) => {
    const supabase = getSupabase();
    if (!supabase) {
      throw new Error(
        'Supabase authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.'
      );
    }

    const normalizedEmail = email.trim();
    if (!normalizedEmail) throw new Error('Enter your email address.');

    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: normalizedEmail,
    });

    if (error) throw new Error(toAuthErrorMessage(error));
  }, []);

  // Retry automatically when connectivity returns after an indeterminate
  // session check. The gate also exposes a manual retry button.
  useEffect(() => {
    if (!isSessionRecoveryRequired || typeof window === 'undefined') return;

    const retry = () => {
      void refreshSession();
    };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [isSessionRecoveryRequired, refreshSession]);

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<{ hasResolvedStore: boolean }> => {
      const supabase = getSupabase();
      if (!supabase) {
        throw new Error(
          'Supabase authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.'
        );
      }

      const normalizedEmail = email.trim();
      if (!normalizedEmail) throw new Error('Enter your email address.');
      if (!password) throw new Error('Enter your password.');

      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (error) throw new Error(toAuthErrorMessage(error));
      if (!data.session || !data.user) {
        throw new Error(
          'Supabase did not return an authenticated session. Please try again.'
        );
      }

      const result = await applySession(data.session);
      return { hasResolvedStore: result?.hasResolvedStore ?? false };
    },
    [applySession]
  );

  const signUpWithEmail = useCallback(
    async (
      email: string,
      password: string,
      fullName?: string
    ): Promise<{ needsEmailConfirmation: boolean; hasResolvedStore: boolean }> => {
      const supabase = getSupabase();
      if (!supabase) {
        throw new Error(
          'Supabase authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.'
        );
      }

      const normalizedEmail = email.trim();
      if (!normalizedEmail) throw new Error('Enter your email address.');
      if (!password || password.length < 6) {
        throw new Error('Password must be at least 6 characters.');
      }

      const trimmedName = fullName?.trim();
      const emailRedirectTo = getAuthRedirectUrl(
        `/auth/callback?next=${encodeURIComponent('/join')}`
      );

      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          emailRedirectTo,
          data: trimmedName ? { full_name: trimmedName } : undefined,
        },
      });

      if (error) throw new Error(toAuthErrorMessage(error));
      if (!data.user) {
        throw new Error('Unable to create account. Please try again.');
      }

      if (data.session) {
        const result = await applySession(data.session);
        return { needsEmailConfirmation: false, hasResolvedStore: result?.hasResolvedStore ?? false };
      }

      return { needsEmailConfirmation: true, hasResolvedStore: false };
    },
    [applySession]
  );

  const sendPhoneVerificationOtp = useCallback(async (phoneE164: string) => {
    const supabase = getSupabase();
    if (!supabase) {
      throw new Error(
        'Supabase authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.'
      );
    }

    const normalized = phoneE164.trim();
    if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
      throw new Error(
        'Enter a valid mobile number with country code (e.g. +919876543210).'
      );
    }

    const { error } = await supabase.auth.updateUser({ phone: normalized });
    if (error) throw new Error(toAuthErrorMessage(error));
  }, []);

  const verifyPhoneOtp = useCallback(
    async (phoneE164: string, token: string) => {
      const supabase = getSupabase();
      if (!supabase) {
        throw new Error(
          'Supabase authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.'
        );
      }

      const normalized = phoneE164.trim();
      const cleanToken = token.trim();
      if (!/^\d{6}$/.test(cleanToken)) {
        throw new Error('Enter the 6-digit OTP sent to your phone.');
      }

      const { data, error } = await supabase.auth.verifyOtp({
        phone: normalized,
        token: cleanToken,
        type: 'phone_change',
      });

      if (error) throw new Error(toAuthErrorMessage(error));
      if (data.session) {
        await applySession(data.session);
      } else {
        await refreshSession();
      }
    },
    [applySession, refreshSession]
  );

  const completeOnboarding = useCallback(
    async (input: {
      fullName: string;
      storeName: string;
      phone: string;
      address?: string;
    }) => {
      const supabase = getSupabase();
      if (!supabase || !user?.id) {
        throw new Error('Sign in before completing store setup.');
      }

      const fullName = input.fullName.trim();
      const storeName = input.storeName.trim();
      const phone = input.phone.trim();
      const address = input.address?.trim() || undefined;

      if (!fullName) throw new Error('Enter your name.');
      if (!storeName) throw new Error('Enter your store name.');
      if (!phone) throw new Error('Enter your mobile number.');

      try {
        await supabase.auth.updateUser({ data: { full_name: fullName } });
      } catch {
        // Non-fatal metadata update; authoritative store record is saved below.
      }

      const { data: existingOwned } = await supabase
        .from('stores')
        .select('id')
        .eq('owner_id', user.id)
        .limit(1)
        .maybeSingle();

      let savedStoreRow: Record<string, unknown> | null = null;

      if (existingOwned?.id) {
        const { data: updated, error: updateErr } = await supabase
          .from('stores')
          .update({
            name: storeName,
            owner_name: fullName,
            phone,
            address: address ?? null,
          })
          .eq('id', existingOwned.id)
          .eq('owner_id', user.id)
          .select('id, name, owner_name, phone, owner_id, address, created_at')
          .single();
        if (updateErr) throw new Error(toAuthErrorMessage(updateErr));
        savedStoreRow = updated as Record<string, unknown>;
      } else {
        const { data: inserted, error: insertErr } = await supabase
          .from('stores')
          .insert({
            owner_id: user.id,
            name: storeName,
            owner_name: fullName,
            phone,
            address: address ?? null,
          })
          .select('id, name, owner_name, phone, owner_id, address, created_at')
          .single();
        if (insertErr) throw new Error(toAuthErrorMessage(insertErr));
        savedStoreRow = inserted as Record<string, unknown>;
      }

      if (savedStoreRow?.id) {
        const syncedStore: Store = {
          id: String(savedStoreRow.id),
          name: String(savedStoreRow.name ?? storeName),
          owner_name: String(savedStoreRow.owner_name ?? fullName),
          phone: String(savedStoreRow.phone ?? phone),
          owner_id: user.id,
          address:
            typeof savedStoreRow.address === 'string'
              ? savedStoreRow.address
              : address,
          branch_code: '',
          branch_name: '',
          created_at:
            typeof savedStoreRow.created_at === 'string'
              ? savedStoreRow.created_at
              : undefined,
        };

        const existingLocal = StorageService.getStores().filter(
          (s) => s.id !== 'store-branch-1' && s.id !== syncedStore.id
        );
        const nextStores = [syncedStore, ...existingLocal];
        setStores(nextStores);
        StorageService.setStores(nextStores);
        setCurrentStore(syncedStore);
        StorageService.setCurrentStoreId(syncedStore.id);
        mutationQueue.setActiveStore(syncedStore.id);
        setUser((prev) =>
          prev
            ? {
                ...prev,
                name: fullName,
                phone,
                role: 'owner',
                store_id: syncedStore.id,
              }
            : prev
        );
        setHasResolvedStore(true);
      }
    },
    [user?.id]
  );

  const signInWithGoogle = useCallback(async (nextPath = '/') => {
    const supabase = getSupabase();
    if (!supabase) {
      throw new Error(
        'Supabase authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.'
      );
    }
    if (typeof window === 'undefined') {
      throw new Error('Google sign-in is only available in the browser.');
    }

    const safeNext =
      nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
    const redirectTo = getAuthRedirectUrl(
      `/auth/callback?next=${encodeURIComponent(safeNext)}`
    );

    const googleEnabled = await isGoogleOAuthEnabled();
    if (googleEnabled === false) {
      throw new Error(
        'Google sign-in is not enabled for this Supabase project. Ask the project administrator to enable the Google provider.'
      );
    }

    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo },
    });

    if (error) throw new Error(toAuthErrorMessage(error));
  }, []);

  const logout = useCallback(async () => {
    const supabase = getSupabase();
    manualSignOutRef.current = true;
    if (supabase) {
      try {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      } catch {
        // If the network is unavailable, clear the local session so a stale
        // token cannot keep the UI signed in. RLS still protects cloud data.
        try {
          await supabase.auth.signOut({ scope: 'local' });
        } catch {
          // State is cleared below regardless.
        }
      }
    }

    authRequestIdRef.current += 1;
    currentUserIdRef.current = null;
    hadAuthenticatedSessionRef.current = false;
    mutationQueue.setActiveUser(null);
    mutationQueue.setActiveStore(null);
    mutationQueue.clearQueue();
    StorageService.clearSessionCaches();
    setUser(null);
    setHasResolvedStore(false);
    setIsLoading(false);
    setIsSessionRecoveryRequired(false);
    setSessionExpired(false);
    setIsOfflineSession(false);
    manualSignOutRef.current = false;
  }, []);

  const switchStore = useCallback(
    async (storeId: string) => {
      const found = stores.find((s) => s.id === storeId);
      if (!found) return;

      // Verify store membership and derive authoritative role for target store when online
      let resolvedRole: UserRole | undefined;
      const supabase = getSupabase();
      if (supabase && user?.id) {
        if (found.owner_id && found.owner_id === user.id) {
          resolvedRole = 'owner';
        } else {
          try {
            const { data: membership, error } = await supabase
              .from('store_members')
              .select('role, status')
              .eq('store_id', storeId)
              .eq('user_id', user.id)
              .eq('status', 'active')
              .maybeSingle();
            if (error || !membership || !VALID_ROLES.includes(membership.role as UserRole)) {
              // Fail closed: do not switch to an unauthorized store
              return;
            }
            resolvedRole = membership.role as UserRole;
          } catch {
            // Network unavailable: allow switch only if user already holds this store
            if (user.store_id !== storeId) return;
          }
        }
      }

      setCurrentStore(found);
      StorageService.setCurrentStoreId(storeId);
      mutationQueue.setActiveStore(found.id);
      setUser((previous) =>
        previous
          ? {
              ...previous,
              store_id: found.id,
              role: resolvedRole ?? previous.role,
            }
          : previous
      );
    },
    [stores, user?.id, user?.store_id]
  );

  const updateStoreProfile = useCallback((updated: Store) => {
    setCurrentStore(updated);
    StorageService.setLocalStore(updated);
    setStores(StorageService.getStores());
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    const supabase = getSupabase();
    if (!supabase) {
      throw new Error(
        'Supabase authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.'
      );
    }

    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      throw new Error('Enter your email address.');
    }

    const redirectTo = getAuthRedirectUrl('/auth/reset-password');
    const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo,
    });
    if (error) throw new Error(toAuthErrorMessage(error));
  }, []);

  const updatePassword = useCallback(async (newPassword: string) => {
    const supabase = getSupabase();
    if (!supabase) {
      throw new Error(
        'Supabase authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.'
      );
    }

    if (!newPassword || newPassword.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }

    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw new Error(toAuthErrorMessage(error));
  }, []);

  const value = useMemo<AuthContextType>(
    () => ({
      user,
      currentStore,
      stores,
      isAuthenticated: Boolean(user),
      isLoading,
      isSessionRecoveryRequired,
      sessionExpired,
      isOfflineSession,
      hasResolvedStore,
      signInWithEmail,
      signUpWithEmail,
      signInWithGoogle,
      sendPhoneVerificationOtp,
      verifyPhoneOtp,
      completeOnboarding,
      logout,
      switchStore,
      updateStoreProfile,
      refreshSession,
      resendConfirmationEmail,
      requestPasswordReset,
      updatePassword,
    }),
    [
      user,
      currentStore,
      stores,
      isLoading,
      isSessionRecoveryRequired,
      sessionExpired,
      isOfflineSession,
      hasResolvedStore,
      signInWithEmail,
      signUpWithEmail,
      signInWithGoogle,
      sendPhoneVerificationOtp,
      verifyPhoneOtp,
      completeOnboarding,
      logout,
      switchStore,
      updateStoreProfile,
      refreshSession,
      resendConfirmationEmail,
      requestPasswordReset,
      updatePassword,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
