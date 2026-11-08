'use client';

import React, { useState, useMemo } from 'react';
import {
  Search,
  ArrowUpDown,
  Edit2,
  Trash2,
  Clock,
  FileSpreadsheet,
} from 'lucide-react';
import { InventoryItem } from '@/lib/types';
import { CATEGORIES } from '@/lib/sample-data';
import { useLanguage } from '@/context/LanguageContext';
import {
  calculateDaysUntilExpiry,
  getExpiryStatus,
  triggerHaptic,
} from '@/lib/utils';

interface MasterInventoryGridProps {
  items: InventoryItem[];
  onAdjustStock: (id: string, delta: number) => void;
  onEditItem: (item: InventoryItem) => void;
  onDeleteItem: (id: string) => void;
  onAddToPo?: (item: InventoryItem) => void;
}

type SortField = 'expiry_date' | 'current_stock' | 'name' | 'valuation' | 'margin';

export function MasterInventoryGrid({
  items,
  onAdjustStock,
  onEditItem,
  onDeleteItem,
  onAddToPo,
}: MasterInventoryGridProps) {
  const { t, formatCurrency, formatDate } = useLanguage();
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [statusFilter, setStatusFilter] = useState<'all' | 'critical' | 'warning' | 'low-stock'>('all');
  const [sortField, setSortField] = useState<SortField>('expiry_date');
  const [sortAsc, setSortAsc] = useState(true);

  // Filtered & Sorted items
  const processedItems = useMemo(() => {
    return items
      .filter((item) => {
        // Search
        if (search.trim()) {
          const q = search.toLowerCase();
          const matches =
            item.name.toLowerCase().includes(q) ||
            item.category.toLowerCase().includes(q) ||
            item.batch_number?.toLowerCase().includes(q) ||
            item.barcode?.includes(q);
          if (!matches) return false;
        }

        // Category
        if (selectedCategory !== 'All' && item.category !== selectedCategory) {
          return false;
        }

        // Status
        const days = calculateDaysUntilExpiry(item.expiry_date);
        if (statusFilter === 'critical') return days < 7;
        if (statusFilter === 'warning') return days >= 7 && days < 15;
        if (statusFilter === 'low-stock') return item.current_stock <= item.min_stock_threshold;

        return true;
      })
      .sort((a, b) => {
        let valA: any = a.expiry_date;
        let valB: any = b.expiry_date;

        if (sortField === 'name') {
          valA = a.name.toLowerCase();
          valB = b.name.toLowerCase();
        } else if (sortField === 'current_stock') {
          valA = a.current_stock;
          valB = b.current_stock;
        } else if (sortField === 'valuation') {
          valA = a.cost_price * a.current_stock;
          valB = b.cost_price * b.current_stock;
        } else if (sortField === 'margin') {
          valA = ((a.selling_price - a.cost_price) / a.selling_price) * 100;
          valB = ((b.selling_price - b.cost_price) / b.selling_price) * 100;
        }

        if (valA < valB) return sortAsc ? -1 : 1;
        if (valA > valB) return sortAsc ? 1 : -1;
        return 0;
      });
  }, [items, search, selectedCategory, statusFilter, sortField, sortAsc]);

  const handleSort = (field: SortField) => {
    triggerHaptic(15);
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  const exportCsv = () => {
    triggerHaptic(25);
    const headers = [
      'Name',
      'Category',
      'Current Stock',
      'Unit',
      'Min Threshold',
      'Cost Price (Rs)',
      'Selling Price (Rs)',
      'Expiry Date',
      'Days Left',
      'Batch No',
    ];
    const rows = processedItems.map((it) => [
      `"${it.name}"`,
      `"${it.category}"`,
      it.current_stock,
      `"${it.unit}"`,
      it.min_stock_threshold,
      it.cost_price,
      it.selling_price,
      it.expiry_date,
      calculateDaysUntilExpiry(it.expiry_date),
      `"${it.batch_number || ''}"`,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `kirana_inventory_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-4">
      {/* Controls Bar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        {/* Search */}
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('portal.searchTable')}
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold outline-none focus:border-emerald-700 dark:focus:border-emerald-500"
          />
        </div>

        {/* Category Selector & Filters */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0 no-scrollbar">
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-white outline-none"
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat === 'All' ? t('portal.categoryFilter') : cat}
              </option>
            ))}
          </select>

          {/* Status Quick Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-white outline-none"
          >
            <option value="all">{t('common.all')} {t('common.status')}</option>
            <option value="critical">🔴 &lt;7d Critical Expiry</option>
            <option value="warning">🟡 &lt;15d Warning Expiry</option>
            <option value="low-stock">⚠️ Low Stock</option>
          </select>

          {/* Export CSV Button */}
          <button
            type="button"
            onClick={exportCsv}
            className="min-h-[44px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 border border-slate-300 dark:border-slate-700 shrink-0 active:scale-95 transition-all"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>{t('portal.exportCsv')}</span>
          </button>
        </div>
      </div>

      {/* Table Grid */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-100 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 font-bold uppercase tracking-wider">
              <th
                onClick={() => handleSort('name')}
                className="py-3 px-3 cursor-pointer hover:text-slate-900 dark:hover:text-white"
              >
                <div className="flex items-center gap-1">
                  <span>{t('portal.colProduct')}</span>
                  <ArrowUpDown className="w-3 h-3" />
                </div>
              </th>
              <th className="py-3 px-3">{t('portal.colCategory')}</th>
              <th
                onClick={() => handleSort('current_stock')}
                className="py-3 px-3 cursor-pointer hover:text-slate-900 dark:hover:text-white text-center"
              >
                <div className="flex items-center justify-center gap-1">
                  <span>{t('portal.colStock')}</span>
                  <ArrowUpDown className="w-3 h-3" />
                </div>
              </th>
              <th className="py-3 px-3">{t('portal.colCost')} / {t('portal.colMrp')}</th>
              <th
                onClick={() => handleSort('margin')}
                className="py-3 px-3 cursor-pointer hover:text-slate-900 dark:hover:text-white text-center"
              >
                <div className="flex items-center justify-center gap-1">
                  <span>{t('portal.colMargin')}</span>
                  <ArrowUpDown className="w-3 h-3" />
                </div>
              </th>
              <th
                onClick={() => handleSort('expiry_date')}
                className="py-3 px-3 cursor-pointer hover:text-slate-900 dark:hover:text-white"
              >
                <div className="flex items-center gap-1">
                  <span>{t('portal.colExpiry')}</span>
                  <ArrowUpDown className="w-3 h-3" />
                </div>
              </th>
              <th className="py-3 px-3 text-right">{t('portal.colActions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {processedItems.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-500 font-semibold">
                  {t('dashboard.noItemsFound')}
                </td>
              </tr>
            ) : (
              processedItems.map((item) => {
                const days = calculateDaysUntilExpiry(item.expiry_date);
                const expiryStatus = getExpiryStatus(days);
                const isLowStock = item.current_stock <= item.min_stock_threshold;
                const marginPercent = Math.round(
                  ((item.selling_price - item.cost_price) / item.selling_price) * 100
                );

                return (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    {/* Name & Batch */}
                    <td className="py-3 px-3 font-bold text-slate-900 dark:text-white">
                      <div className="flex items-center gap-2">
                        <span>{item.name}</span>
                        {item.batch_number && (
                          <span className="text-[10px] text-slate-400 font-mono">
                            [{item.batch_number}]
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Category */}
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                      <span className="bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded text-[11px] font-semibold">
                        {item.category}
                      </span>
                    </td>

                    {/* Stock Counter */}
                    <td className="py-3 px-3 text-center">
                      <div className="inline-flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 rounded-lg p-1 border border-slate-200 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(15);
                            onAdjustStock(item.id, -1);
                          }}
                          disabled={item.current_stock <= 0}
                          className="w-6 h-6 rounded bg-white dark:bg-slate-700 font-bold flex items-center justify-center text-slate-800 dark:text-white disabled:opacity-30"
                        >
                          -
                        </button>
                        <span
                          className={`font-bold min-w-[28px] text-center ${
                            isLowStock ? 'text-red-600' : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {item.current_stock}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(15);
                            onAdjustStock(item.id, 1);
                          }}
                          className="w-6 h-6 rounded bg-emerald-800 dark:bg-emerald-700 text-white font-bold flex items-center justify-center"
                        >
                          +
                        </button>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        Min: {item.min_stock_threshold} {item.unit}
                      </div>
                    </td>

                    {/* Pricing */}
                    <td className="py-3 px-3">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {formatCurrency(item.selling_price)}{' '}
                        <span className="text-[10px] text-slate-400 font-normal">
                          / {formatCurrency(item.cost_price)} cost
                        </span>
                      </div>
                    </td>

                    {/* Margin */}
                    <td className="py-3 px-3 text-center">
                      <span
                        className={`font-bold text-xs px-2 py-0.5 rounded-full ${
                          marginPercent >= 20
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                        }`}
                      >
                        {marginPercent}%
                      </span>
                    </td>

                    {/* Expiry Status Badge */}
                    <td className="py-3 px-3">
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                          expiryStatus === 'critical'
                            ? 'bg-red-600 text-white'
                            : expiryStatus === 'warning'
                            ? 'bg-amber-500 text-slate-950'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        }`}
                      >
                        <Clock className="w-3 h-3" />
                        <span>
                          {days <= 0 ? 'EXPIRED' : `${days}d left`} ({formatDate(item.expiry_date)})
                        </span>
                      </span>
                    </td>

                    {/* Actions */}
                    <td className="py-3 px-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {isLowStock && onAddToPo && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic(15);
                              onAddToPo(item);
                            }}
                            className="px-2 py-1 rounded bg-blue-100 hover:bg-blue-200 text-blue-800 text-[11px] font-bold"
                            title="Add to PO"
                          >
                            + PO
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(15);
                            onEditItem(item);
                          }}
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                          title={t('common.edit')}
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(20);
                            if (confirm(`${t('common.delete')} ${item.name}?`)) onDeleteItem(item.id);
                          }}
                          className="p-1.5 rounded-lg bg-red-100 hover:bg-red-200 dark:bg-red-950 text-red-700 dark:text-red-300"
                          title={t('common.delete')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-500 font-semibold pt-1">
        <span>
          {t('dashboard.showingItems', { count: processedItems.length, total: items.length })}
        </span>
        <span>Real-time cross-tab sync active</span>
      </div>
    </div>
  );
}
