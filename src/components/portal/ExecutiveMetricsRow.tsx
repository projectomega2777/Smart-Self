'use client';

import React, { useMemo } from 'react';
import {
  IndianRupee,
  PackageCheck,
  ShieldAlert,
  Boxes,
} from 'lucide-react';
import { InventoryItem } from '@/lib/types';
import { useLanguage } from '@/context/LanguageContext';
import { calculateDaysUntilExpiry } from '@/lib/utils';

interface ExecutiveMetricsRowProps {
  items: InventoryItem[];
  allBranchesCount?: number;
}

export function ExecutiveMetricsRow({ items }: ExecutiveMetricsRowProps) {
  const { t, formatCurrency } = useLanguage();

  const metrics = useMemo(() => {
    let totalWholesaleValuation = 0;
    let totalRetailValuation = 0;
    let capitalAtRisk7d = 0;
    let capitalAtRisk15d = 0;
    let deadStockValue = 0;
    let lowStockItemsCount = 0;
    let outOfStockCount = 0;

    items.forEach((item) => {
      const stock = Math.max(0, Number(item.current_stock) || 0);
      const cost = Math.max(0, Number(item.cost_price) || 0);
      const selling = Math.max(0, Number(item.selling_price) || 0);
      const wholesale = cost * stock;
      const retail = selling * stock;
      totalWholesaleValuation += wholesale;
      totalRetailValuation += retail;

      const days = calculateDaysUntilExpiry(item.expiry_date);
      if (days < 7 && stock > 0) {
        capitalAtRisk7d += wholesale;
      } else if (days < 15 && stock > 0) {
        capitalAtRisk15d += wholesale;
      }

      // Items with excess stock (> 2x min threshold)
      const minThreshold = Math.max(0, Number(item.min_stock_threshold) || 0);
      if (stock > minThreshold * 2) {
        deadStockValue += wholesale;
      }

      if (stock <= 0) {
        outOfStockCount++;
      } else if (stock <= minThreshold) {
        lowStockItemsCount++;
      }
    });

    const grossMargin =
      totalRetailValuation > 0
        ? Math.round(((totalRetailValuation - totalWholesaleValuation) / totalRetailValuation) * 100)
        : 0;

    return {
      totalWholesaleValuation,
      totalRetailValuation,
      capitalAtRisk7d,
      capitalAtRisk15d,
      deadStockValue,
      lowStockItemsCount,
      outOfStockCount,
      grossMargin,
    };
  }, [items]);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
      {/* 1. Total Active Inventory Valuation */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-2xs relative overflow-hidden">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-[#64748B] dark:text-slate-400 uppercase tracking-wider">
            {t('portal.valWholesale')}
          </span>
          <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-[#14532D] dark:text-emerald-400 flex items-center justify-center">
            <IndianRupee className="w-4 h-4 stroke-[2.2px]" />
          </div>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-[#1E293B] dark:text-white tabular-nums font-mono">
            {formatCurrency(metrics.totalWholesaleValuation)}
          </span>
          <span className="text-xs text-emerald-700 dark:text-emerald-400 font-bold">
            +{metrics.grossMargin}% Markup
          </span>
        </div>

        <div className="text-[11px] text-[#64748B] dark:text-slate-400 mt-1.5 flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-slate-800">
          <span>
            Retail: <strong className="text-slate-800 dark:text-slate-200">{formatCurrency(metrics.totalRetailValuation)}</strong>
          </span>
          <span>{items.length} SKUs</span>
        </div>
      </div>

      {/* 2. Projected Expiry Waste Risk (<7d) */}
      <div className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/60 rounded-xl p-4 shadow-2xs relative overflow-hidden">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-rose-800 dark:text-rose-300 uppercase tracking-wider">
            {t('portal.risk7d')}
          </span>
          <div className="w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <ShieldAlert className="w-4 h-4 stroke-[2.2px]" />
          </div>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-rose-600 dark:text-rose-400 tabular-nums font-mono">
            {formatCurrency(metrics.capitalAtRisk7d)}
          </span>
          <span className="text-xs text-rose-700 dark:text-rose-400 font-semibold">
            Critical
          </span>
        </div>

        <div className="text-[11px] text-[#64748B] dark:text-slate-400 mt-1.5 flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-slate-800">
          <span>&lt;15d Risk: <strong className="text-slate-800 dark:text-slate-200">{formatCurrency(metrics.capitalAtRisk15d)}</strong></span>
          <span>Loss Prevention</span>
        </div>
      </div>

      {/* 3. Dead Stock / Capital Locked */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-2xs relative overflow-hidden">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-[#64748B] dark:text-slate-400 uppercase tracking-wider">
            {t('portal.deadStock')}
          </span>
          <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 flex items-center justify-center">
            <Boxes className="w-4 h-4 stroke-[2.2px]" />
          </div>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-amber-700 dark:text-amber-400 tabular-nums font-mono">
            {formatCurrency(metrics.deadStockValue)}
          </span>
          <span className="text-xs text-[#64748B] dark:text-slate-400 font-medium">
            Overstocked
          </span>
        </div>

        <div className="text-[11px] text-[#64748B] dark:text-slate-400 mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800 truncate">
          &gt;2× Minimum Threshold
        </div>
      </div>

      {/* 4. Stock Replenishment Urgency */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-2xs relative overflow-hidden">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-[#64748B] dark:text-slate-400 uppercase tracking-wider">
            Restock Needed
          </span>
          <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-[#14532D] dark:text-emerald-400 flex items-center justify-center">
            <PackageCheck className="w-4 h-4 stroke-[2.2px]" />
          </div>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-[#14532D] dark:text-emerald-400 tabular-nums font-mono">
            {metrics.lowStockItemsCount + metrics.outOfStockCount}
          </span>
          <span className="text-xs text-[#64748B] dark:text-slate-400 font-semibold">
            SKUs Short
          </span>
        </div>

        <div className="text-[11px] text-[#64748B] dark:text-slate-400 mt-1.5 flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-slate-800">
          <span>{metrics.outOfStockCount} Out of stock</span>
          <span>{metrics.lowStockItemsCount} Low stock</span>
        </div>
      </div>
    </div>
  );
}
