'use client';

import React from 'react';
import Link from 'next/link';
import { Lock, Loader2, Receipt } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { isStoreOwner } from '@/lib/member-permissions';

/**
 * Client-side role gate for Owner Portal routes (`/portal`, `/members`,
 * `/purchases`).
 *
 * IMPORTANT: this is a client-side UX gate only — it decides what the
 * interface may render. Authorization remains enforced by PostgreSQL RLS and
 * the security-definer RPCs; a tampered client can never grant access to
 * owner-only data.
 *
 * No auto-redirect: the static-export app would loop on `/portal` and there
 * is no server-side router to intercept. Staff see a clear access-denied card
 * with a one-tap path back to the POS instead.
 */
export function OwnerRouteGuard({ children }: { children: React.ReactNode }) {
  const { user, currentStore, isLoading } = useAuth();
  const { t } = useLanguage();

  // Same visual language as the AuthGate loading state.
  if (isLoading) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 p-6 text-center">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-700 dark:text-emerald-400" />
        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
          {t('auth.checkingSession')}
        </p>
      </div>
    );
  }

  // AuthGate owns the unauthenticated redirect; render nothing while it works.
  if (!user) return null;

  if (isStoreOwner(user, currentStore)) {
    return <>{children}</>;
  }

  return (
    <div className="min-h-[50vh] flex items-center justify-center p-4">
      <div className="w-full max-w-lg mx-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 text-center shadow-lg">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800/60 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            {t('nav.ownerPortalOnlyTitle')}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {t('nav.ownerPortalOnlyBody')}
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-[#14532D] hover:bg-emerald-800 px-4 text-xs font-bold text-white transition-colors"
        >
          <Receipt className="w-3.5 h-3.5" />
          <span>{t('nav.goToPos')}</span>
        </Link>
      </div>
    </div>
  );
}
