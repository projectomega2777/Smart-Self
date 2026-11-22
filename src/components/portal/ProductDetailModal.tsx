'use client';

import React, { useState } from 'react';
import {
  X,
  Package,
  Barcode,
  Tag,
  Clock,
  IndianRupee,
  Layers,
  Edit2,
  Trash2,
  Copy,
  Check,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { InventoryItem } from '@/lib/types';
import { useLanguage } from '@/context/LanguageContext';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import {
  categoryTranslationKey,
  unitTranslationKey,
} from '@/lib/categories';
import {
  calculateDaysUntilExpiry,
  getExpiryStatus,
  triggerHaptic,
} from '@/lib/utils';
import { formatQuantity } from '@/lib/quantity';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

interface ProductDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: InventoryItem | null;
  onAdjustStock: (id: string, delta: number) => void;
  onEditItem: (item: InventoryItem) => void;
  onDeleteItem?: (id: string) => void | Promise<void>;
}

export function ProductDetailModal({
  isOpen,
  onClose,
  item,
  onAdjustStock,
  onEditItem,
  onDeleteItem,
}: ProductDetailModalProps) {
  const { t, formatCurrency, formatDate } = useLanguage();
  const { user } = useAuth();
  const toast = useToast();

  const [copiedBarcode, setCopiedBarcode] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  if (!isOpen || !item) return null;

  const isOwnerOrManager =
    !user || user.role === 'owner' || user.role === 'manager';

  const daysUntilExpiry = calculateDaysUntilExpiry(item.expiry_date);
  const expiryStatus = getExpiryStatus(daysUntilExpiry);
  const isOutOfStock = item.current_stock <= 0;
  const isLowStock =
    !isOutOfStock && item.current_stock <= item.min_stock_threshold;

  const marginPerUnit = Math.max(0, item.selling_price - item.cost_price);
  const marginPercent =
    item.selling_price > 0
      ? Math.round((marginPerUnit / item.selling_price) * 100)
      : 0;

  const handleCopyBarcode = () => {
    if (!item.barcode) return;
    triggerHaptic(15);
    navigator.clipboard.writeText(item.barcode);
    setCopiedBarcode(true);
    toast.success('messages.copied');
    setTimeout(() => setCopiedBarcode(false), 2000);
  };

  const handleConfirmDelete = async () => {
    if (!onDeleteItem) return;
    setIsDeleting(true);
    try {
      await onDeleteItem(item.id);
      setShowDeleteConfirm(false);
      onClose();
    } catch {
      // toast is handled in context
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="product-detail-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-fadeIn"
    >
      <div
        className="relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 overflow-hidden text-[#1E293B] dark:text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-100 dark:border-emerald-800 flex items-center justify-center text-[#14532D] dark:text-emerald-400 shrink-0">
              <Package className="w-5 h-5 stroke-[2px]" />
            </div>
            <div className="truncate">
              <span className="text-[10px] font-semibold tracking-wider uppercase text-[#64748B] dark:text-slate-400">
                Product Overview
              </span>
              <h2
                id="product-detail-title"
                className="text-base font-bold text-[#1E293B] dark:text-white truncate"
              >
                {item.name}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close') || 'Close'}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4 stroke-[2px]" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 space-y-4 max-h-[calc(85vh-120px)] overflow-y-auto">
          {/* Top Info Banner: Category & Stock Status */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 border border-slate-200 dark:border-slate-700">
              <Tag className="w-3.5 h-3.5 text-[#64748B] dark:text-slate-400" />
              <span>{t(categoryTranslationKey(item.category))}</span>
            </span>

            {/* Clear Stock Status Pill */}
            {isOutOfStock ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                <AlertCircle className="w-3.5 h-3.5" />
                <span>Out of Stock</span>
              </span>
            ) : isLowStock ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Low Stock</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>In Stock</span>
              </span>
            )}
          </div>

          {/* Barcode & SKU Card */}
          <div className="bg-[#F8FAF9] dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-[#64748B] dark:text-slate-400">
                <Barcode className="w-4 h-4" />
              </div>
              <div>
                <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 block">
                  Barcode / SKU
                </span>
                <span className="text-xs font-mono font-bold text-[#1E293B] dark:text-white">
                  {item.barcode || item.batch_number || 'N/A (No Barcode)'}
                </span>
              </div>
            </div>
            {item.barcode && (
              <button
                type="button"
                onClick={handleCopyBarcode}
                className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-xs font-medium text-[#1E293B] dark:text-slate-200 flex items-center gap-1 transition-colors"
                title="Copy Barcode"
              >
                {copiedBarcode ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-emerald-700 dark:text-emerald-300 text-[11px]">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-[#64748B] dark:text-slate-400" />
                    <span className="text-[11px]">Copy</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Stock Level & Instant Stepper Adjustment */}
          <div className="bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-medium text-[#64748B] dark:text-slate-400">
                  Available Inventory
                </span>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span
                    className={`text-2xl font-black ${
                      isOutOfStock
                        ? 'text-rose-600 dark:text-rose-400'
                        : isLowStock
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-[#1E293B] dark:text-white'
                    }`}
                  >
                    {formatQuantity(item.current_stock)}
                  </span>
                  <span className="text-xs font-medium text-[#64748B] dark:text-slate-400">
                    {t(unitTranslationKey(item.unit))}
                  </span>
                </div>
              </div>

              {/* Stepper Buttons */}
              <div className="flex items-center gap-1 bg-[#F8FAF9] dark:bg-slate-700/60 p-1 rounded-lg border border-slate-200 dark:border-slate-600">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    onAdjustStock(item.id, -1);
                  }}
                  disabled={item.current_stock <= 0}
                  className="w-8 h-8 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-[#1E293B] dark:text-white font-bold text-sm flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs"
                  aria-label="Decrease stock by 1"
                >
                  -
                </button>
                <span className="min-w-[32px] text-center font-mono text-xs font-bold text-[#1E293B] dark:text-white">
                  {formatQuantity(item.current_stock)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    onAdjustStock(item.id, 1);
                  }}
                  className="w-8 h-8 rounded-md bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white font-bold text-sm flex items-center justify-center transition-colors shadow-2xs"
                  aria-label="Increase stock by 1"
                >
                  +
                </button>
              </div>
            </div>

            <div className="text-[11px] text-[#64748B] dark:text-slate-400 flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-700">
              <span>
                Minimum Threshold: <strong>{item.min_stock_threshold} {t(unitTranslationKey(item.unit))}</strong>
              </span>
              <span>
                Total Units: <strong>{formatQuantity(item.current_stock)}</strong>
              </span>
            </div>
          </div>

          {/* Financial Breakdown Grid */}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-[#F8FAF9] dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
              <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 block">
                Selling Price (MRP)
              </span>
              <span className="text-lg font-bold text-[#14532D] dark:text-emerald-400 mt-0.5 block">
                {formatCurrency(item.selling_price)}
              </span>
              <span className="text-[10px] text-[#64748B] dark:text-slate-400">
                Per {t(unitTranslationKey(item.unit))}
              </span>
            </div>

            <div className="bg-[#F8FAF9] dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
              <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 block">
                Cost Price
              </span>
              <span className="text-lg font-bold text-[#1E293B] dark:text-white mt-0.5 block">
                {formatCurrency(item.cost_price)}
              </span>
              <span className="text-[10px] text-[#64748B] dark:text-slate-400">
                Wholesale purchase
              </span>
            </div>

            <div className="bg-[#F8FAF9] dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-3 col-span-2 flex items-center justify-between">
              <div>
                <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 block">
                  Gross Profit Margin
                </span>
                <span className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                  +{formatCurrency(marginPerUnit)} per unit
                </span>
              </div>
              <span className="px-2.5 py-1 rounded-md text-xs font-bold bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                +{marginPercent}% Margin
              </span>
            </div>
          </div>

          {/* Expiry & Batch Information */}
          <div className="bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs text-[#64748B] dark:text-slate-400">
                <Clock className="w-3.5 h-3.5" />
                <span>Expiry Date:</span>
              </div>
              <span className="text-xs font-bold text-[#1E293B] dark:text-white">
                {item.expiry_date ? formatDate(item.expiry_date) : 'No Expiry Set'}
              </span>
            </div>

            {item.expiry_date && (
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-[#64748B] dark:text-slate-400">Shelf Life:</span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                    expiryStatus === 'critical'
                      ? 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                      : expiryStatus === 'warning'
                      ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                      : 'bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                  }`}
                >
                  {daysUntilExpiry <= 0
                    ? 'EXPIRED'
                    : `${daysUntilExpiry} days remaining`}
                </span>
              </div>
            )}

            {item.batch_number && (
              <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-700">
                <span className="text-[11px] text-[#64748B] dark:text-slate-400">Batch Number:</span>
                <span className="text-xs font-mono font-medium text-[#1E293B] dark:text-white">
                  {item.batch_number}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Modal Actions Footer */}
        <div className="flex items-center justify-between gap-2.5 px-5 py-3.5 bg-[#F8FAF9] dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-800">
          <div>
            {isOwnerOrManager && onDeleteItem && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(20);
                  setShowDeleteConfirm(true);
                }}
                className="h-9 px-3 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-700 dark:text-rose-400 text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#1E293B] dark:text-slate-200 text-xs font-medium transition-colors"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                onClose();
                onEditItem(item);
              }}
              className="h-9 px-4 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-2xs"
            >
              <Edit2 className="w-3.5 h-3.5" />
              <span>Edit Product</span>
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={handleConfirmDelete}
        title={t('portal.confirmDeleteTitle')}
        message={t('portal.confirmDeleteDesc', { name: item.name })}
        confirmLabel={t('common.delete')}
        loading={isDeleting}
      />
    </div>
  );
}
