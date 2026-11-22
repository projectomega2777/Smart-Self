'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Store as StoreIcon,
  Wifi,
  WifiOff,
  Plus,
  Database,
  LayoutGrid,
  Camera,
  MessageSquare,
  Settings,
  Laptop,
} from 'lucide-react';
import { isSupabaseConfigured } from '@/lib/supabase';
import { useLanguage } from '@/context/LanguageContext';
import { useInventory } from '@/context/InventoryContext';
import { triggerHaptic } from '@/lib/utils';
import { Store } from '@/lib/types';

interface HeaderProps {
  store?: Store;
  onAddItemClick?: () => void;
}

export function Header({ store, onAddItemClick }: HeaderProps) {
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const pathname = usePathname();
  const { t } = useLanguage();
  const { urgentExpiryCount, lowStockCount } = useInventory();
  const totalUrgent = urgentExpiryCount + lowStockCount;

  useEffect(() => {
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const navLinks = [
    {
      href: '/',
      label: t('nav.inventory'),
      icon: LayoutGrid,
      badge: totalUrgent > 0 ? totalUrgent : null,
    },
    { href: '/scan', label: t('nav.scan'), icon: Camera },
    { href: '/deal-generator', label: t('nav.deals'), icon: MessageSquare },
    { href: '/portal', label: t('nav.portal'), icon: Laptop },
    { href: '/settings', label: t('nav.settings'), icon: Settings },
  ];

  return (
    <header className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3.5 sm:px-6 py-2.5">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
        {/* Store Brand & Connectivity */}
        <div className="flex flex-1 items-center gap-3 min-w-0">
          <Link
            href="/"
            className="w-10 h-10 rounded-xl bg-emerald-700 dark:bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm active:scale-95 transition-transform"
            aria-label={t('nav.inventory')}
          >
            <StoreIcon className="w-5 h-5 stroke-[2.2px]" />
          </Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Link href="/" className="hover:opacity-90 block min-w-0">
                <h1 className="max-w-full text-[22px] font-semibold leading-[1.25] text-slate-900 dark:text-white truncate tracking-tight">
                  {store?.name || t('common.appName')}
                </h1>
              </Link>
            </div>
            <div className="flex items-center gap-2 text-xs">
              {/* Online / Offline Status */}
              <span
                className={`inline-flex items-center gap-1 font-medium text-[14px] ${
                  isOnline
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
                title={isOnline ? t('header.online') : t('header.offline')}
              >
                {isOnline ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                    <Wifi className="w-3 h-3 inline" /> {t('header.online')}
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3 h-3 inline" /> {t('header.offline')}
                  </>
                )}
              </span>

              {/* Database indicator */}
              <span className="hidden sm:inline text-slate-400 dark:text-slate-600">•</span>
              <span
                className={`hidden sm:inline-flex items-center gap-1 text-[12px] font-medium px-2 py-1 rounded ${
                  isSupabaseConfigured
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
                title={
                  isSupabaseConfigured
                    ? t('header.supabase')
                    : t('header.localMode')
                }
              >
                <Database className="w-2.5 h-2.5" />
                {isSupabaseConfigured
                  ? t('header.supabase')
                  : t('header.localDb')}
              </span>
            </div>
          </div>
        </div>

        {/* Desktop Navigation Links (hidden on mobile, visible on md+) */}
        <nav className="hidden md:flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-2xl border border-slate-200 dark:border-slate-700">
          {navLinks.map((item) => {
            const isActive = pathname === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => triggerHaptic(15)}
                className={`px-3 py-1.5 rounded text-sm font-medium transition-all relative ${
                  isActive
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 ${
                    isActive ? 'text-emerald-600 dark:text-emerald-400' : ''
                  }`}
                />
                <span>{item.label}</span>
                {item.badge && (
                  <span className="ml-0.5 px-1.5 py-0.2 text-[10px] font-black rounded-full bg-red-600 text-white">
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        {/* Action Button */}
        {onAddItemClick && (
          <button
            onClick={() => {
              triggerHaptic(25);
              onAddItemClick();
            }}
            type="button"
            className="min-h-[44px] px-3.5 sm:px-4 bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-700 active:scale-95 text-white font-medium rounded-xl shadow-sm flex items-center justify-center gap-1.5 transition-all shrink-0"
            aria-label={t('dashboard.addNewItem')}
          >
            <Plus className="w-4 h-4 stroke-[3px]" />
            <span className="text-[14px] font-medium">
              {t('header.addItem')}
            </span>
          </button>
        )}
      </div>
    </header>
  );
}
