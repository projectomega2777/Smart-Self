'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Users } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { MemberManagement } from '@/components/members/MemberManagement';
import { triggerHaptic } from '@/lib/utils';

/**
 * Dedicated Owner Portal member management route.
 *
 * The page does not decide authorization by itself. Authorization is enforced
 * by PostgreSQL RLS and the member RPCs; this page only renders the owner
 * management view or the access-denied / invitation view for everyone else.
 */
export default function MembersPage() {
  const { currentStore, user } = useAuth();
  const { t } = useLanguage();

  return (
    <div className="min-h-full bg-[#F8FAF9] pb-16 text-[#1E293B] dark:bg-slate-900 dark:text-white">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-4 py-3.5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 sm:px-6">
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          <Link
            href="/portal"
            onClick={() => triggerHaptic(15)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#64748B] shadow-2xs transition-colors hover:bg-slate-50 hover:text-[#1E293B] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white"
            aria-label={t('common.back')}
            title={t('common.back')}
          >
            <ArrowLeft className="h-4 w-4 stroke-[2px]" />
          </Link>

          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-100 bg-emerald-50 text-[#14532D] dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300">
              <Users className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold tracking-tight text-[#1E293B] dark:text-white sm:text-lg">
                {t('members.title')}
              </h1>
              <p className="truncate text-xs text-[#64748B] dark:text-slate-400">
                {t('members.subtitle')}
              </p>
            </div>
          </div>

          <span className="ml-auto hidden max-w-[220px] truncate rounded-md border border-slate-200 bg-slate-100 px-2 py-1 font-mono text-[11px] text-[#64748B] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 sm:inline-block">
            {currentStore.branch_name || currentStore.branch_code || currentStore.name}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl p-4 sm:p-6">
        <MemberManagement currentStore={currentStore} currentUser={user} />
      </main>
    </div>
  );
}
