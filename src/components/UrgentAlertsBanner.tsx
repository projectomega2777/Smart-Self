'use client';

import React from 'react';
import { AlertTriangle, AlertCircle, ChevronRight, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { triggerHaptic } from '@/lib/utils';

interface UrgentAlertsBannerProps {
  expiringCount: number;
  lowStockCount: number;
  activeFilter?: string;
  onFilterChange: (filter: 'all' | 'expiring' | 'low-stock') => void;
}

export function UrgentAlertsBanner({
  expiringCount,
  lowStockCount,
  activeFilter,
  onFilterChange,
}: UrgentAlertsBannerProps) {
  const hasUrgentIssues = expiringCount > 0 || lowStockCount > 0;

  if (!hasUrgentIssues) {
    return (
      <div className="bg-emerald-50 dark:bg-emerald-950/40 border-2 border-emerald-500/40 rounded-2xl p-4 flex items-center gap-3">
        <div className="w-10 h-10 rounded-full bg-emerald-100 dark:bg-emerald-900 flex items-center justify-center shrink-0">
          <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 stroke-[2.2px]" />
        </div>
        <div>
          <h2 className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
            All Stock & Expiry In Good Health! ✨
          </h2>
          <p className="text-xs text-emerald-700 dark:text-emerald-400">
            No items expiring within 7 days, and all stocks are above minimum threshold.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gradient-to-br from-red-50 to-amber-50 dark:from-red-950/40 dark:to-amber-950/30 border-2 border-red-300 dark:border-red-800 rounded-2xl p-3.5 shadow-sm space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="relative flex h-3 w-3">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-3 w-3 bg-red-600"></span>
          </span>
          <h2 className="text-sm font-black text-red-950 dark:text-red-200 tracking-tight flex items-center gap-1.5 uppercase">
            <ShieldAlert className="w-4 h-4 text-red-600 inline" /> Urgent Store Alerts (तुरंत ध्यान दें)
          </h2>
        </div>
        {activeFilter !== 'all' && (
          <button
            onClick={() => {
              triggerHaptic(15);
              onFilterChange('all');
            }}
            type="button"
            className="text-xs font-bold text-slate-600 hover:text-slate-900 underline underline-offset-2"
          >
            Clear Filter
          </button>
        )}
      </div>

      {/* Grid with 2 large high-contrast alert buttons */}
      <div className="grid grid-cols-2 gap-2.5">
        {/* Critical Expiry Alert (< 7 days) */}
        <button
          onClick={() => {
            triggerHaptic(20);
            onFilterChange(activeFilter === 'expiring' ? 'all' : 'expiring');
          }}
          type="button"
          className={`min-h-[58px] p-2.5 rounded-xl text-left transition-all border-2 flex items-center justify-between active:scale-95 ${
            activeFilter === 'expiring'
              ? 'bg-red-600 text-white border-red-700 shadow-md ring-2 ring-red-400'
              : 'bg-white dark:bg-slate-900 border-red-500/60 hover:border-red-600 shadow-sm'
          }`}
          aria-label="View items expiring in less than 7 days"
        >
          <div className="flex items-start gap-2 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                activeFilter === 'expiring'
                  ? 'bg-red-700 text-white'
                  : 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300'
              }`}
            >
              <AlertTriangle className="w-5 h-5 stroke-[2.4px]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-baseline gap-1">
                <span
                  className={`text-xl font-black ${
                    activeFilter === 'expiring'
                      ? 'text-white'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {expiringCount}
                </span>
                <span
                  className={`text-[11px] font-bold ${
                    activeFilter === 'expiring'
                      ? 'text-red-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Items
                </span>
              </div>
              <div
                className={`text-[11px] font-bold leading-tight truncate ${
                  activeFilter === 'expiring'
                    ? 'text-white'
                    : 'text-red-900 dark:text-red-300'
                }`}
              >
                Expiring &lt;7 Days
              </div>
              <div className="text-[9px] text-red-700/80 dark:text-red-400">
                (जल्द खराब होने वाले)
              </div>
            </div>
          </div>
          <ChevronRight
            className={`w-4 h-4 shrink-0 ${
              activeFilter === 'expiring' ? 'text-white' : 'text-slate-400'
            }`}
          />
        </button>

        {/* Low Stock Alert (< min_stock_threshold) */}
        <button
          onClick={() => {
            triggerHaptic(20);
            onFilterChange(activeFilter === 'low-stock' ? 'all' : 'low-stock');
          }}
          type="button"
          className={`min-h-[58px] p-2.5 rounded-xl text-left transition-all border-2 flex items-center justify-between active:scale-95 ${
            activeFilter === 'low-stock'
              ? 'bg-amber-600 text-white border-amber-700 shadow-md ring-2 ring-amber-400'
              : 'bg-white dark:bg-slate-900 border-amber-500/60 hover:border-amber-600 shadow-sm'
          }`}
          aria-label="View items below minimum stock threshold"
        >
          <div className="flex items-start gap-2 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                activeFilter === 'low-stock'
                  ? 'bg-amber-700 text-white'
                  : 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300'
              }`}
            >
              <AlertCircle className="w-5 h-5 stroke-[2.4px]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-baseline gap-1">
                <span
                  className={`text-xl font-black ${
                    activeFilter === 'low-stock'
                      ? 'text-white'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {lowStockCount}
                </span>
                <span
                  className={`text-[11px] font-bold ${
                    activeFilter === 'low-stock'
                      ? 'text-amber-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Items
                </span>
              </div>
              <div
                className={`text-[11px] font-bold leading-tight truncate ${
                  activeFilter === 'low-stock'
                    ? 'text-white'
                    : 'text-amber-900 dark:text-amber-300'
                }`}
              >
                Low Stock Alert
              </div>
              <div className="text-[9px] text-amber-700/80 dark:text-amber-400">
                (स्टॉक खत्म होने पर)
              </div>
            </div>
          </div>
          <ChevronRight
            className={`w-4 h-4 shrink-0 ${
              activeFilter === 'low-stock' ? 'text-white' : 'text-slate-400'
            }`}
          />
        </button>
      </div>
    </div>
  );
}
