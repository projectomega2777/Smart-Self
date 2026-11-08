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
      const wholesale = item.cost_price * item.current_stock;
      const retail = item.selling_price * item.current_stock;
      totalWholesaleValuation += wholesale;
      totalRetailValuation += retail;

      const days = calculateDaysUntilExpiry(item.expiry_date);
      if (days < 7 && item.current_stock > 0) {
        capitalAtRisk7d += wholesale;
      } else if (days < 15 && item.current_stock > 0) {
        capitalAtRisk15d += wholesale;
      }

      // Items with excess stock (> 2x min threshold)
      if (item.current_stock > item.min_stock_threshold * 2) {
        deadStockValue += wholesale;
      }

      if (item.current_stock <= 0) {
        outOfStockCount++;
      } else if (item.current_stock <= item.min_stock_threshold) {
        lowStockItemsCount++;
      }
    });

    const grossMargin =
      totalWholesaleValuation > 0
        ? Math.round(((totalRetailValuation - totalWholesaleValuation) / totalRetailValuation) * 100)
        : 18;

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
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs relative overflow-hidden">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
            {t('portal.valWholesale')}
          </span>
          <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 flex items-center justify-center">
            <IndianRupee className="w-4 h-4 stroke-[2.4px]" />
          </div>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-slate-900 dark:text-white">
            {formatCurrency(metrics.totalWholesaleValuation)}
          </span>
          <span className="text-xs text-emerald-700 dark:text-emerald-400 font-bold">
            +{metrics.grossMargin}% {t('portal.valMargin')}
          </span>
        </div>

        <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
          <span>{t('portal.valRetail')}: <strong>{formatCurrency(metrics.totalRetailValuation)}</strong></span>
          <span>{items.length} SKUs</span>
        </div>
      </div>

      {/* 2. Projected Expiry Waste Risk (<7d) */}
      <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-2xl p-4 shadow-xs relative overflow-hidden">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-bold text-red-950 dark:text-red-300 uppercase tracking-wider">
            {t('portal.risk7d')}
          </span>
          <div className="w-8 h-8 rounded-lg bg-red-100 dark:bg-red-900 text-red-600 flex items-center justify-center">
            <ShieldAlert className="w-4 h-4 stroke-[2.4px]" />
          </div>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-red-600 dark:text-red-400">
            {formatCurrency(metrics.capitalAtRisk7d)}
          </span>
          <span className="text-xs text-red-600 font-semibold">&lt;7d Critical</span>
        </div>

        <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
          <span>{t('portal.risk15d')}: <strong>{formatCurrency(metrics.capitalAtRisk15d)}</strong></span>
        </div>
      </div>

      {/* 3. Dead Stock / Capital Locked */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs relative overflow-hidden">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
            {t('portal.deadStock')}
          </span>
          <div className="w-8 h-8 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-600 flex items-center justify-center">
            <Boxes className="w-4 h-4 stroke-[2.4px]" />
          </div>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-amber-600 dark:text-amber-400">
            {formatCurrency(metrics.deadStockValue)}
          </span>
          <span className="text-xs text-slate-500 font-medium">Excess Stock</span>
        </div>

        <div className="text-[11px] text-slate-500 mt-1">
          Stock above 2x minimum threshold
        </div>
      </div>

      {/* 4. Stock Replenishment Urgency */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs relative overflow-hidden">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
            {t('po.orderSummary')}
          </span>
          <div className="w-8 h-8 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-600 flex items-center justify-center">
            <PackageCheck className="w-4 h-4 stroke-[2.4px]" />
          </div>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-blue-600 dark:text-blue-400">
            {metrics.lowStockItemsCount + metrics.outOfStockCount}
          </span>
          <span className="text-xs text-slate-600 dark:text-slate-400 font-semibold">SKUs to Restock</span>
        </div>

        <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
          <span>{metrics.outOfStockCount} {t('portal.outOfStockSkus')}</span>
          <span>{metrics.lowStockItemsCount} {t('portal.lowStockSkus')}</span>
        </div>
      </div>
    </div>
  );
}
