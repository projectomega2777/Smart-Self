'use client';

import React, { useState } from 'react';
import { Minus, Plus, AlertTriangle, Clock, Tag, CalendarPlus, Sparkles } from 'lucide-react';
import { InventoryItem } from '@/lib/types';
import { useLanguage } from '@/context/LanguageContext';
import {
  categoryTranslationKey,
  unitTranslationKey,
} from '@/lib/categories';
import { calculateDaysUntilExpiry, getExpiryStatus, triggerHaptic } from '@/lib/utils';
import { formatQuantity } from '@/lib/quantity';
import { getHindiItemName } from '@/lib/hindi-translations';

interface ItemCardProps {
  item: InventoryItem;
  onAdjustStock: (id: string, delta: number) => void;
  onEdit?: (item: InventoryItem) => void;
  onSelectForDeal?: (item: InventoryItem) => void;
  onQuickUpdateExpiry?: (item: InventoryItem, daysToAdd: number) => void;
}

export function ItemCard({
  item,
  onAdjustStock,
  onEdit,
  onSelectForDeal,
  onQuickUpdateExpiry,
}: ItemCardProps) {
  const { t, language, formatCurrency, formatDate } = useLanguage();
  const [showQuickExpiry, setShowQuickExpiry] = useState(false);
  const hindiName =
    language === 'hi' ? getHindiItemName(item.store_id, item.id) : undefined;

  const daysUntilExpiry = calculateDaysUntilExpiry(item.expiry_date);
  const expiryStatus = getExpiryStatus(daysUntilExpiry);
  const isOutOfStock = item.current_stock <= 0;
  const isLowStock = !isOutOfStock && item.current_stock <= item.min_stock_threshold;

  // Margin calculation
  const marginPercent =
    item.selling_price > 0
      ? Math.round(((item.selling_price - item.cost_price) / item.selling_price) * 100)
      : 0;

  // Visual status configuration
  const statusStyles = {
    critical: {
      cardClass: 'border-red-300 dark:border-red-900/60 bg-red-50/20 dark:bg-red-950/20',
      badgeClass: 'bg-red-600 text-white font-black',
      label: daysUntilExpiry <= 0 ? t('itemCard.expired') : `${t('itemCard.daysLeft', { days: daysUntilExpiry })} (${t('itemCard.criticalBadge')})`,
    },
    warning: {
      cardClass: 'border-amber-300 dark:border-amber-900/60 bg-amber-50/20 dark:bg-amber-950/20',
      badgeClass: 'bg-amber-500 text-slate-950 font-black',
      label: `${t('itemCard.daysLeft', { days: daysUntilExpiry })} (${t('itemCard.warningBadge')})`,
    },
    ok: {
      cardClass: 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900',
      badgeClass: 'bg-blue-700 text-white font-bold',
      label: `${t('itemCard.daysLeft', { days: daysUntilExpiry })} (${t('itemCard.safeBadge')})`,
    },
  }[expiryStatus];

  const handleApplyQuickExpiry = (daysOffset: number) => {
    triggerHaptic(25);
    const d = new Date();
    d.setDate(d.getDate() + daysOffset);
    const newExpiry = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (onEdit) {
      onEdit({
        ...item,
        expiry_date: newExpiry,
      });
    }
    setShowQuickExpiry(false);
  };

  return (
    <div
      className={`rounded-2xl border p-3.5 shadow-sm transition-all ${statusStyles.cardClass}`}
    >
      {/* Top Row: Category Tag & High-Contrast Expiry Status Badge */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
          <Tag className="w-3 h-3 text-slate-400" />
          <span>{t(categoryTranslationKey(item.category))}</span>
        </span>

        {/* Color-Coded Expiry Badge */}
        <span
          className={`inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full shadow-xs ${statusStyles.badgeClass}`}
          title={`${t('itemCard.expiry')}: ${formatDate(item.expiry_date)}`}
        >
          <Clock className="w-3 h-3 stroke-[2.4px]" />
          <span>{statusStyles.label}</span>
        </span>
      </div>

      {/* Product Title (Untranslated user data) */}
      <div className="mb-2">
        <h3
          onClick={() => onEdit && onEdit(item)}
          className="text-base font-bold text-slate-950 dark:text-white leading-snug cursor-pointer hover:text-blue-700 dark:hover:text-blue-400 transition-colors"
        >
          {hindiName || item.name}
        </h3>
        {hindiName && hindiName !== item.name && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {item.name}
          </p>
        )}

        {/* Financial Realization Breakdown: Selling Price (MRP), Cost Price, Margin % */}
        <div className="flex items-center flex-wrap gap-x-3 gap-y-1 mt-1 text-xs">
          <div className="flex items-baseline gap-1">
            <span className="text-lg font-black text-blue-800 dark:text-blue-400">
              {formatCurrency(item.selling_price)}
            </span>
            <span className="text-[11px] text-slate-500 font-medium">
              / {t(unitTranslationKey(item.unit))}
            </span>
          </div>

          <div className="text-slate-400 dark:text-slate-500">|</div>

          <div className="text-[11px] text-slate-600 dark:text-slate-400">
            {t('itemCard.cost')}: <span className="font-semibold">{formatCurrency(item.cost_price)}</span>
          </div>

          {marginPercent > 0 && (
            <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
              +{marginPercent}% {t('itemCard.margin')}
            </span>
          )}
        </div>

        {/* Expiry Details with Quick Expiry Stepper Toggle */}
        <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-1.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5 truncate">
            <span>{t('itemCard.expiry')}: <strong className="text-slate-900 dark:text-white">{formatDate(item.expiry_date)}</strong></span>
            {item.batch_number && (
              <span className="text-slate-400 truncate">• {t('itemCard.batch')}: {item.batch_number}</span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowQuickExpiry(!showQuickExpiry)}
            className="text-[11px] font-bold text-[#1E3A8A] hover:underline flex items-center gap-1 shrink-0"
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            <span>{showQuickExpiry ? t('common.close') : `+ ${t('itemCard.expiry')}`}</span>
          </button>
        </div>
      </div>

      {/* 1-Tap Quick Expiry Add Buttons (+3d, +7d, +14d) */}
      {showQuickExpiry && (
        <div className="my-2 p-2 bg-slate-100 dark:bg-slate-800 rounded-xl flex items-center justify-between gap-1.5 animate-in fade-in duration-150">
          <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300">
            {t('addItem.quickExpiryHint')}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleApplyQuickExpiry(3)}
              className="min-h-[32px] px-2.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-800 text-[11px] font-bold border border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900 active:scale-95"
            >
              {t('addItem.quickDays', { days: 3 })}
            </button>
            <button
              type="button"
              onClick={() => handleApplyQuickExpiry(7)}
              className="min-h-[32px] px-2.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 text-[11px] font-bold border border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900 active:scale-95"
            >
              {t('addItem.quickDays', { days: 7 })}
            </button>
            <button
              type="button"
              onClick={() => handleApplyQuickExpiry(14)}
              className="min-h-[32px] px-2.5 rounded-lg bg-blue-100 hover:bg-blue-200 text-blue-800 text-[11px] font-bold border border-blue-200 dark:bg-blue-950 dark:text-blue-300 dark:border-blue-900 active:scale-95"
            >
              {t('addItem.quickDays', { days: 14 })}
            </button>
          </div>
        </div>
      )}

      {/* Low Stock Warning Pill */}
      {isLowStock && (
        <div className="mb-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{t('itemCard.lowStockDetail', { count: formatQuantity(item.current_stock), unit: t(unitTranslationKey(item.unit)), min: item.min_stock_threshold })}</span>
        </div>
      )}

      {isOutOfStock && (
        <div className="mb-2 bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5 text-xs font-black text-red-900 dark:text-red-300">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{t('itemCard.outOfStockBadge')}</span>
        </div>
      )}

      {/* Visual Stock Level Bar */}
      {(() => {
        const threshold = Math.max(1, item.min_stock_threshold || 5);
        const pct = Math.min(100, Math.max(4, Math.round((item.current_stock / (threshold * 3)) * 100)));
        const barColor = isOutOfStock
          ? 'bg-red-500'
          : isLowStock
          ? 'bg-amber-500'
          : 'bg-blue-600 dark:bg-blue-500';
        return (
          <div className="mb-2.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${barColor}`}
              style={{ width: isOutOfStock ? '4%' : `${pct}%` }}
            />
          </div>
        );
      })()}

      {/* Bottom Bar: Stock Stepper (48px targets) & Actions */}
      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        {/* Stock Stepper */}
        <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-xl p-0.5 border border-slate-200 dark:border-slate-700">
          {/* Decrement Button (48px target) */}
          <button
            type="button"
            disabled={item.current_stock <= 0}
            onClick={() => {
              triggerHaptic(20);
              onAdjustStock(item.id, -1);
            }}
            className="w-12 h-12 rounded-lg bg-white dark:bg-slate-700 text-slate-800 dark:text-white flex items-center justify-center font-bold shadow-xs active:scale-90 disabled:opacity-30 disabled:active:scale-100 transition-transform"
            aria-label={`${t('itemCard.decreaseStock')}: ${item.name}`}
          >
            <Minus className="w-4 h-4 stroke-[3px]" />
          </button>

          {/* Current Stock Count */}
          <div className="px-3 min-w-[54px] text-center">
            <span
              className={`text-lg font-black block leading-none ${
                isOutOfStock
                  ? 'text-red-600'
                  : isLowStock
                  ? 'text-amber-600'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {formatQuantity(item.current_stock)}
            </span>
            <span className="text-[9px] text-slate-400 font-bold uppercase">
              {t(unitTranslationKey(item.unit))}
            </span>
          </div>

          {/* Increment Button (48px target) */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic(20);
              onAdjustStock(item.id, 1);
            }}
            className="w-12 h-12 rounded-lg bg-blue-800 hover:bg-blue-900 dark:bg-blue-600 dark:hover:bg-blue-700 text-white flex items-center justify-center font-bold shadow-xs active:scale-90 transition-transform"
            aria-label={`${t('itemCard.increaseStock')}: ${item.name}`}
          >
            <Plus className="w-4 h-4 stroke-[3px]" />
          </button>
        </div>

        {/* Action Buttons - 48px touch targets */}
        <div className="flex items-center gap-1.5">
          {onSelectForDeal && (expiryStatus === 'critical' || expiryStatus === 'warning' || isLowStock) && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                onSelectForDeal(item);
              }}
              className="min-h-[48px] px-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-600 text-blue-800 dark:text-blue-300 font-bold text-xs flex items-center gap-1 active:scale-95 transition-transform"
            >
              <span>+ {t('itemCard.dealOffer')}</span>
            </button>
          )}

          {onEdit && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                onEdit(item);
              }}
              className="min-h-[48px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center justify-center active:scale-95 transition-transform border border-slate-200 dark:border-slate-700"
              aria-label={`${t('itemCard.editItem')}: ${item.name}`}
            >
              {t('common.edit')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
