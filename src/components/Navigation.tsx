'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Package,
  ScanBarcode,
  Users,
  Settings,
} from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { triggerHaptic } from '@/lib/utils';

interface NavigationProps {
  urgentCount?: number;
}

export function Navigation({ urgentCount = 0 }: NavigationProps) {
  const pathname = usePathname();
  const { t } = useLanguage();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const isHome = pathname === '/' || pathname === '/mobile';
  const isStock = pathname.startsWith('/inventory');
  const isScan = pathname.startsWith('/scan') || pathname.startsWith('/mobile/scan');
  const isCounter = pathname.startsWith('/counter');
  const isSettings = pathname.startsWith('/settings');

  const sideItemClass = (active: boolean) =>
    `flex flex-col items-center justify-center min-h-[52px] rounded-xl transition-all relative select-none active:scale-95 px-1 ${
      active
        ? 'text-emerald-800 dark:text-emerald-400 font-semibold'
        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium'
    }`;

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-t border-slate-200/90 dark:border-slate-800 shadow-[0_-8px_30px_rgba(15,23,42,0.08)] pb-[env(safe-area-inset-bottom)]"
      role="navigation"
      aria-label="Bottom Navigation"
    >
      <div className="max-w-lg mx-auto grid grid-cols-5 items-end px-2 pt-1.5 pb-1.5">
        {/* 1. Home / Cockpit */}
        <Link
          href="/"
          onClick={() => triggerHaptic(15)}
          className={sideItemClass(isHome)}
        >
          <div
            className={`px-3 py-1 rounded-full transition-colors ${
              isHome ? 'bg-emerald-100/90 dark:bg-emerald-950/80' : ''
            }`}
          >
            <LayoutDashboard
              className={`w-5 h-5 ${isHome ? 'stroke-[2.3px]' : 'stroke-[1.75px]'}`}
            />
          </div>
          <span className="text-[11px] leading-tight mt-0.5 truncate max-w-[64px]">
            {t('nav.home')}
          </span>
        </Link>

        {/* 2. Stock / Inventory */}
        <Link
          href="/inventory"
          onClick={() => triggerHaptic(15)}
          className={sideItemClass(isStock)}
        >
          <div
            className={`relative px-3 py-1 rounded-full transition-colors ${
              isStock ? 'bg-emerald-100/90 dark:bg-emerald-950/80' : ''
            }`}
          >
            <Package
              className={`w-5 h-5 ${isStock ? 'stroke-[2.3px]' : 'stroke-[1.75px]'}`}
            />
            {mounted && urgentCount > 0 && (
              <span className="absolute -top-0.5 right-1 min-w-[17px] h-[17px] bg-red-600 text-white text-[10px] font-bold rounded-full flex items-center justify-center px-1 shadow-sm ring-2 ring-white dark:ring-slate-900">
                {urgentCount > 99 ? '99+' : urgentCount}
              </span>
            )}
          </div>
          <span className="text-[11px] leading-tight mt-0.5 truncate max-w-[64px]">
            {t('nav.inventorySub')}
          </span>
        </Link>

        {/* 3. Center Elevated Scan / Quick POS FAB */}
        <Link
          href="/scan"
          onClick={() => triggerHaptic(20)}
          aria-label={t('nav.scan')}
          className="flex flex-col items-center justify-center select-none active:scale-95 -mt-5"
        >
          <div
            className={`w-14 h-14 rounded-2xl flex items-center justify-center shadow-lg transition-transform ring-4 ring-white dark:ring-slate-900 ${
              isScan
                ? 'bg-[#EA580C] text-white scale-105 shadow-orange-600/40'
                : 'bg-gradient-to-br from-[#F97316] to-[#EA580C] text-white shadow-orange-600/35'
            }`}
          >
            <ScanBarcode className="w-6 h-6 stroke-[2.2px]" />
          </div>
          <span
            className={`text-[11px] leading-tight mt-1 font-semibold truncate max-w-[64px] ${
              isScan
                ? 'text-[#EA580C] dark:text-orange-400'
                : 'text-slate-700 dark:text-slate-300'
            }`}
          >
            {t('nav.scanSub')}
          </span>
        </Link>

        {/* 4. Live Counter (all members) */}
        <Link
          href="/counter"
          onClick={() => triggerHaptic(15)}
          className={sideItemClass(isCounter)}
        >
          <div
            className={`px-3 py-1 rounded-full transition-colors ${
              isCounter ? 'bg-emerald-100/90 dark:bg-emerald-950/80' : ''
            }`}
          >
            <Users
              className={`w-5 h-5 ${isCounter ? 'stroke-[2.3px]' : 'stroke-[1.75px]'}`}
            />
          </div>
          <span className="text-[11px] leading-tight mt-0.5 truncate max-w-[64px]">
            {t('counter.navLabel')}
          </span>
        </Link>

        {/* 5. Settings */}
        <Link
          href="/settings"
          onClick={() => triggerHaptic(15)}
          className={sideItemClass(isSettings)}
        >
          <div
            className={`px-3 py-1 rounded-full transition-colors ${
              isSettings ? 'bg-emerald-100/90 dark:bg-emerald-950/80' : ''
            }`}
          >
            <Settings
              className={`w-5 h-5 ${isSettings ? 'stroke-[2.3px]' : 'stroke-[1.75px]'}`}
            />
          </div>
          <span className="text-[11px] leading-tight mt-0.5 truncate max-w-[64px]">
            {t('nav.settings')}
          </span>
        </Link>
      </div>
    </nav>
  );
}
