'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutGrid, Camera, MessageCircle, Settings } from 'lucide-react';
import { triggerHaptic } from '@/lib/utils';

interface NavigationProps {
  urgentCount?: number;
}

export function Navigation({ urgentCount = 0 }: NavigationProps) {
  const pathname = usePathname();

  const navItems = [
    {
      label: 'Inventory',
      sublabel: 'स्टॉक',
      href: '/',
      icon: LayoutGrid,
      badge: urgentCount > 0 ? urgentCount : null,
      badgeColor: 'bg-red-600',
    },
    {
      label: 'OCR Scan',
      sublabel: 'स्कैन',
      href: '/scan',
      icon: Camera,
      highlight: true,
    },
    {
      label: 'Deal Builder',
      sublabel: 'व्हाट्सएप',
      href: '/deal-generator',
      icon: MessageCircle,
      badgeColor: 'bg-emerald-600',
    },
    {
      label: 'Settings',
      sublabel: 'सेटिंग्स',
      href: '/settings',
      icon: Settings,
    },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 bg-white dark:bg-slate-900 border-t-2 border-slate-200 dark:border-slate-800 shadow-[0_-4px_16px_rgba(0,0,0,0.08)]">
      <div className="max-w-md mx-auto grid grid-cols-4 px-2 py-1">
        {navItems.map((item) => {
          const isActive = pathname === item.href;
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => triggerHaptic(15)}
              className={`flex flex-col items-center justify-center min-h-[54px] rounded-xl transition-all relative select-none active:scale-95 ${
                isActive
                  ? 'text-emerald-700 dark:text-emerald-400 font-bold bg-emerald-50 dark:bg-emerald-950/60'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 font-medium'
              }`}
            >
              <div className="relative">
                <Icon
                  className={`w-6 h-6 ${
                    isActive ? 'stroke-[2.5px] scale-105' : 'stroke-[1.8px]'
                  }`}
                />
                {item.badge && (
                  <span className="absolute -top-1 -right-2.5 min-w-[18px] h-[18px] bg-red-600 text-white text-[10px] font-black rounded-full flex items-center justify-center px-1 shadow-sm animate-pulse">
                    {item.badge}
                  </span>
                )}
              </div>
              <span className="text-[11px] leading-tight mt-1">{item.label}</span>
              <span className="text-[9px] text-slate-400 dark:text-slate-500 font-normal leading-none">
                {item.sublabel}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
