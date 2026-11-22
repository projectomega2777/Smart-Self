'use client';

import React, { useState, useMemo } from 'react';
import {
  MessageCircle,
  Copy,
  Check,
  Percent,
  ShoppingBag,
  ExternalLink,
} from 'lucide-react';
import { InventoryItem, Store } from '@/lib/types';
import { useLanguage } from '@/context/LanguageContext';
import {
  calculateDaysUntilExpiry,
  triggerHaptic,
} from '@/lib/utils';
import { formatQuantity } from '@/lib/quantity';

interface DealBuilderProps {
  items: InventoryItem[];
  store: Store;
}

export function DealBuilder({ items, store }: DealBuilderProps) {
  const { t, formatCurrency } = useLanguage();
  // Filter tab: 'near-expiry' | 'slow-moving' | 'all'
  const [filterMode, setFilterMode] = useState<'near-expiry' | 'slow-moving' | 'all'>('near-expiry');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [discountPercent, setDiscountPercent] = useState<number>(20);
  const [customPhone, setCustomPhone] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);

  // Categorize items
  const nearExpiryItems = useMemo(() => {
    return items.filter((it) => {
      const days = calculateDaysUntilExpiry(it.expiry_date);
      return days <= 15 && it.current_stock > 0;
    });
  }, [items]);

  const slowMovingItems = useMemo(() => {
    return items.filter((it) => it.current_stock > it.min_stock_threshold);
  }, [items]);

  const filteredItems = useMemo(() => {
    if (filterMode === 'near-expiry') return nearExpiryItems;
    if (filterMode === 'slow-moving') return slowMovingItems;
    return items;
  }, [filterMode, nearExpiryItems, slowMovingItems, items]);

  // Auto-select initial near-expiry items if none selected yet
  React.useEffect(() => {
    if (selectedIds.length === 0 && nearExpiryItems.length > 0) {
      setSelectedIds(nearExpiryItems.slice(0, 4).map((it) => it.id));
    }
  }, [nearExpiryItems]);

  // Toggle selection
  const toggleItemSelection = (id: string) => {
    triggerHaptic(15);
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // Select all in current filter
  const handleSelectAllFiltered = () => {
    triggerHaptic(20);
    const idsInFilter = filteredItems.map((it) => it.id);
    const allSelected = idsInFilter.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !idsInFilter.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...idsInFilter])));
    }
  };

  // Selected items detailed objects
  const selectedItemsData = useMemo(() => {
    return selectedIds
      .map((id) => items.find((it) => it.id === id))
      .filter((it): it is InventoryItem => Boolean(it));
  }, [selectedIds, items]);

  // Financial summary
  const totals = useMemo(() => {
    let originalTotal = 0;
    let dealTotal = 0;

    selectedItemsData.forEach((it) => {
      const mrp = it.selling_price;
      const discounted = Math.max(1, Math.round(mrp * (1 - discountPercent / 100)));
      originalTotal += mrp;
      dealTotal += discounted;
    });

    const savings = originalTotal - dealTotal;
    return { originalTotal, dealTotal, savings };
  }, [selectedItemsData, discountPercent]);

  // Generate WhatsApp formatted message text
  const generatedMessage = useMemo(() => {
    if (selectedItemsData.length === 0) {
      return '';
    }

    const storeName = store.name || 'Our Kirana Store';
    const storePhone = store.phone || '';
    const storeAddress = store.address || '';

    let text = `🔥 *SPECIAL OFFER from ${storeName.toUpperCase()}!* 🔥\n`;
    text += `⚡ *Flat ${discountPercent}% OFF on Fresh Essentials!* ⚡\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━\n\n`;

    selectedItemsData.forEach((it, index) => {
      const days = calculateDaysUntilExpiry(it.expiry_date);
      const originalPrice = it.selling_price;
      const dealPrice = Math.max(1, Math.round(originalPrice * (1 - discountPercent / 100)));
      const expiryNote = days <= 7 ? `(Exp: ${days}d left)` : '';

      text += `${index + 1}. *${it.name}*\n`;
      text += `   • MRP: ~₹${originalPrice}~\n`;
      text += `   • *OFFER: ₹${dealPrice}* (Save ₹${originalPrice - dealPrice}) ${expiryNote}\n\n`;
    });

    text += `━━━━━━━━━━━━━━━━━━━━━\n`;
    text += `💰 *Combo Deal:* MRP ~₹${totals.originalTotal}~ ➔ *DEAL PRICE: ₹${totals.dealTotal}*\n`;
    text += `🎉 *CUSTOMER SAVINGS: ₹${totals.savings}*\n\n`;
    if (storeAddress) {
      text += `📍 *Store Address:* ${storeAddress}\n`;
    }
    if (store.upi_id) {
      text += `💳 *UPI Accepted:* ${store.upi_id}\n`;
    }
    if (storePhone) {
      text += `\n📞 *To Order:* Reply to this message or Call *${storePhone}*\n`;
    }
    text += `⏰ *Offer valid while stocks last!*`;

    return text;
  }, [selectedItemsData, discountPercent, store, totals]);

  // WhatsApp wa.me direct link
  const whatsappUrl = useMemo(() => {
    const encoded = encodeURIComponent(generatedMessage);
    const cleanPhone = customPhone.replace(/[^0-9]/g, '');
    if (cleanPhone) {
      return `https://wa.me/${cleanPhone}?text=${encoded}`;
    }
    return `https://wa.me/?text=${encoded}`;
  }, [generatedMessage, customPhone]);

  // Copy text to clipboard
  const handleCopyMessage = async () => {
    triggerHaptic(30);
    try {
      await navigator.clipboard.writeText(generatedMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (e) {
      console.warn('Clipboard write failed', e);
    }
  };

  // Launch WhatsApp
  const handleLaunchWhatsApp = () => {
    triggerHaptic(40);
    window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left Column: Selection and Discounts */}
      <div className="lg:col-span-7 space-y-4">
        {/* Step 1: Select Items for Deal */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
              <ShoppingBag className="w-4 h-4 text-emerald-700 dark:text-emerald-400 inline" />
              <span>1. Select Items for Offer</span>
            </span>
            <button
              type="button"
              onClick={handleSelectAllFiltered}
              className="text-xs font-bold text-emerald-800 dark:text-emerald-400 hover:underline"
            >
              {filteredItems.every((it) => selectedIds.includes(it.id))
                ? t('common.reset')
                : t('deals.selectAll')}
            </button>
          </div>

          {/* Filter Mode Selector */}
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                setFilterMode('near-expiry');
              }}
              className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                filterMode === 'near-expiry'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-rose-500" />
              <span>{t('deals.tabNearExpiry')}</span>
              <span className="text-[11px] font-mono text-slate-400">({nearExpiryItems.length})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                setFilterMode('slow-moving');
              }}
              className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                filterMode === 'slow-moving'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              <span>{t('deals.tabSlowMoving')}</span>
              <span className="text-[11px] font-mono text-slate-400">({slowMovingItems.length})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                setFilterMode('all');
              }}
              className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                filterMode === 'all'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>{t('deals.tabAll')}</span>
              <span className="text-[11px] font-mono text-slate-400">({items.length})</span>
            </button>
          </div>

          {/* Multi-select Items List */}
          <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
            {filteredItems.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500">
                {t('dashboard.noItemsFound')}
              </div>
            ) : (
              filteredItems.map((item) => {
                const isSelected = selectedIds.includes(item.id);
                const days = calculateDaysUntilExpiry(item.expiry_date);
                const isUrgent = days <= 7;
                const isWarning = days <= 15;

                return (
                  <div
                    key={item.id}
                    onClick={() => toggleItemSelection(item.id)}
                    className={`min-h-[50px] p-2.5 rounded-xl border flex items-center justify-between gap-2.5 cursor-pointer select-none transition-all active:scale-[0.98] ${
                      isSelected
                        ? 'border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/40 shadow-xs'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                          isSelected
                            ? 'bg-emerald-700 text-white'
                            : 'border border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {isSelected && <Check className="w-3.5 h-3.5 stroke-[3px]" />}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {item.name}
                        </div>
                        <div className="flex items-center gap-2 text-[10px] text-slate-500">
                          <span>Stock: {formatQuantity(item.current_stock)} {item.unit}</span>
                          <span>•</span>
                          <span
                            className={`font-semibold ${
                              isUrgent
                                ? 'text-red-600'
                                : isWarning
                                ? 'text-amber-600'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {days <= 0 ? 'Expired' : `${days}d left`}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {formatCurrency(item.selling_price)}
                      </div>
                      {isSelected && (
                        <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                          Deal: {formatCurrency(Math.max(1, Math.round(item.selling_price * (1 - discountPercent / 100))))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Step 2: Quick Discount Percentages */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
              <Percent className="w-4 h-4 text-emerald-700 dark:text-emerald-400 inline" />
              <span>2. {t('deals.discountPreset')}</span>
            </span>
            <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950 px-2 py-0.5 rounded-md">
              {discountPercent}% OFF
            </span>
          </div>

          {/* Presets: 10%, 20%, 30%, 50% */}
          <div className="grid grid-cols-4 gap-2">
            {[10, 20, 30, 50].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => {
                  triggerHaptic(20);
                  setDiscountPercent(pct);
                }}
                className={`min-h-[44px] rounded-xl font-bold text-sm flex flex-col items-center justify-center transition-all border active:scale-95 ${
                  discountPercent === pct
                    ? 'bg-emerald-800 dark:bg-emerald-700 text-white border-emerald-900 shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-600'
                }`}
              >
                <span>{pct}%</span>
                <span className="text-[9px] font-semibold opacity-80 uppercase leading-none">
                  OFF
                </span>
              </button>
            ))}
          </div>

          {/* Custom Discount Slider */}
          <div className="flex items-center gap-3 pt-1">
            <span className="text-xs font-semibold text-slate-500 whitespace-nowrap">Custom:</span>
            <input
              type="range"
              min="5"
              max="75"
              step="5"
              value={discountPercent}
              onChange={(e) => setDiscountPercent(parseInt(e.target.value))}
              className="w-full accent-emerald-700 h-2 bg-slate-200 dark:bg-slate-700 rounded-lg cursor-pointer"
            />
            <span className="text-xs font-bold text-slate-800 dark:text-slate-200 w-10 text-right">
              {discountPercent}%
            </span>
          </div>
        </div>
      </div>

      {/* Right Column: Financial Summary & WhatsApp Preview */}
      <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-20">
        {/* Step 3: Deal Financial Summary */}
        {selectedItemsData.length > 0 && (
          <div className="bg-emerald-900 text-white rounded-2xl p-4 shadow-sm flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-emerald-200">
                {t('deals.selectedItems', { count: selectedItemsData.length })}
              </div>
              <div className="text-xl font-bold flex items-baseline gap-2 mt-0.5">
                <span>{formatCurrency(totals.dealTotal)}</span>
                <span className="text-xs text-emerald-300 line-through">
                  MRP {formatCurrency(totals.originalTotal)}
                </span>
              </div>
            </div>

            <div className="bg-emerald-800/80 rounded-xl px-3 py-1.5 border border-emerald-700 text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-200">
                {t('deals.customerSavings')}
              </div>
              <div className="text-base font-bold text-amber-300">
                {formatCurrency(totals.savings)} ({discountPercent}%)
              </div>
            </div>
          </div>
        )}

        {/* Step 4: WhatsApp Message Preview */}
        <div className="bg-slate-900 text-slate-200 rounded-2xl p-4 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#25D366] text-white flex items-center justify-center">
                <MessageCircle className="w-3.5 h-3.5 fill-current stroke-none" />
              </span>
              <span className="text-xs font-bold text-white">
                {t('deals.previewTitle')}
              </span>
            </div>

            {/* Copy Deal Text Button */}
            <button
              type="button"
              onClick={handleCopyMessage}
              disabled={selectedItemsData.length === 0}
              className="min-h-[36px] px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-emerald-400 flex items-center gap-1.5 active:scale-95 transition-all disabled:opacity-40"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>{t('deals.messageCopied')}</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>{t('deals.copyMessage')}</span>
                </>
              )}
            </button>
          </div>

          {/* Message bubble */}
          <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 font-mono text-[11px] text-slate-200 whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">
            {selectedItemsData.length > 0 ? (
              generatedMessage
            ) : (
              <span className="text-slate-500 italic">
                Select items on the left to generate formatted WhatsApp deal message...
              </span>
            )}
          </div>

          {/* Optional Customer Phone Input */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
              {t('deals.customPhonePlaceholder')}
            </label>
            <input
              type="tel"
              value={customPhone}
              onChange={(e) => setCustomPhone(e.target.value)}
              placeholder="e.g. 9823456789 (leave blank to share to any chat)"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs outline-none focus:border-emerald-600"
            />
          </div>
        </div>

        {/* Step 5: Direct WhatsApp Launch Button */}
        <div>
          <button
            type="button"
            disabled={selectedItemsData.length === 0}
            onClick={handleLaunchWhatsApp}
            className="w-full min-h-[50px] rounded-xl bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm disabled:opacity-40 active:scale-95 transition-all"
          >
            <MessageCircle className="w-5 h-5 fill-current stroke-none" />
            <span>{t('deals.shareOnWhatsApp')}</span>
            <ExternalLink className="w-4 h-4 stroke-[2.2px]" />
          </button>
        </div>
      </div>
    </div>
  );
}
