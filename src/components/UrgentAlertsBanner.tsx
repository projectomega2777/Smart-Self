'use client';

import React from 'react';
import { AlertTriangle, AlertCircle, ChevronRight, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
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
  const { t } = useLanguage();
  const hasUrgentIssues = expiringCount > 0 || lowStockCount > 0;

  if (!hasUrgentIssues) {
    return (
      <div className="bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 rounded-2xl p-4 flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-900 flex items-center justify-center shrink-0">
          <CheckCircle2 className="w-6 h-6 text-emerald-700 dark:text-emerald-400 stroke-[2.2px]" />
        </div>
        <div>
          <h2 className="text-[14px] font-semibold leading-[1.4] text-emerald-950 dark:text-emerald-200">
            {t('alerts.allGoodTitle')}
          </h2>
          <p className="text-[13px] text-emerald-800/80 dark:text-emerald-400 mt-1">
            {t('alerts.allGoodDesc')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-2xl p-3.5 shadow-sm space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-red-600"></span>
          <h2 className="text-[14px] font-semibold leading-[1.4] text-slate-900 dark:text-white flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-red-600 inline" />
            <span>{t('alerts.title')}</span>
          </h2>
        </div>

        {activeFilter !== 'all' && (
          <button
            onClick={() => {
              triggerHaptic(15);
              onFilterChange('all');
            }}
            type="button"
            className="text-[13px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline underline-offset-2"
          >
            {t('alerts.clearFilter')}
          </button>
        )}
      </div>

      {/* Grid with 2 large high-contrast alert buttons - 48px+ touch targets */}
      <div className="grid grid-cols-2 gap-2.5">
        {/* Critical Expiry Alert (< 7 days) */}
        <button
          onClick={() => {
            triggerHaptic(20);
            onFilterChange(activeFilter === 'expiring' ? 'all' : 'expiring');
          }}
          type="button"
          className={`min-h-[64px] p-2.5 rounded-xl text-left transition-all border flex items-center justify-between active:scale-95 ${
            activeFilter === 'expiring'
              ? 'bg-red-600 text-white border-red-700 shadow-md ring-2 ring-red-400 dark:ring-red-600'
              : 'bg-red-50/50 dark:bg-red-950/20 border-red-200 dark:border-red-900/40 hover:border-red-400 shadow-sm'
          }`}
          aria-label={t('alerts.expiringBanner')}
        >
          <div className="flex items-start gap-2 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                activeFilter === 'expiring'
                  ? 'bg-red-700 text-white'
                  : 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300'
              }`}
            >
              <AlertTriangle className="w-4 h-4 stroke-[2.4px]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-baseline gap-1">
                <span
                  className={`text-[30px] font-semibold leading-[1.15] ${
                    activeFilter === 'expiring'
                      ? 'text-white'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {expiringCount}
                </span>
                <span
                  className={`text-[13px] font-medium ${
                    activeFilter === 'expiring'
                      ? 'text-red-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t('common.items')}
                </span>
              </div>
              <div
                className={`text-[13px] font-medium leading-[1.3] truncate ${
                  activeFilter === 'expiring'
                    ? 'text-white'
                    : 'text-red-950 dark:text-red-200'
                }`}
              >
                {t('alerts.expiringBanner')}
              </div>
              <div className="text-[12px] text-red-700/80 dark:text-red-400">
                {t('alerts.expiringSub')}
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
          className={`min-h-[64px] p-2.5 rounded-xl text-left transition-all border flex items-center justify-between active:scale-95 ${
            activeFilter === 'low-stock'
              ? 'bg-amber-600 text-white border-amber-700 shadow-md ring-2 ring-amber-400 dark:ring-amber-600'
              : 'bg-amber-50/50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/40 hover:border-amber-400 shadow-sm'
          }`}
          aria-label={t('alerts.lowStockBanner')}
        >
          <div className="flex items-start gap-2 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                activeFilter === 'low-stock'
                  ? 'bg-amber-700 text-white'
                  : 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300'
              }`}
            >
              <AlertCircle className="w-4 h-4 stroke-[2.4px]" />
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
                  className={`text-[10px] font-bold ${
                    activeFilter === 'low-stock'
                      ? 'text-amber-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t('common.items')}
                </span>
              </div>
              <div
                className={`text-[13px] font-medium leading-[1.3] truncate ${
                  activeFilter === 'low-stock'
                    ? 'text-white'
                    : 'text-amber-950 dark:text-amber-200'
                }`}
              >
                {t('alerts.lowStockBanner')}
              </div>
              <div className="text-[9px] text-amber-700/80 dark:text-amber-400">
                {t('alerts.lowStockSub')}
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