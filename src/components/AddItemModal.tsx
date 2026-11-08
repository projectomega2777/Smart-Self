'use client';

import React, { useState, useEffect } from 'react';
import { X, Check, Trash2 } from 'lucide-react';
import { InventoryItem } from '@/lib/types';
import { CATEGORIES } from '@/lib/sample-data';
import { useLanguage } from '@/context/LanguageContext';
import { triggerHaptic } from '@/lib/utils';

interface AddItemModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (item: Partial<InventoryItem>) => void;
  onDelete?: (id: string) => void;
  initialItem?: InventoryItem | null;
}

export function AddItemModal({
  isOpen,
  onClose,
  onSave,
  onDelete,
  initialItem,
}: AddItemModalProps) {
  const { t } = useLanguage();
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Dairy & Bakery');
  const [currentStock, setCurrentStock] = useState<number>(10);
  const [minStock, setMinStock] = useState<number>(5);
  const [unit, setUnit] = useState('pack');
  const [costPrice, setCostPrice] = useState<number>(20);
  const [sellingPrice, setSellingPrice] = useState<number>(25);
  const [expiryDate, setExpiryDate] = useState('');
  const [batchNumber, setBatchNumber] = useState('');

  useEffect(() => {
    if (initialItem) {
      setName(initialItem.name);
      setCategory(initialItem.category);
      setCurrentStock(initialItem.current_stock);
      setMinStock(initialItem.min_stock_threshold);
      setUnit(initialItem.unit);
      setCostPrice(initialItem.cost_price);
      setSellingPrice(initialItem.selling_price);
      setExpiryDate(initialItem.expiry_date);
      setBatchNumber(initialItem.batch_number || '');
    } else {
      const d = new Date();
      d.setDate(d.getDate() + 15);
      const formatted = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      setName('');
      setCategory('Dairy & Bakery');
      setCurrentStock(10);
      setMinStock(5);
      setUnit('pack');
      setCostPrice(20);
      setSellingPrice(25);
      setExpiryDate(formatted);
      setBatchNumber('');
    }
  }, [initialItem, isOpen]);

  if (!isOpen) return null;

  const handleQuickExpiry = (daysOffset: number) => {
    triggerHaptic(15);
    const d = new Date();
    d.setDate(d.getDate() + daysOffset);
    const formatted = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    setExpiryDate(formatted);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    triggerHaptic(30);
    onSave({
      id: initialItem?.id,
      name: name.trim(),
      category,
      current_stock: Number(currentStock),
      min_stock_threshold: Number(minStock),
      unit,
      cost_price: Number(costPrice),
      selling_price: Number(sellingPrice),
      expiry_date: expiryDate,
      batch_number: batchNumber.trim() || undefined,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-slate-900 w-full max-w-lg rounded-t-3xl sm:rounded-2xl max-h-[90vh] overflow-y-auto flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800">
        {/* Header */}
        <div className="sticky top-0 bg-white dark:bg-slate-900 z-10 p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {initialItem ? t('addItem.titleEdit') : t('addItem.titleAdd')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('addItem.subtitle')}
            </p>
          </div>
          <button
            onClick={() => {
              triggerHaptic(15);
              onClose();
            }}
            type="button"
            className="w-10 h-10 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 transition-colors"
            aria-label={t('common.close')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          {/* Item Name */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
              {t('addItem.nameLabel')} *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('addItem.namePlaceholder')}
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-base font-semibold focus:border-emerald-700 dark:focus:border-emerald-500 outline-none"
            />
          </div>

          {/* Category & Unit */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                {t('addItem.categoryLabel')}
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-semibold focus:border-emerald-700 dark:focus:border-emerald-500 outline-none"
              >
                {CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                {t('addItem.unitLabel')}
              </label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-semibold focus:border-emerald-700 dark:focus:border-emerald-500 outline-none"
              >
                <option value="pack">Pack / पैकेट</option>
                <option value="pcs">Pcs / नग</option>
                <option value="kg">Kg / किलो</option>
                <option value="g">g / ग्राम</option>
                <option value="L">L / लीटर</option>
                <option value="ml">ml / मिली</option>
                <option value="cup">Cup / कप</option>
                <option value="box">Box / डिब्बा</option>
                <option value="bag">Bag / बोरी</option>
                <option value="pouch">Pouch / पाउच</option>
              </select>
            </div>
          </div>

          {/* Current Stock & Min Threshold */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                {t('addItem.stockLabel')}
              </label>
              <input
                type="number"
                min="0"
                required
                value={currentStock}
                onChange={(e) => setCurrentStock(Math.max(0, parseInt(e.target.value) || 0))}
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-base font-bold focus:border-emerald-700 dark:focus:border-emerald-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                {t('addItem.minStockLabel')}
              </label>
              <input
                type="number"
                min="1"
                required
                value={minStock}
                onChange={(e) => setMinStock(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-base font-bold focus:border-emerald-700 dark:focus:border-emerald-500 outline-none"
              />
            </div>
          </div>

          {/* Pricing: Cost Price & Selling Price */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                {t('addItem.costPriceLabel')}
              </label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={costPrice}
                onChange={(e) => setCostPrice(parseFloat(e.target.value) || 0)}
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-base font-bold focus:border-emerald-700 dark:focus:border-emerald-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                {t('addItem.sellingPriceLabel')} *
              </label>
              <input
                type="number"
                min="0"
                step="0.5"
                required
                value={sellingPrice}
                onChange={(e) => setSellingPrice(parseFloat(e.target.value) || 0)}
                className="w-full min-h-[48px] px-3.5 rounded-xl border-2 border-emerald-700 dark:border-emerald-500 bg-emerald-50/20 dark:bg-emerald-950/20 text-slate-900 dark:text-white text-base font-black focus:border-emerald-700 dark:focus:border-emerald-400 outline-none"
              />
            </div>
          </div>

          {/* Expiry Date with 1-Tap Quick Select Buttons */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
              {t('addItem.expiryDateLabel')} *
            </label>

            <input
              type="date"
              required
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-base font-bold focus:border-emerald-700 dark:focus:border-emerald-500 outline-none mb-2"
            />

            {/* Quick Expiry Shortcuts for fast touch input */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-bold text-slate-500 mr-1">
                {t('addItem.quickExpiryHint')}
              </span>
              <button
                type="button"
                onClick={() => handleQuickExpiry(3)}
                className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg bg-red-100 hover:bg-red-200 text-red-800 border border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900 active:scale-95"
              >
                +3d
              </button>
              <button
                type="button"
                onClick={() => handleQuickExpiry(7)}
                className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900 active:scale-95"
              >
                +7d
              </button>
              <button
                type="button"
                onClick={() => handleQuickExpiry(14)}
                className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 border border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900 active:scale-95"
              >
                +14d
              </button>
              <button
                type="button"
                onClick={() => handleQuickExpiry(60)}
                className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 border border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900 active:scale-95"
              >
                +60d
              </button>
            </div>
          </div>

          {/* Batch Number */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
              {t('addItem.batchLabel')}
            </label>
            <input
              type="text"
              value={batchNumber}
              onChange={(e) => setBatchNumber(e.target.value)}
              placeholder="e.g. B-8812"
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-semibold focus:border-emerald-700 dark:focus:border-emerald-500 outline-none"
            />
          </div>

          {/* Bottom Actions - 48px Buttons */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-3">
            {initialItem && onDelete && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(30);
                  if (confirm(t('addItem.deleteConfirm'))) {
                    onDelete(initialItem.id);
                    onClose();
                  }
                }}
                className="min-h-[48px] px-4 rounded-xl bg-red-100 hover:bg-red-200 text-red-800 dark:bg-red-950 dark:text-red-300 font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                title={t('addItem.deleteItem')}
              >
                <Trash2 className="w-5 h-5" />
                <span className="text-xs">{t('common.delete')}</span>
              </button>
            )}

            <button
              type="submit"
              className="flex-1 min-h-[48px] px-6 rounded-xl bg-emerald-800 hover:bg-emerald-900 dark:bg-emerald-700 dark:hover:bg-emerald-800 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-xs active:scale-95 transition-transform"
            >
              <Check className="w-5 h-5 stroke-[3px]" />
              <span>{initialItem ? t('addItem.confirmSave') : t('addItem.confirmAdd')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
