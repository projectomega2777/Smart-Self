'use client';

import React, { useState } from 'react';
import { Minus, Plus, AlertTriangle, Clock, Tag, CalendarPlus } from 'lucide-react';
import { InventoryItem } from '@/lib/types';
import {
  calculateDaysUntilExpiry,
  getExpiryStatus,
  formatCurrency,
  formatDateReadable,
  triggerHaptic,
} from '@/lib/utils';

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
  const [showQuickExpiry, setShowQuickExpiry] = useState(false);

  const daysUntilExpiry = calculateDaysUntilExpiry(item.expiry_date);
  const expiryStatus = getExpiryStatus(daysUntilExpiry);
  const isOutOfStock = item.current_stock <= 0;
  const isLowStock = !isOutOfStock && item.current_stock <= item.min_stock_threshold;

  // Color-coded badge configurations according to specification:
  // Red = Expiry <7 days, Yellow = Expiry <15 days, Green = OK
  const badgeConfig = {
    critical: {
      badgeClass: 'bg-red-600 text-white font-black border-red-700 animate-pulse',
      cardBorder: 'border-red-500/80 bg-red-50/40 dark:bg-red-950/20',
      label: daysUntilExpiry <= 0 ? 'EXPIRED' : `${daysUntilExpiry}d Left (CRITICAL)`,
    },
    warning: {
      badgeClass: 'bg-amber-400 text-slate-950 font-black border-amber-600',
      cardBorder: 'border-amber-400/80 bg-amber-50/20 dark:bg-amber-950/10',
      label: `${daysUntilExpiry}d Left (SOON)`,
    },
    ok: {
      badgeClass: 'bg-emerald-600 text-white font-bold border-emerald-700',
      cardBorder: 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900',
      label: `${daysUntilExpiry}d Left (SAFE)`,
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
      className={`rounded-3xl border-2 p-3.5 shadow-sm transition-all relative ${badgeConfig.cardBorder}`}
    >
      {/* Top Row: Category & High-Contrast Expiry Status Badge */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 rounded-lg uppercase tracking-wider">
          <Tag className="w-3 h-3 text-slate-500" />
          {item.category}
        </span>

        {/* Color-Coded Expiry Badge (Red <7d, Yellow <15d, Green OK) */}
        <span
          className={`inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full border shadow-sm ${badgeConfig.badgeClass}`}
          title={`Expires on ${formatDateReadable(item.expiry_date)}`}
        >
          <Clock className="w-3 h-3 stroke-[2.5px]" />
          <span>{badgeConfig.label}</span>
        </span>
      </div>

      {/* Middle Row: Product Name & Pricing */}
      <div className="mb-2.5">
        <h3
          onClick={() => onEdit && onEdit(item)}
          className="text-base font-black text-slate-950 dark:text-white leading-snug cursor-pointer hover:text-emerald-700 dark:hover:text-emerald-400"
        >
          {item.name}
        </h3>

        <div className="flex items-baseline gap-2 mt-1">
          <span className="text-xl font-black text-emerald-800 dark:text-emerald-400">
            {formatCurrency(item.selling_price)}
          </span>
          <span className="text-xs text-slate-500 font-bold">
            per {item.unit}
          </span>
          {item.cost_price > 0 && (
            <span className="text-xs text-slate-400 line-through">
              MRP {formatCurrency(item.cost_price + Math.round(item.cost_price * 0.25))}
            </span>
          )}
        </div>

        {/* Expiry Details with Toggle for Quick Expiry Stepper */}
        <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span>Exp: <strong className="text-slate-900 dark:text-white">{formatDateReadable(item.expiry_date)}</strong></span>
            {item.batch_number && (
              <span className="text-slate-400">• Lot: {item.batch_number}</span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowQuickExpiry(!showQuickExpiry)}
            className="text-[11px] font-bold text-blue-600 dark:text-blue-400 flex items-center gap-0.5 hover:underline"
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            <span>{showQuickExpiry ? 'Hide' : 'Quick Expiry'}</span>
          </button>
        </div>
      </div>

      {/* 1-Tap Quick Expiry Add Buttons (+3d, +7d, +14d) as required by prompt! */}
      {showQuickExpiry && (
        <div className="my-2.5 p-2 bg-blue-50 dark:bg-blue-950/60 rounded-xl border border-blue-200 dark:border-blue-800 flex items-center gap-1.5 justify-between animate-in fade-in duration-200">
          <span className="text-[10px] font-bold text-blue-900 dark:text-blue-300">Set Fresh:</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleApplyQuickExpiry(3)}
              className="min-h-[36px] px-2.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-800 text-[11px] font-black border border-red-300"
            >
              +3 Days
            </button>
            <button
              type="button"
              onClick={() => handleApplyQuickExpiry(7)}
              className="min-h-[36px] px-2.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-[11px] font-black border border-amber-300"
            >
              +7 Days
            </button>
            <button
              type="button"
              onClick={() => handleApplyQuickExpiry(14)}
              className="min-h-[36px] px-2.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-900 text-[11px] font-black border border-emerald-300"
            >
              +14 Days
            </button>
          </div>
        </div>
      )}

      {/* Low Stock Warning Pill if below threshold */}
      {isLowStock && (
        <div className="mb-2.5 bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5 text-xs font-bold text-amber-900 dark:text-amber-300">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>Low Stock: Only {item.current_stock} left! (Threshold: {item.min_stock_threshold})</span>
        </div>
      )}

      {isOutOfStock && (
        <div className="mb-2.5 bg-red-100 dark:bg-red-950/60 border border-red-300 dark:border-red-800 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5 text-xs font-black text-red-900 dark:text-red-300">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>OUT OF STOCK (स्टॉक खत्म)</span>
        </div>
      )}

      {/* Bottom Bar: Stock Counter with 48px Buttons + Quick Actions */}
      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        {/* Stock Counter with +/- 48px Touch Targets */}
        <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-2xl p-1 border-2 border-slate-300 dark:border-slate-700">
          {/* Decrement Stock Button (Min 48px) */}
          <button
            type="button"
            disabled={item.current_stock <= 0}
            onClick={() => {
              triggerHaptic(20);
              onAdjustStock(item.id, -1);
            }}
            className="w-12 h-12 rounded-xl bg-white dark:bg-slate-700 text-slate-800 dark:text-white flex items-center justify-center font-black shadow-sm active:scale-90 disabled:opacity-30 disabled:active:scale-100 transition-transform"
            aria-label={`Decrease ${item.name} stock`}
          >
            <Minus className="w-5 h-5 stroke-[3px]" />
          </button>

          {/* Current Stock Display */}
          <div className="px-3 min-w-[56px] text-center">
            <span
              className={`text-xl font-black block leading-none ${
                isOutOfStock
                  ? 'text-red-600'
                  : isLowStock
                  ? 'text-amber-600'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {item.current_stock}
            </span>
            <span className="text-[10px] text-slate-500 font-bold uppercase">
              {item.unit}
            </span>
          </div>

          {/* Increment Stock Button (Min 48px) */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic(20);
              onAdjustStock(item.id, 1);
            }}
            className="w-12 h-12 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center font-black shadow-sm active:scale-90 transition-transform"
            aria-label={`Increase ${item.name} stock`}
          >
            <Plus className="w-5 h-5 stroke-[3px]" />
          </button>
        </div>

        {/* Quick Action Buttons - 48px Touch Targets */}
        <div className="flex items-center gap-1.5">
          {onSelectForDeal && (expiryStatus === 'critical' || expiryStatus === 'warning' || isLowStock) && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                onSelectForDeal(item);
              }}
              className="min-h-[48px] px-3.5 rounded-2xl bg-[#25D366]/20 hover:bg-[#25D366]/30 border-2 border-[#25D366] text-emerald-950 dark:text-emerald-200 font-black text-xs flex items-center gap-1 active:scale-95 transition-transform"
              title="Add to WhatsApp Deal"
            >
              <span>+ Deal</span>
            </button>
          )}

          {onEdit && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                onEdit(item);
              }}
              className="min-h-[48px] px-3.5 rounded-2xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs flex items-center justify-center active:scale-95 transition-transform"
              aria-label="Edit item details"
            >
              Edit
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
