'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import {
  Receipt,
  Plus,
  ScanBarcode,
  Share2,
  SlidersHorizontal,
  PackageSearch,
  Users,
} from 'lucide-react';
import { triggerHaptic } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { isStoreOwner } from '@/lib/member-permissions';

interface QuickActionsProps {
  onOpenBilling: () => void;
  onOpenAddItem: () => void;
  onOpenScanner: () => void;
}

export function QuickActions({
  onOpenBilling,
  onOpenAddItem,
  onOpenScanner,
}: QuickActionsProps) {
  const router = useRouter();
  const { user, currentStore } = useAuth();
  const isOwner = isStoreOwner(user, currentStore);

  const actions = [
    {
      id: 'billing',
      label: 'New Bill',
      sub: 'Quick POS Counter',
      icon: Receipt,
      action: onOpenBilling,
      keycap: 'F1',
      primary: true,
    },
    ...(isOwner
      ? [
          {
            id: 'add',
            label: 'Add Stock',
            sub: 'Photo / Bill to Stock',
            icon: Plus,
            action: () => router.push('/add-stock'),
            keycap: null,
            primary: false,
          },
        ]
      : []),
    {
      id: 'scan',
      label: 'Scan Barcode',
      sub: 'Camera / Gun Scan',
      icon: ScanBarcode,
      action: onOpenScanner,
      keycap: null,
      primary: false,
    },
    {
      id: 'deals',
      label: 'WhatsApp Deals',
      sub: 'Clear Expiry Stock',
      icon: Share2,
      action: () => router.push('/deal-generator'),
      keycap: null,
      primary: false,
    },
  ];

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B] dark:text-white">
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#1E3A8A] dark:text-blue-400 stroke-[1.5px]" />
          <span>Counter Quick Actions</span>
        </div>
        <span className="text-[10px] font-mono text-[#64748B] dark:text-slate-400">Shortcuts</span>
      </div>

      {/* Grid */}
      <div className="grid grid-cols-2 gap-2 mt-3">
        {actions.map((act) => {
          const Icon = act.icon;
          return (
            <button
              key={act.id}
              type="button"
              onClick={() => {
                triggerHaptic(15);
                act.action();
              }}
              className={`p-2.5 rounded-lg border text-left transition-all active:scale-[0.98] flex flex-col justify-between min-h-[76px] ${
                act.primary
                  ? 'bg-[#F97316] hover:bg-[#EA580C] dark:bg-orange-600 dark:hover:bg-orange-500 text-white border-[#EA580C] dark:border-orange-500 shadow-2xs'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-[#1E293B] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-750 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between w-full">
                <Icon
                  className={`w-4 h-4 stroke-[1.5px] ${
                    act.primary ? 'text-white' : 'text-slate-600 dark:text-slate-300'
                  }`}
                />
                {act.keycap && (
                  <kbd
                    className={`px-1.5 py-0.5 text-[9px] font-mono rounded border ${
                      act.primary
                        ? 'bg-[#EA580C] text-white border-white/20'
                        : 'bg-white dark:bg-slate-700 text-slate-500 dark:text-slate-300 border-slate-200 dark:border-slate-600'
                    }`}
                  >
                    {act.keycap}
                  </kbd>
                )}
              </div>
              <div className="mt-2">
                <div className="text-xs font-semibold leading-tight">{act.label}</div>
                <div
                  className={`text-[10px] truncate mt-0.5 ${
                    act.primary ? 'text-orange-50' : 'text-[#64748B] dark:text-slate-400'
                  }`}
                >
                  {act.sub}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Global Quick Stock Check Button */}
      <button
        type="button"
        onClick={() => {
          triggerHaptic(15);
          window.dispatchEvent(new CustomEvent('smartself-open-stock-check'));
        }}
        className="mt-2 w-full px-3 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 hover:bg-blue-100/80 dark:hover:bg-blue-900/40 text-[#1E3A8A] dark:text-blue-300 flex items-center justify-between text-xs font-semibold transition-colors active:scale-[0.98]"
      >
        <span className="flex items-center gap-1.5">
          <PackageSearch className="w-3.5 h-3.5 stroke-[1.75px]" />
          <span>Quick Stock Check (By Customer Demand)</span>
        </span>
        <kbd className="px-1.5 py-0.5 text-[9px] font-mono rounded bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-700 text-[#1E3A8A] dark:text-blue-300">
          F2
        </kbd>
      </button>

      {/* Live Multi-Customer Counter Button */}
      <button
        type="button"
        onClick={() => {
          triggerHaptic(15);
          router.push('/counter');
        }}
        className="mt-2 w-full px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/40 text-[#14532D] dark:text-emerald-300 flex items-center justify-between text-xs font-semibold transition-colors active:scale-[0.98]"
      >
        <span className="flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 stroke-[1.75px]" />
          <span>Live Multi-Customer Counter</span>
        </span>
        <kbd className="px-1.5 py-0.5 text-[9px] font-mono rounded bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-700 text-[#14532D] dark:text-emerald-300">
          F3
        </kbd>
      </button>
    </div>
  );
}
