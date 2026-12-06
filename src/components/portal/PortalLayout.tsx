'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Receipt } from 'lucide-react';
import { PortalSidebar } from './PortalSidebar';
import { DesktopTitleBar } from '../desktop/DesktopTitleBar';
import { RemoteStatusBanner } from '../RemoteStatusBanner';
import { AuthGate } from '../AuthGate';
import { Navigation } from '../Navigation';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { isStoreOwner } from '@/lib/member-permissions';
import { triggerHaptic } from '@/lib/utils';
import { isDesktopApp } from '@/lib/desktop-bridge';

interface PortalLayoutProps {
  children: React.ReactNode;
}

export function PortalLayout({ children }: PortalLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopMode, setDesktopMode] = useState(false);
  const { user, currentStore } = useAuth();
  const { t } = useLanguage();

  React.useEffect(() => {
    setDesktopMode(isDesktopApp());
  }, []);

  // One-tap return to POS for the primary store owner only.
  const isStrictStoreOwner = isStoreOwner(user, currentStore);

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-[#1E293B] dark:text-slate-100 flex flex-col">
      <DesktopTitleBar />
      <RemoteStatusBanner />

      <div className="flex-1 flex">
        {/* Sidebar */}
        <PortalSidebar
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
        />

        {/* Main Content Area */}
        <div className={`flex-1 flex flex-col min-w-0 lg:pl-64 ${desktopMode ? 'pt-0' : ''}`}>
          <header
            className={`sticky z-30 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3 shadow-sm lg:hidden ${
              desktopMode ? 'top-[34px]' : 'top-0'
            }`}
          >
            <div className="max-w-7xl mx-auto flex items-center justify-between">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="p-2 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label="Open navigation menu"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              <span className="text-sm font-semibold text-[#1E293B] dark:text-white">
                {isStrictStoreOwner
                  ? 'Smart Self Portal'
                  : t('nav.staffWorkspace') || 'Staff Workspace'}
              </span>
              <Link
                href="/"
                onClick={() => triggerHaptic(15)}
                className="min-w-[40px] min-h-[40px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-800 text-white text-xs font-bold active:scale-95 transition-transform"
                title={t('nav.posBilling') || 'POS Billing'}
                aria-label={t('nav.posBilling') || 'POS Billing'}
              >
                <Receipt className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('nav.pos') || 'POS'}</span>
              </Link>
            </div>
          </header>

          <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 pb-24 lg:pb-6">
            <AuthGate>{children}</AuthGate>
          </main>
        </div>
      </div>

      {/* Mobile / tablet bottom navigation — hidden while the sidebar drawer
          is open so it does not overlay the drawer/backdrop */}
      {!sidebarOpen && (
        <div className="lg:hidden">
          <Navigation />
        </div>
      )}
    </div>
  );
}