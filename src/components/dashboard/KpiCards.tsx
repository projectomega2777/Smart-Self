'use client';

import React, { useMemo } from 'react';
import {
  Banknote,
  Receipt,
  PackageCheck,
  AlertTriangle,
  ChevronRight,
} from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useInventory } from '@/context/InventoryContext';
import { StorageService } from '@/lib/storage';
import { formatQuantity, sumQuantities } from '@/lib/quantity';

function KpiSkeleton() {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs animate-pulse">
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800" />
        <div className="flex-1 space-y-1.5">
          <div className="h-5 bg-slate-200 dark:bg-slate-700 rounded w-20" />
          <div className="h-3 bg-slate-100 dark:bg-slate-800 rounded w-28" />
        </div>
      </div>
    </div>
  );
}

interface KpiCardsProps {
  loading: boolean;
  onClickLowStock?: () => void;
}

export function KpiCards({ loading, onClickLowStock }: KpiCardsProps) {
  const { t, formatCurrency } = useLanguage();
  const { items, lowStockCount } = useInventory();

  const metrics = useMemo(() => {
    const sales = StorageService.getSalesTransactions();
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const yesterdayStart = todayStart - 86400000;

    // Real recorded sales today
    const recordedTodaySales = sales
      .filter((s) => s.created_at >= todayStart)
      .reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0);

    // Real recorded transactions today
    const recordedTodayTransactions = sales.filter((s) => s.created_at >= todayStart).length;

    // Real recorded sales yesterday (for legitimate comparison)
    const recordedYesterdaySales = sales
      .filter((s) => s.created_at >= yesterdayStart && s.created_at < todayStart)
      .reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0);

    const recordedYesterdayTransactions = sales.filter(
      (s) => s.created_at >= yesterdayStart && s.created_at < todayStart
    ).length;

    // Total physical units currently in stock across all inventory items
    const totalStockQty = sumQuantities(
      items.map((item) => Math.max(0, Number(item.current_stock) || 0))
    );

    // Dynamic sales comparison only if legitimate historical data exists
    let salesComparison: string | null = null;
    let isSalesPositive: boolean | null = null;
    if (recordedYesterdaySales > 0) {
      const diffPct = Math.round(
        ((recordedTodaySales - recordedYesterdaySales) / recordedYesterdaySales) * 100
      );
      salesComparison = `${diffPct >= 0 ? '+' : ''}${diffPct}% vs yesterday`;
      isSalesPositive = diffPct >= 0;
    } else if (recordedTodaySales > 0) {
      salesComparison = 'Recorded today';
      isSalesPositive = true;
    }

    let txnComparison: string | null = null;
    let isTxnPositive: boolean | null = null;
    if (recordedYesterdayTransactions > 0) {
      const diff = recordedTodayTransactions - recordedYesterdayTransactions;
      txnComparison = `${diff >= 0 ? '+' : ''}${diff} vs yesterday`;
      isTxnPositive = diff >= 0;
    } else if (recordedTodayTransactions > 0) {
      txnComparison = `${recordedTodayTransactions} today`;
      isTxnPositive = true;
    }

    return {
      todaySales: recordedTodaySales,
      todayTransactions: recordedTodayTransactions,
      itemsInStock: totalStockQty,
      lowStockAlerts: lowStockCount || 0,
      salesComparison,
      isSalesPositive,
      txnComparison,
      isTxnPositive,
    };
  }, [items, lowStockCount]);

  if (loading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiSkeleton />
        <KpiSkeleton />
        <KpiSkeleton />
        <KpiSkeleton />
      </div>
    );
  }

  const cards = [
    {
      id: 'sales',
      icon: Banknote,
      label: t('dashboard.todaySales') || "Today's Sales",
      value: formatCurrency(metrics.todaySales),
      change: metrics.salesComparison,
      isPositive: metrics.isSalesPositive,
    },
    {
      id: 'transactions',
      icon: Receipt,
      label: t('dashboard.transactions') || 'Counter Receipts',
      value: String(metrics.todayTransactions),
      change: metrics.txnComparison,
      isPositive: metrics.isTxnPositive,
    },
    {
      id: 'stock',
      icon: PackageCheck,
      label: t('dashboard.itemsInStock') || 'Units In Stock',
      value: formatQuantity(metrics.itemsInStock),
      change: `${items.length} unique items`,
      isPositive: null,
    },
    {
      id: 'alerts',
      icon: AlertTriangle,
      label: t('dashboard.lowStockAlerts') || 'Low Stock Items',
      value: String(metrics.lowStockAlerts),
      change: metrics.lowStockAlerts > 0 ? `${metrics.lowStockAlerts} items need restock` : 'Stock healthy',
      isPositive: metrics.lowStockAlerts === 0,
      showChevron: true,
      onClick: onClickLowStock,
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.id}
            onClick={card.onClick}
            className={`group bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs transition-all ${
              card.onClick
                ? 'cursor-pointer hover:border-[#14532D]/40 dark:hover:border-emerald-500/40 hover:shadow-sm active:scale-[0.99]'
                : 'cursor-default'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-100 dark:border-slate-700 flex items-center justify-center shrink-0">
                <Icon className="w-4 h-4 stroke-[1.5px]" />
              </div>
              {card.showChevron && (
                <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-200 transition-colors shrink-0" />
              )}
            </div>

            <div className="mt-3">
              <div className="text-[28px] font-semibold leading-[1.15] text-[#1E293B] dark:text-white tracking-tight font-mono tabular-nums">
                {card.value}
              </div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[13px] text-[#64748B] dark:text-slate-400 font-medium truncate">
                  {card.label}
                </span>
                {card.change && (
                  <span
                    className={`text-[13px] font-mono tabular-nums shrink-0 ${
                      card.isPositive === true
                        ? 'text-[#14532D] dark:text-emerald-400 font-medium'
                        : card.isPositive === false
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {card.change}
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
