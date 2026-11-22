'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Search,
  ArrowUpDown,
  Edit2,
  Trash2,
  Clock,
  FileSpreadsheet,
  Eye,
  Plus,
  QrCode,
  Package,
  PackageOpen,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  X,
  Filter,
} from 'lucide-react';
import { InventoryItem } from '@/lib/types';
import {
  CATEGORIES,
  categoryTranslationKey,
  unitTranslationKey,
} from '@/lib/categories';
import { useLanguage } from '@/context/LanguageContext';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ProductDetailModal } from './ProductDetailModal';
import {
  calculateDaysUntilExpiry,
  getExpiryStatus,
  triggerHaptic,
} from '@/lib/utils';
import { formatQuantity } from '@/lib/quantity';

interface MasterInventoryGridProps {
  items: InventoryItem[];
  loading?: boolean;
  onAdjustStock: (id: string, delta: number) => void;
  onEditItem: (item: InventoryItem) => void;
  onDeleteItem: (id: string) => void | Promise<void>;
  onAddToPo?: (item: InventoryItem) => void;
  onOpenAddModal?: () => void;
}

type SortField =
  | 'expiry_date'
  | 'current_stock'
  | 'name'
  | 'valuation'
  | 'margin';

type StockStatusFilter =
  | 'all'
  | 'in-stock'
  | 'low-stock'
  | 'out-of-stock'
  | 'critical'
  | 'warning';

export function MasterInventoryGrid({
  items,
  loading = false,
  onAdjustStock,
  onEditItem,
  onDeleteItem,
  onAddToPo,
  onOpenAddModal,
}: MasterInventoryGridProps) {
  const { t, formatCurrency, formatDate } = useLanguage();
  const { user } = useAuth();
  const toast = useToast();

  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [statusFilter, setStatusFilter] = useState<StockStatusFilter>('all');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortAsc, setSortAsc] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<InventoryItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [selectedDetailItem, setSelectedDetailItem] = useState<InventoryItem | null>(null);

  const isOwnerOrManager =
    !user || user.role === 'owner' || user.role === 'manager';

  // Filtered & Sorted items
  const processedItems = useMemo(() => {
    return items
      .filter((item) => {
        // Multi-field search: Name, Category, SKU, Barcode, Batch Number
        if (search.trim()) {
          const q = search.toLowerCase().trim();
          const matches =
            item.name.toLowerCase().includes(q) ||
            item.category.toLowerCase().includes(q) ||
            (item.batch_number && item.batch_number.toLowerCase().includes(q)) ||
            (item.barcode && item.barcode.includes(q));
          if (!matches) return false;
        }

        // Category filter
        if (selectedCategory !== 'All' && item.category !== selectedCategory) {
          return false;
        }

        // Status filter
        const days = calculateDaysUntilExpiry(item.expiry_date);
        const isOutOfStock = item.current_stock <= 0;
        const isLowStock =
          !isOutOfStock && item.current_stock <= item.min_stock_threshold;
        const isInStock = item.current_stock > item.min_stock_threshold;

        if (statusFilter === 'in-stock') return isInStock;
        if (statusFilter === 'low-stock') return isLowStock;
        if (statusFilter === 'out-of-stock') return isOutOfStock;
        if (statusFilter === 'critical') return days < 7;
        if (statusFilter === 'warning') return days >= 7 && days < 15;

        return true;
      })
      .sort((a, b) => {
        let valA: any = a.name.toLowerCase();
        let valB: any = b.name.toLowerCase();

        if (sortField === 'expiry_date') {
          valA = a.expiry_date || '9999-99-99';
          valB = b.expiry_date || '9999-99-99';
        } else if (sortField === 'current_stock') {
          valA = a.current_stock;
          valB = b.current_stock;
        } else if (sortField === 'valuation') {
          valA = a.cost_price * a.current_stock;
          valB = b.cost_price * b.current_stock;
        } else if (sortField === 'margin') {
          valA =
            a.selling_price > 0
              ? ((a.selling_price - a.cost_price) / a.selling_price) * 100
              : 0;
          valB =
            b.selling_price > 0
              ? ((b.selling_price - b.cost_price) / b.selling_price) * 100
              : 0;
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

  const handleResetFilters = () => {
    triggerHaptic(15);
    setSearch('');
    setSelectedCategory('All');
    setStatusFilter('all');
  };

  const exportCsv = () => {
    triggerHaptic(25);
    if (processedItems.length === 0) {
      toast.info('messages.exportEmpty');
      return;
    }

    const headers = [
      'Product Name',
      'SKU / Barcode',
      'Category',
      'Current Stock',
      'Unit',
      'Min Stock Threshold',
      'Cost Price (₹)',
      'Selling Price (₹)',
      'Expiry Date',
      'Days Left',
      'Batch No',
    ];
    const rows = processedItems.map((it) => [
      `"${it.name.replace(/"/g, '""')}"`,
      `"${it.barcode || it.batch_number || ''}"`,
      `"${it.category}"`,
      it.current_stock,
      `"${it.unit}"`,
      it.min_stock_threshold,
      it.cost_price,
      it.selling_price,
      it.expiry_date || '',
      calculateDaysUntilExpiry(it.expiry_date),
      `"${it.batch_number || ''}"`,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,\uFEFF' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `kirana_inventory_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('messages.exportSuccess');
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      await onDeleteItem(pendingDelete.id);
      setPendingDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 shadow-2xs space-y-4 text-[#1E293B] dark:text-slate-100">
      {/* ── Toolbar: Search & Filters ────────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        {/* Unified Search Input */}
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search products by name, SKU, barcode, batch..."
            aria-label="Search master inventory"
            className="w-full h-10 pl-10 pr-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-[#1E293B] dark:text-white placeholder:text-[#64748B] dark:placeholder:text-slate-400 outline-none focus:border-[#14532D] dark:focus:border-emerald-500 transition-colors"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#1E293B] dark:text-slate-400 dark:hover:text-white"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Filter Dropdowns & Action Controls */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0 no-scrollbar">
          {/* Category Filter */}
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            aria-label={t('portal.categoryFilter')}
            className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-[#1E293B] dark:text-slate-200 outline-none focus:border-[#14532D] dark:focus:border-emerald-500 cursor-pointer"
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat === 'All'
                  ? 'All Categories'
                  : t(categoryTranslationKey(cat))}
              </option>
            ))}
          </select>

          {/* Stock Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StockStatusFilter)}
            aria-label="Stock status filter"
            className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-[#1E293B] dark:text-slate-200 outline-none focus:border-[#14532D] dark:focus:border-emerald-500 cursor-pointer"
          >
            <option value="all">All Statuses</option>
            <option value="in-stock">In Stock (Healthy)</option>
            <option value="low-stock">Low Stock (Restock)</option>
            <option value="out-of-stock">Out of Stock (Zero)</option>
            <option value="critical">Critical Expiry (&lt;7d)</option>
            <option value="warning">Expiring Soon (&lt;15d)</option>
          </select>

          {/* Scanner Shortcut */}
          <Link
            href="/scan"
            className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5 shrink-0 transition-colors"
            title="Scan product barcode"
          >
            <QrCode className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
            <span className="hidden sm:inline">Scan</span>
          </Link>

          {/* Export CSV Button */}
          <button
            type="button"
            onClick={exportCsv}
            className="h-10 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5 shrink-0 transition-colors shadow-2xs"
            title="Export filtered table as CSV"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Active Filter Indicators */}
      {(selectedCategory !== 'All' || statusFilter !== 'all' || search) && (
        <div className="flex items-center justify-between text-xs text-[#64748B] dark:text-slate-400 pt-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span>Filtered:</span>
            {search && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 text-[11px] font-mono">
                Query: &quot;{search}&quot;
              </span>
            )}
            {selectedCategory !== 'All' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 text-[11px]">
                {selectedCategory}
              </span>
            )}
            {statusFilter !== 'all' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 text-[11px] capitalize">
                {statusFilter.replace('-', ' ')}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleResetFilters}
            className="text-xs text-[#14532D] dark:text-emerald-400 font-semibold hover:underline"
          >
            Reset Filters
          </button>
        </div>
      )}

      {/* ── Table Container ────────────────────────────────────────────── */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#F8FAF9] dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-[#64748B] dark:text-slate-400 font-medium text-[13px] tracking-wider">
              <th
                onClick={() => handleSort('name')}
                className="py-3 px-3.5 cursor-pointer hover:text-[#1E293B] dark:hover:text-white select-none"
              >
                <div className="flex items-center gap-1.5">
                  <span>Product &amp; SKU</span>
                  <ArrowUpDown className="w-3 h-3" />
                </div>
              </th>
              <th className="py-3 px-3">Category</th>
              <th
                onClick={() => handleSort('current_stock')}
                className="py-3 px-3 cursor-pointer hover:text-[#1E293B] dark:hover:text-white text-center select-none"
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span>Available Stock</span>
                  <ArrowUpDown className="w-3 h-3" />
                </div>
              </th>
              <th className="py-3 px-3 text-center">Status</th>
              <th
                onClick={() => handleSort('margin')}
                className="py-3 px-3 cursor-pointer hover:text-[#1E293B] dark:hover:text-white select-none"
              >
                <div className="flex items-center gap-1.5">
                  <span>Selling / Cost</span>
                  <ArrowUpDown className="w-3 h-3" />
                </div>
              </th>
              <th
                onClick={() => handleSort('expiry_date')}
                className="py-3 px-3 cursor-pointer hover:text-[#1E293B] dark:hover:text-white select-none"
              >
                <div className="flex items-center gap-1.5">
                  <span>Expiry / Shelf Life</span>
                  <ArrowUpDown className="w-3 h-3" />
                </div>
              </th>
              <th className="py-3 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {/* Loading Skeleton */}
            {loading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={`skeleton-${i}`} className="animate-pulse">
                  <td className="py-3.5 px-3.5">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-lg bg-slate-200" />
                      <div className="space-y-1">
                        <div className="w-32 h-3.5 bg-slate-200 rounded" />
                        <div className="w-20 h-2.5 bg-slate-100 rounded" />
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 px-3">
                    <div className="w-16 h-5 bg-slate-200 rounded-md" />
                  </td>
                  <td className="py-3.5 px-3">
                    <div className="w-24 h-7 bg-slate-200 rounded-lg mx-auto" />
                  </td>
                  <td className="py-3.5 px-3">
                    <div className="w-20 h-5 bg-slate-200 rounded-full mx-auto" />
                  </td>
                  <td className="py-3.5 px-3">
                    <div className="w-20 h-3.5 bg-slate-200 rounded" />
                  </td>
                  <td className="py-3.5 px-3">
                    <div className="w-24 h-5 bg-slate-200 rounded-full" />
                  </td>
                  <td className="py-3.5 px-3 text-right">
                    <div className="w-16 h-7 bg-slate-200 rounded-lg ml-auto" />
                  </td>
                </tr>
              ))
            ) : processedItems.length === 0 ? (
              /* Rich Empty State */
              <tr>
                <td colSpan={7} className="py-12 px-4 text-center">
                  <div className="max-w-sm mx-auto space-y-2.5">
                    <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-[#64748B] mx-auto">
                      <PackageOpen className="w-5 h-5 stroke-[1.5px]" />
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold text-[#1E293B]">
                        No matching inventory found
                      </h4>
                      <p className="text-[11px] text-[#64748B] mt-0.5">
                        {search || selectedCategory !== 'All' || statusFilter !== 'all'
                          ? 'Try adjusting your search query or clear the active filters.'
                          : 'Your store inventory is currently empty. Add your first stock item.'}
                      </p>
                    </div>
                    {search || selectedCategory !== 'All' || statusFilter !== 'all' ? (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-[#1E293B] inline-flex items-center gap-1.5 transition-colors shadow-2xs"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Clear Filters</span>
                      </button>
                    ) : onOpenAddModal ? (
                      <button
                        type="button"
                        onClick={onOpenAddModal}
                        className="h-8 px-3.5 rounded-lg bg-[#14532D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shadow-2xs"
                      >
                        <Plus className="w-3.5 h-3.5 stroke-[2.5px]" />
                        <span>Add Stock Item</span>
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ) : (
              /* Product Table Rows */
              processedItems.map((item) => {
                const days = calculateDaysUntilExpiry(item.expiry_date);
                const expiryStatus = getExpiryStatus(days);
                const isOutOfStock = item.current_stock <= 0;
                const isLowStock =
                  !isOutOfStock && item.current_stock <= item.min_stock_threshold;
                const marginPercent =
                  item.selling_price > 0
                    ? Math.round(
                        ((item.selling_price - item.cost_price) /
                          item.selling_price) *
                          100
                      )
                    : 0;

                const skuCode = item.barcode || item.batch_number || null;

                return (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60 transition-colors"
                  >
                    {/* 1. Product Thumbnail, Name & SKU */}
                    <td className="py-3 px-3.5">
                      <div className="flex items-center gap-2.5">
                        {/* Thumbnail / Category Icon */}
                        <div className="w-9 h-9 rounded-lg bg-[#F8FAF9] dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-[#14532D] dark:text-emerald-400 shrink-0 font-bold text-xs">
                          <Package className="w-4 h-4 stroke-[1.8px] text-[#14532D] dark:text-emerald-400" />
                        </div>

                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic(15);
                              setSelectedDetailItem(item);
                            }}
                            className="font-semibold text-xs text-[#1E293B] dark:text-slate-100 hover:text-[#14532D] dark:hover:text-emerald-400 text-left truncate block max-w-[200px] sm:max-w-[260px] transition-colors"
                            title={`View details for ${item.name}`}
                          >
                            {item.name}
                          </button>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {skuCode ? (
                              <span className="text-[10px] font-mono text-[#64748B] dark:text-slate-400 truncate max-w-[150px]">
                                SKU: {skuCode}
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400 dark:text-slate-500">
                                No SKU
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* 2. Category */}
                    <td className="py-3 px-3">
                      <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 border border-slate-200 dark:border-slate-700 whitespace-nowrap">
                        {t(categoryTranslationKey(item.category))}
                      </span>
                    </td>

                    {/* 3. Available Stock Stepper */}
                    <td className="py-3 px-3 text-center">
                      <div className="inline-flex items-center gap-1 bg-[#F8FAF9] dark:bg-slate-800 rounded-lg p-0.5 border border-slate-200 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(15);
                            onAdjustStock(item.id, -1);
                          }}
                          disabled={item.current_stock <= 0}
                          aria-label={`Decrease stock: ${item.name}`}
                          className="h-7 w-7 rounded-md bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 font-bold flex items-center justify-center text-[#1E293B] dark:text-white hover:bg-slate-50 dark:hover:bg-slate-600 disabled:opacity-30 disabled:cursor-not-allowed shadow-2xs active:scale-95 transition-all"
                        >
                          -
                        </button>
                        <span
                          className={`font-mono text-xs font-bold min-w-[32px] text-center ${
                            isOutOfStock
                              ? 'text-rose-600'
                              : isLowStock
                              ? 'text-amber-600'
                              : 'text-[#1E293B]'
                          }`}
                        >
                          {formatQuantity(item.current_stock)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(15);
                            onAdjustStock(item.id, 1);
                          }}
                          aria-label={`Increase stock: ${item.name}`}
                          className="h-7 w-7 rounded-md bg-[#14532D] hover:bg-[#166534] text-white font-bold flex items-center justify-center shadow-2xs active:scale-95 transition-all"
                        >
                          +
                        </button>
                      </div>
                      <div className="text-[10px] text-[#64748B] mt-0.5 font-medium">
                        Min: {item.min_stock_threshold} {t(unitTranslationKey(item.unit))}
                      </div>
                    </td>

                    {/* 4. Clear Stock Status Pill */}
                    <td className="py-3 px-3 text-center">
                      {isOutOfStock ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                          <AlertCircle className="w-3 h-3" />
                          <span>Out of Stock</span>
                        </span>
                      ) : isLowStock ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                          <AlertTriangle className="w-3 h-3" />
                          <span>Low Stock</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>In Stock</span>
                        </span>
                      )}
                    </td>

                    {/* 5. Pricing & Margin */}
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[#1E293B]">
                        {formatCurrency(item.selling_price)}
                      </div>
                      <div className="text-[10px] text-[#64748B] flex items-center gap-1.5">
                        <span>Cost: {formatCurrency(item.cost_price)}</span>
                        {marginPercent > 0 && (
                          <span className="font-semibold text-emerald-700">
                            (+{marginPercent}%)
                          </span>
                        )}
                      </div>
                    </td>

                    {/* 6. Expiry Date & Countdown */}
                    <td className="py-3 px-3">
                      {item.expiry_date ? (
                        <div className="space-y-0.5">
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                              expiryStatus === 'critical'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : expiryStatus === 'warning'
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : 'bg-slate-100 text-[#1E293B] border-slate-200'
                            }`}
                          >
                            <Clock className="w-3 h-3" />
                            <span>
                              {days <= 0
                                ? 'EXPIRED'
                                : `${days}d left`}
                            </span>
                          </span>
                          <div className="text-[10px] text-[#64748B]">
                            {formatDate(item.expiry_date)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[11px] text-[#64748B]">
                          No Expiry
                        </span>
                      )}
                    </td>

                    {/* 7. Actions */}
                    <td className="py-3 px-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {/* Quick View Details Button */}
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(15);
                            setSelectedDetailItem(item);
                          }}
                          className="h-8 w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[#1E293B] flex items-center justify-center transition-colors shadow-2xs active:scale-95"
                          title="View product details"
                          aria-label={`View details: ${item.name}`}
                        >
                          <Eye className="w-3.5 h-3.5 text-[#64748B]" />
                        </button>

                        {/* Edit Button */}
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(15);
                            onEditItem(item);
                          }}
                          className="h-8 w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[#1E293B] flex items-center justify-center transition-colors shadow-2xs active:scale-95"
                          title="Edit item"
                          aria-label={`Edit item: ${item.name}`}
                        >
                          <Edit2 className="w-3.5 h-3.5 text-[#64748B]" />
                        </button>

                        {/* Delete Button (Owner/Manager Role Enforced) */}
                        {isOwnerOrManager && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic(20);
                              setPendingDelete(item);
                            }}
                            className="h-8 w-8 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-rose-600 flex items-center justify-center transition-colors shadow-2xs active:scale-95"
                            title="Delete item"
                            aria-label={`Delete item: ${item.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* ── Table Footer ─────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between text-xs text-[#64748B] pt-1">
        <span>
          Showing <strong>{processedItems.length}</strong> of{' '}
          <strong>{items.length}</strong> items
        </span>
        <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
          Real-time sync active
        </span>
      </div>

      {/* ── Modals: Detail View & Delete Confirmation ────────────────────── */}
      <ProductDetailModal
        isOpen={!!selectedDetailItem}
        onClose={() => setSelectedDetailItem(null)}
        item={selectedDetailItem}
        onAdjustStock={onAdjustStock}
        onEditItem={(it) => {
          setSelectedDetailItem(null);
          onEditItem(it);
        }}
        onDeleteItem={onDeleteItem}
      />

      <ConfirmDialog
        isOpen={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
        title={t('portal.confirmDeleteTitle')}
        message={t('portal.confirmDeleteDesc', {
          name: pendingDelete?.name ?? '',
        })}
        confirmLabel={t('common.delete')}
        loading={isDeleting}
      />
    </div>
  );
}
