'use client';

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
} from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useInventory } from '@/context/InventoryContext';
import { formatQuantity } from '@/lib/quantity';

function StockAlertSkeleton() {
  return (
    <div className="flex items-center gap-3 py-2.5 animate-pulse">
      <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800" />
      <div className="flex-1 space-y-1">
        <div className="h-3 bg-slate-200 dark:bg-slate-700 rounded w-28" />
        <div className="h-2.5 bg-slate-100 dark:bg-slate-800 rounded w-16" />
      </div>
      <div className="h-5 bg-slate-200 dark:bg-slate-700 rounded w-10" />
    </div>
  );
}

interface StockAlertsProps {
  loading: boolean;
  onViewAll?: () => void;
}

export function StockAlerts({ loading, onViewAll }: StockAlertsProps) {
  const { t } = useLanguage();
  const { items } = useInventory();

  const lowStockItems = useMemo(() => {
    return items
      .filter(
        (item) =>
          Math.max(0, Number(item.current_stock) || 0) <=
          Math.max(0, Number(item.min_stock_threshold) || 0)
      )
      .sort((a, b) => a.current_stock - b.current_stock)
      .slice(0, 4);
  }, [items]);

  if (loading) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-28 mb-3 animate-pulse" />
        <StockAlertSkeleton />
        <StockAlertSkeleton />
        <StockAlertSkeleton />
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B] dark:text-white">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 stroke-[1.5px]" />
          <span>Low Stock Alerts</span>
        </div>
        {lowStockItems.length > 0 && (
          <button
            type="button"
            onClick={onViewAll}
            className="text-[11px] font-mono text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white flex items-center gap-0.5 transition-colors"
          >
            <span>View All</span>
            <ChevronRight className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Alert items */}
      <div className="flex-1 mt-1">
        {lowStockItems.length === 0 ? (
          <div className="py-8 text-center">
            <CheckCircle2 className="w-6 h-6 mx-auto text-[#14532D]/70 dark:text-emerald-400/80 mb-1.5 stroke-[1.5px]" />
            <p className="text-xs text-[#64748B] dark:text-slate-400">
              All items are above minimum stock threshold.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {lowStockItems.map((item) => {
              const stock = Math.max(0, Number(item.current_stock) || 0);
              const min = Math.max(1, Number(item.min_stock_threshold) || 1);
              const isCritical = stock <= 1;

              return (
                <div
                  key={item.id}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-[#1E293B] dark:text-white truncate">
                      {item.name}
                    </p>
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400 font-mono mt-0.5 truncate">
                      {item.category}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <span
                      className={`inline-block px-1.5 py-0.5 text-[11px] font-mono tabular-nums rounded border ${
                        isCritical
                          ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                          : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                      }`}
                    >
                      {formatQuantity(stock)} / {formatQuantity(min)} {item.unit}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
