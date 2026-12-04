'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { RefreshCw, ShieldAlert, Loader2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { isSupabaseConfigured } from '@/lib/supabase';

const PUBLIC_ROUTES = ['/auth', '/privacy', '/account/delete'];

function isPublicRoute(pathname: string): boolean {
  return PUBLIC_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
}

function AuthLoading({ label }: { label: string }) {
  return (
    <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 p-6 text-center">
      <Loader2 className="w-6 h-6 animate-spin text-emerald-700 dark:text-emerald-400" />
      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
        {label}
      </p>
    </div>
  );
}

function AuthTimeoutRecovery({ onRetry }: { onRetry: () => void }) {
  const { t } = useLanguage();

  return (
    <div className="min-h-[50vh] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 text-center shadow-lg">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800/60 flex items-center justify-center mx-auto">
          <RefreshCw className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            {t('auth.sessionRecoveryTitle')}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {t('auth.sessionRecoveryBody')}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-2">
          <button
            type="button"
            onClick={onRetry}
            className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-xs font-bold text-white flex items-center justify-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('auth.retrySession')}</span>
          </button>
          <Link
            href="/auth"
            className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center justify-center transition-colors"
          >
            {t('auth.goToSignIn')}
          </Link>
        </div>
      </div>
    </div>
  );
}

function ConfigurationRequired() {
  const { t } = useLanguage();

  return (
    <div className="min-h-[50vh] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-5 space-y-3 text-center">
        <ShieldAlert className="w-8 h-8 mx-auto text-amber-600 dark:text-amber-400" />
        <h2 className="text-sm font-black text-amber-900 dark:text-amber-200">
          {t('auth.configurationTitle')}
        </h2>
        <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-300">
          {t('auth.authNotConfigured')}
        </p>
        <Link
          href="/auth"
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-amber-700 px-4 text-xs font-bold text-white hover:bg-amber-800"
        >
          {t('auth.openAuthPage')}
        </Link>
      </div>
    </div>
  );
}

/**
 * Client-side route guard for the static-export build.
 *
 * Supabase remains the single source of truth for the session. This gate only
 * decides whether the current page may render; it never grants access to data.
 * PostgreSQL RLS enforces authorization for every Supabase request.
 *
 * Important: an indeterminate session check (timeout/network failure while a
 * token is persisted) renders a retry card. It never redirects to `/auth`,
 * because that would sign out a user whose session is probably still valid.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useLanguage();
  const {
    isAuthenticated,
    isLoading,
    isSessionRecoveryRequired,
    sessionExpired,
    isOfflineSession,
    refreshSession,
  } = useAuth();
  const isPublic = isPublicRoute(pathname || '/');

  React.useEffect(() => {
    if (isPublic || isLoading || isSessionRecoveryRequired) return;
    if (!isSupabaseConfigured) return;
    if (isAuthenticated) return;

    const next = encodeURIComponent(pathname || '/');
    const reason = sessionExpired ? '&reason=expired' : '';
    router.replace(`/auth?next=${next}${reason}`);
  }, [
    isPublic,
    isLoading,
    isSessionRecoveryRequired,
    isAuthenticated,
    sessionExpired,
    pathname,
    router,
  ]);

  if (isPublic) return <>{children}</>;
  if (!isSupabaseConfigured) return <ConfigurationRequired />;
  if (isAuthenticated) return <>{children}</>;
  // Offline session: render the app from cached profile. Authorization remains
  // enforced by PostgreSQL RLS; mutations are queued offline.
  if (isOfflineSession) {
    return (
      <>
        {/* Inline (not fixed) so it never covers the app header or mobile
            hamburger; it pushes page content down instead. */}
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-center dark:border-amber-800 dark:bg-amber-950/40">
          <span className="text-xs font-medium text-amber-800 dark:text-amber-200">
            {t('header.offline') || 'Offline'} · {t('header.localMode') || 'Local mode'}
          </span>
        </div>
        <>{children}</>
      </>
    );
  }
  if (isSessionRecoveryRequired) {
    return (
      <AuthTimeoutRecovery
        onRetry={() => {
          void refreshSession();
        }}
      />
    );
  }
  if (isLoading) return <AuthLoading label={t('auth.checkingSession')} />;

  // The redirect effect above runs on the same commit; keep the loading state
  // instead of briefly rendering the protected page.
  return <AuthLoading label={t('auth.checkingSession')} />;
}
