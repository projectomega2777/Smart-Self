'use client';

import React from 'react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { MemberManagement } from '@/components/members/MemberManagement';

/**
 * Dedicated Owner Portal member management route.
 *
 * The page does not decide authorization by itself. Authorization is enforced
 * by PostgreSQL RLS and the member RPCs; this page only renders the owner
 * management view or the access-denied / invitation view for everyone else.
 * 
 * This page now uses the unified PortalLayout (via ClientShell) which provides
 * the sidebar navigation and mobile header. The page only provides content.
 */
export default function MembersPage() {
  const { currentStore, user } = useAuth();
  const { t } = useLanguage();

  return (
    <div className="bg-[#F8FAF9] dark:bg-slate-900 text-[#1E293B] dark:text-white">
      <main className="mx-auto max-w-7xl p-4 sm:p-6">
        <div className="mb-6">
          <h1 className="truncate text-base font-bold tracking-tight text-[#1E293B] dark:text-white sm:text-lg">
            {t('members.title')}
          </h1>
          <p className="truncate text-xs text-[#64748B] dark:text-slate-400">
            {t('members.subtitle')}
          </p>
        </div>
        <MemberManagement currentStore={currentStore} currentUser={user} />
      </main>
    </div>
  );
}
