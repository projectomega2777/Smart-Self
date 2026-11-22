'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutGrid, Camera, MessageSquare, Settings } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { triggerHaptic } from '@/lib/utils';

interface NavigationProps {
  urgentCount?: number;
}

export function Navigation({ urgentCount = 0 }: NavigationProps) {
  const pathname = usePathname();
  const { t } = useLanguage();

  const navItems = [
    {
      label: t('nav.inventory'),
      sublabel: t('nav.inventorySub'),
      href: '/',
      icon: LayoutGrid,
      badge: urgentCount > 0 ? urgentCount : null,
      badgeColor: 'bg-red-600',
    },
    {
      label: t('nav.scan'),
      sublabel: t('nav.scanSub'),
      href: '/scan',
      icon: Camera,
      highlight: true,
    },
    {
      label: t('nav.deals'),
      sublabel: t('nav.dealsSub'),
      href: '/deal-generator',
      icon: MessageSquare,
      badgeColor: 'bg-emerald-600',
    },
    {
      label: t('nav.settings'),
      sublabel: t('nav.settingsSub'),
      href: '/settings',
      icon: Settings,
    },
  ];

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-50 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 shadow-[0_-4px_20px_rgba(0,0,0,0.06)] pb-[env(safe-area-inset-bottom)]"
      role="navigation"
      aria-label="Bottom Navigation"
    >
      <div className="max-w-md mx-auto grid grid-cols-4 px-2 py-1.5">
        {navItems.map((item) => {
          const isActive = pathname === item.href;
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => triggerHaptic(15)}
              className={`flex flex-col items-center justify-center min-h-[52px] rounded-xl transition-all relative select-none active:scale-95 ${
                isActive
                  ? 'text-emerald-800 dark:text-emerald-400 font-medium bg-emerald-50/80 dark:bg-emerald-950/60'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium'
              }`}
            >
              <div className="relative">
                <Icon
                  className={`w-5 h-5 ${
                    isActive ? 'stroke-[2.5px] scale-105' : 'stroke-[1.8px]'
                  }`}
                />
                {item.badge && (
                  <span className="absolute -top-1 -right-2.5 min-w-[18px] h-[18px] bg-red-600 text-white text-[10px] font-black rounded-full flex items-center justify-center px-1 shadow-sm">
                    {item.badge}
                  </span>
                )}
              </div>
              <span className="text-[14px] font-medium leading-[1.4] mt-1 truncate max-w-[80px]">
                {item.label}
              </span>
              <span className="text-[13px] text-slate-500 dark:text-slate-400 font-medium leading-[1.35]">
                {item.sublabel}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
