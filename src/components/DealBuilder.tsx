'use client';

import React, { useState, useMemo } from 'react';
import {
  MessageCircle,
  Copy,
  Check,
  Percent,
  Sparkles,
  CheckSquare,
  Square,
  AlertTriangle,
  ArrowRight,
  TrendingDown,
  ShoppingBag,
  ExternalLink,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { InventoryItem, Store } from '@/lib/types';
import {
  calculateDaysUntilExpiry,
  formatCurrency,
  formatDateReadable,
  triggerHaptic,
} from '@/lib/utils';

interface DealBuilderProps {
  items: InventoryItem[];
  store: Store;
}

export function DealBuilder({ items, store }: DealBuilderProps) {
  // Filter tab: 'near-expiry' | 'slow-moving' | 'all'
  const [filterMode, setFilterMode] = useState<'near-expiry' | 'slow-moving' | 'all'>('near-expiry');
  // Selected item IDs mapped to custom discount percent (or global discount)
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

    let text = `🔥 *DHAMAKA OFFER from ${storeName.toUpperCase()}!* 🔥\n`;
    text += `⚡ *Flat ${discountPercent}% OFF on Selected Fresh Essentials!* ⚡\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━\n\n`;

    selectedItemsData.forEach((it, index) => {
      const days = calculateDaysUntilExpiry(it.expiry_date);
      const originalPrice = it.selling_price;
      const dealPrice = Math.max(1, Math.round(originalPrice * (1 - discountPercent / 100)));
      const expiryNote = days <= 7 ? `(Exp: ${days}d left)` : '';

      text += `${index + 1}. *${it.name}*\n`;
      text += `   • Regular Price: ~₹${originalPrice}~\n`;
      text += `   • *OFFER PRICE: ₹${dealPrice}* (Save ₹${originalPrice - dealPrice}!) ${expiryNote}\n\n`;
    });

    text += `━━━━━━━━━━━━━━━━━━━━━\n`;
    text += `💰 *Combo Deal:* Total MRP ~₹${totals.originalTotal}~ ➔ *YOU PAY: ₹${totals.dealTotal} ONLY!*\n`;
    text += `🎉 *TOTAL CUSTOMER SAVINGS: ₹${totals.savings}*\n\n`;
    text += `📍 *Store Address:* ${storeAddress}\n`;
    if (store.upi_id) {
      text += `💳 *UPI Accepted:* ${store.upi_id}\n`;
    }
    text += `\n📞 *To Order:* Reply to this message or Call *${storePhone}*\n`;
    text += `⏰ *Hurry! Offer valid until stocks last!* 🏃‍♂️💨`;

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
      try {
        confetti({ particleCount: 40, spread: 60, origin: { y: 0.85 } });
      } catch {}
    } catch (e) {
      console.warn('Clipboard write failed', e);
    }
  };

  // Launch WhatsApp
  const handleLaunchWhatsApp = () => {
    triggerHaptic(40);
    try {
      confetti({
        particleCount: 80,
        spread: 80,
        origin: { y: 0.8 },
      });
    } catch {}
    window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="space-y-4">
      {/* Step 1: Quick Filter Tabs (High contrast & large touch targets) */}
      <div className="bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 rounded-3xl p-3.5 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
            <ShoppingBag className="w-4 h-4 text-emerald-600 inline" /> 1. Select Items for Deal
          </span>
          <button
            type="button"
            onClick={handleSelectAllFiltered}
            className="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
          >
            {filteredItems.every((it) => selectedIds.includes(it.id))
              ? 'Deselect All'
              : 'Select All Filtered'}
          </button>
        </div>

        {/* Filter Mode Selector - 48px touch targets */}
        <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-2xl">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              setFilterMode('near-expiry');
            }}
            className={`min-h-[46px] rounded-xl text-xs font-bold flex flex-col items-center justify-center transition-all ${
              filterMode === 'near-expiry'
                ? 'bg-red-600 text-white shadow-md font-black'
                : 'text-slate-700 dark:text-slate-300 hover:bg-white/50'
            }`}
          >
            <span>Near Expiry ({nearExpiryItems.length})</span>
            <span className="text-[10px] opacity-90">&lt;15 Days</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              setFilterMode('slow-moving');
            }}
            className={`min-h-[46px] rounded-xl text-xs font-bold flex flex-col items-center justify-center transition-all ${
              filterMode === 'slow-moving'
                ? 'bg-amber-600 text-white shadow-md font-black'
                : 'text-slate-700 dark:text-slate-300 hover:bg-white/50'
            }`}
          >
            <span>Excess Stock ({slowMovingItems.length})</span>
            <span className="text-[10px] opacity-90">Slow Movers</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              setFilterMode('all');
            }}
            className={`min-h-[46px] rounded-xl text-xs font-bold flex flex-col items-center justify-center transition-all ${
              filterMode === 'all'
                ? 'bg-slate-900 text-white dark:bg-emerald-600 shadow-md font-black'
                : 'text-slate-700 dark:text-slate-300 hover:bg-white/50'
            }`}
          >
            <span>All Items ({items.length})</span>
            <span className="text-[10px] opacity-90">Everything</span>
          </button>
        </div>

        {/* Multi-select Items List */}
        <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
          {filteredItems.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500">
              No items in this category.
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
                  className={`min-h-[52px] p-2.5 rounded-2xl border-2 flex items-center justify-between gap-2.5 cursor-pointer select-none transition-all active:scale-[0.98] ${
                    isSelected
                      ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 shadow-sm'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-emerald-600 text-white'
                          : 'border-2 border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {isSelected && <Check className="w-4 h-4 stroke-[3px]" />}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-black text-slate-900 dark:text-white truncate">
                        {item.name}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500">
                        <span>Stock: {item.current_stock} {item.unit}</span>
                        <span>•</span>
                        <span
                          className={`font-bold ${
                            isUrgent
                              ? 'text-red-600'
                              : isWarning
                              ? 'text-amber-600'
                              : 'text-emerald-600'
                          }`}
                        >
                          {days <= 0 ? 'Expired' : `${days}d left`}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-sm font-black text-slate-900 dark:text-white">
                      {formatCurrency(item.selling_price)}
                    </div>
                    {isSelected && (
                      <div className="text-xs font-black text-emerald-600">
                        Deal: {formatCurrency(Math.round(item.selling_price * (1 - discountPercent / 100)))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Step 2: Quick Discount Percentages (10%, 20%, 50%) - Min 48px Touch Targets */}
      <div className="bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 rounded-3xl p-3.5 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
            <Percent className="w-4 h-4 text-emerald-600 inline" /> 2. Apply Quick Discount
          </span>
          <span className="text-xs font-black text-emerald-600 bg-emerald-100 dark:bg-emerald-950 px-2 py-0.5 rounded-md">
            Active: {discountPercent}% OFF
          </span>
        </div>

        {/* Presets: 10%, 20%, 50% as requested by prompt! */}
        <div className="grid grid-cols-4 gap-2">
          {[10, 20, 30, 50].map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => {
                triggerHaptic(20);
                setDiscountPercent(pct);
              }}
              className={`min-h-[50px] rounded-2xl font-black text-base flex flex-col items-center justify-center transition-all border-2 active:scale-95 ${
                discountPercent === pct
                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-lg ring-2 ring-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
              }`}
            >
              <span>{pct}%</span>
              <span className="text-[10px] font-bold opacity-80 uppercase leading-none">
                OFF
              </span>
            </button>
          ))}
        </div>

        {/* Custom Discount Slider */}
        <div className="flex items-center gap-3 pt-1">
          <span className="text-xs font-bold text-slate-500 whitespace-nowrap">Custom:</span>
          <input
            type="range"
            min="5"
            max="75"
            step="5"
            value={discountPercent}
            onChange={(e) => setDiscountPercent(parseInt(e.target.value))}
            className="w-full accent-emerald-600 h-2 bg-slate-200 rounded-lg cursor-pointer"
          />
          <span className="text-xs font-black text-slate-800 dark:text-slate-200 w-10 text-right">
            {discountPercent}%
          </span>
        </div>
      </div>

      {/* Step 3: Deal Financial Summary */}
      {selectedItemsData.length > 0 && (
        <div className="bg-gradient-to-r from-emerald-600 to-teal-700 rounded-3xl p-4 text-white shadow-xl flex items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-emerald-100">
              {selectedItemsData.length} Items Selected
            </div>
            <div className="text-2xl font-black flex items-baseline gap-2 mt-0.5">
              <span>₹{totals.dealTotal}</span>
              <span className="text-xs text-emerald-200 line-through">
                MRP ₹{totals.originalTotal}
              </span>
            </div>
          </div>

          <div className="bg-white/20 backdrop-blur-md rounded-2xl px-3 py-1.5 border border-white/30 text-right">
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-100">
              Customer Savings
            </div>
            <div className="text-lg font-black text-amber-300">
              Save ₹{totals.savings} ({discountPercent}%)
            </div>
          </div>
        </div>
      )}

      {/* Step 4: Live Formatted WhatsApp Message Preview */}
      <div className="bg-[#0b141a] text-slate-200 rounded-3xl p-4 shadow-xl border-2 border-slate-800 space-y-3">
        <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-full bg-[#25D366] text-white flex items-center justify-center">
              <MessageCircle className="w-4 h-4 fill-current stroke-none" />
            </span>
            <span className="text-xs font-bold text-white tracking-wide">
              WhatsApp Deal Preview
            </span>
          </div>

          {/* Copy Deal Text Button */}
          <button
            type="button"
            onClick={handleCopyMessage}
            disabled={selectedItemsData.length === 0}
            className="min-h-[40px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-emerald-400 flex items-center gap-1.5 active:scale-95 transition-transform disabled:opacity-40"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Text</span>
              </>
            )}
          </button>
        </div>

        {/* Message bubble */}
        <div className="bg-[#1f2c34] p-3.5 rounded-2xl border border-slate-700/60 font-mono text-xs text-slate-100 whitespace-pre-wrap leading-relaxed max-h-52 overflow-y-auto">
          {selectedItemsData.length > 0 ? (
            generatedMessage
          ) : (
            <span className="text-slate-400 italic">
              Select at least 1 item above to generate formatted WhatsApp promo string...
            </span>
          )}
        </div>

        {/* Optional Customer Phone Input */}
        <div>
          <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
            Send to Specific Customer / Broadcast (Optional Phone Number):
          </label>
          <input
            type="tel"
            value={customPhone}
            onChange={(e) => setCustomPhone(e.target.value)}
            placeholder="e.g. 919876543210 (Leave blank for WhatsApp Contact Picker)"
            className="w-full min-h-[44px] px-3 rounded-xl bg-[#111b21] border border-slate-700 text-white text-xs outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      {/* Step 5: Big 1-Tap Direct WhatsApp Launch Button (54px height touch target) */}
      <div className="pt-1">
        <button
          type="button"
          disabled={selectedItemsData.length === 0}
          onClick={handleLaunchWhatsApp}
          className="w-full min-h-[54px] rounded-2xl bg-[#25D366] hover:bg-[#20ba59] active:bg-[#1da850] text-slate-950 font-black text-base flex items-center justify-center gap-2.5 shadow-xl disabled:opacity-40 active:scale-95 transition-all"
        >
          <MessageCircle className="w-6 h-6 fill-current stroke-none" />
          <span>Share Deal on WhatsApp (1-Tap wa.me)</span>
          <ExternalLink className="w-4 h-4 stroke-[2.5px]" />
        </button>
        <p className="text-center text-[11px] text-slate-500 mt-2 font-medium">
          Opens WhatsApp directly with formatted offer text ready to send to customers or groups.
        </p>
      </div>
    </div>
  );
}
