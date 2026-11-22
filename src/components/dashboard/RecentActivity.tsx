'use client';

import React, { useMemo } from 'react';
import {
  Receipt,
  Package,
  AlertTriangle,
  User,
  Clock,
} from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { StorageService } from '@/lib/storage';
import { DashboardActivity } from '@/lib/types';

function ActivitySkeleton() {
  return (
    <div className="flex items-center gap-2.5 py-2.5 animate-pulse">
      <div className="w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-800" />
      <div className="flex-1 space-y-1">
        <div className="h-3 bg-slate-200 dark:bg-slate-700 rounded w-28" />
        <div className="h-2.5 bg-slate-100 dark:bg-slate-800 rounded w-36" />
      </div>
      <div className="h-3 bg-slate-200 dark:bg-slate-700 rounded w-12" />
    </div>
  );
}

interface RecentActivityProps {
  loading: boolean;
}

export function RecentActivity({ loading }: RecentActivityProps) {
  const { t, formatCurrency } = useLanguage();

  const activities = useMemo(() => {
    return StorageService.getActivities().slice(0, 5);
  }, []);

  const formatActivityTime = (timestamp: string | number) => {
    const d = new Date(timestamp);
    if (isNaN(d.getTime())) return String(timestamp);
    return d.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  };

  const getIcon = (type: DashboardActivity['type']) => {
    switch (type) {
      case 'sale':
        return Receipt;
      case 'stock_update':
        return Package;
      case 'low_stock':
        return AlertTriangle;
      case 'member':
        return User;
      default:
        return Receipt;
    }
  };

  if (loading) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-28 mb-3 animate-pulse" />
        <ActivitySkeleton />
        <ActivitySkeleton />
        <ActivitySkeleton />
        <ActivitySkeleton />
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs h-full flex flex-col justify-between">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B] dark:text-white">
          <Clock className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400 stroke-[1.5px]" />
          <span>Counter Ledger Log</span>
        </div>
        <span className="text-[10px] font-mono text-[#64748B] dark:text-slate-400">
          Today
        </span>
      </div>

      {/* Activity list */}
      <div className="flex-1 divide-y divide-slate-100 dark:divide-slate-800 mt-1">
        {activities.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">
            {t('dashboard.noActivity') || 'No transactions logged yet today.'}
          </div>
        ) : (
          activities.map((item) => {
            const Icon = getIcon(item.type);
            return (
              <div
                key={item.id}
                className="py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-md bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-100 dark:border-slate-700 flex items-center justify-center shrink-0">
                    <Icon className="w-3.5 h-3.5 stroke-[1.5px]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#1E293B] dark:text-white truncate">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                      {item.subtitle}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  {item.amount !== undefined && (
                    <div className="font-mono tabular-nums text-xs font-semibold text-[#1E293B] dark:text-white">
                      {formatCurrency(item.amount)}
                    </div>
                  )}
                  <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                    {formatActivityTime(item.timestamp)}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
