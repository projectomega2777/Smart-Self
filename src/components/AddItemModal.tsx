'use client';

import React, { useEffect, useState } from 'react';
import { X, Check, Trash2, AlertCircle, Package } from 'lucide-react';
import { InventoryItem } from '@/lib/types';
import {
  CATEGORIES,
  UNIT_OPTIONS,
  categoryTranslationKey,
  isUnitOption,
  normalizeCategory,
  normalizeUnitSafe,
  unitTranslationKey,
} from '@/lib/categories';
import { useLanguage } from '@/context/LanguageContext';
import { useAuth } from '@/context/AuthContext';
import { triggerHaptic } from '@/lib/utils';
import { clampQuantity } from '@/lib/quantity';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface AddItemModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (item: Partial<InventoryItem>) => void | Promise<void>;
  onDelete?: (id: string) => void | Promise<void>;
  initialItem?: InventoryItem | null;
}

type FieldErrors = {
  name?: string;
  sellingPrice?: string;
  costPrice?: string;
  stock?: string;
  unit?: string;
};

export function AddItemModal({
  isOpen,
  onClose,
  onSave,
  onDelete,
  initialItem,
}: AddItemModalProps) {
  const { t } = useLanguage();
  const { user } = useAuth();

  const [name, setName] = useState('');
  const [category, setCategory] = useState('Other');
  const [currentStock, setCurrentStock] = useState<string>('0');
  const [unit, setUnit] = useState('pack');
  const [costPrice, setCostPrice] = useState<number>(0);
  const [sellingPrice, setSellingPrice] = useState<number>(0);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [isSaving, setIsSaving] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const isOwnerOrManager =
    !user || user.role === 'owner' || user.role === 'manager';

  useEffect(() => {
    if (!isOpen) return;

    if (initialItem) {
      setName(initialItem.name);
      setCategory(normalizeCategory(initialItem.category));
      setCurrentStock(String(initialItem.current_stock));
      setUnit(normalizeUnitSafe(initialItem.unit));
      setCostPrice(initialItem.cost_price);
      setSellingPrice(initialItem.selling_price);
    } else {
      setName('');
      setCategory('Other');
      setCurrentStock('0');
      setUnit('pack');
      setCostPrice(0);
      setSellingPrice(0);
    }
    setErrors({});
    setIsSaving(false);
    setShowDeleteConfirm(false);
  }, [initialItem, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) return null;

  const validate = (): boolean => {
    const next: FieldErrors = {};
    if (!name.trim()) next.name = t('messages.requiredName') || 'Enter the product name';
    if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) {
      next.sellingPrice = t('messages.requiredPrice') || 'Enter a selling price greater than ₹0';
    }
    if (!Number.isFinite(costPrice) || costPrice < 0) {
      next.costPrice = t('messages.invalidCost') || 'Cost price cannot be negative';
    }
    if (!Number.isFinite(Number(currentStock)) || Number(currentStock) < 0) {
      next.stock = t('messages.invalidStock') || 'Stock quantity cannot be negative';
    }
    if (!isUnitOption(unit)) {
      next.unit = 'Choose a supported unit';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!validate() || isSaving) return;

    setIsSaving(true);
    triggerHaptic(20);

    try {
      await onSave({
        name: name.trim(),
        category,
        current_stock: clampQuantity(currentStock),
        min_stock_threshold: initialItem?.min_stock_threshold ?? 0,
        unit,
        cost_price: Math.max(0, Number(costPrice) || 0),
        selling_price: Math.max(0, Number(sellingPrice) || 0),
        expiry_date: initialItem?.expiry_date || undefined,
        batch_number: initialItem?.batch_number || undefined,
        barcode: initialItem?.barcode || undefined,
      });
      onClose();
    } catch {
      // Error notifications are handled in context
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!initialItem || !onDelete) return;
    setIsDeleting(true);
    try {
      await onDelete(initialItem.id);
      setShowDeleteConfirm(false);
      onClose();
    } catch {
      // Handled in context
    } finally {
      setIsDeleting(false);
    }
  };

  const inputClass =
    'w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-[#1E293B] dark:text-white placeholder:text-[#64748B] dark:placeholder:text-slate-500 outline-none focus:border-[#1E3A8A] dark:focus:border-blue-500 transition-colors';

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-item-modal-title"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-fadeIn"
      >
        <div
          className="relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 overflow-hidden text-[#1E293B] dark:text-white"
          onClick={(event) => event.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-900/30 border border-blue-100 dark:border-blue-800/50 flex items-center justify-center text-[#1E3A8A] dark:text-blue-400">
                <Package className="w-5 h-5 stroke-[2px]" />
              </div>
              <div>
                <h2
                  id="add-item-modal-title"
                  className="text-base font-bold text-[#1E293B] dark:text-white"
                >
                  {initialItem
                    ? t('addItem.titleEdit') || 'Edit Product'
                    : t('addItem.titleAdd') || 'Add New Product'}
                </h2>
                <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                  {t('addItem.subtitle') || 'Enter product details, pricing, and stock'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              aria-label={t('common.close') || 'Close'}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4 stroke-[2px]" />
            </button>
          </div>

          {/* Form */}
          <form
            onSubmit={handleSubmit}
            className="p-5 space-y-4 max-h-[calc(85vh-120px)] overflow-y-auto"
          >
            {/* Product Name */}
            <div>
              <label
                htmlFor="add-item-name"
                className="mb-1 block text-xs font-semibold text-[#1E293B] dark:text-slate-200"
              >
                {t('addItem.nameLabel') || 'Product Name'} *
              </label>
              <input
                id="add-item-name"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t('addItem.namePlaceholder') || 'e.g. Aashirvaad Shudh Chakki Atta 5kg'}
                aria-invalid={!!errors.name}
                className={inputClass}
              />
              {errors.name && (
                <p className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  <AlertCircle className="h-3 w-3" />
                  {errors.name}
                </p>
              )}
            </div>

            {/* Category & Unit */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="add-item-category"
                  className="mb-1 block text-xs font-semibold text-[#1E293B] dark:text-slate-200"
                >
                  {t('addItem.categoryLabel') || 'Category'}
                </label>
                <select
                  id="add-item-category"
                  value={category}
                  onChange={(event) => setCategory(event.target.value)}
                  className={inputClass}
                >
                  {CATEGORIES.filter((item) => item !== 'All').map((item) => (
                    <option key={item} value={item}>
                      {t(categoryTranslationKey(item))}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="add-item-unit"
                  className="mb-1 block text-xs font-semibold text-[#1E293B] dark:text-slate-200"
                >
                  {t('addItem.unitLabel') || 'Unit'}
                </label>
                <select
                  id="add-item-unit"
                  value={unit}
                  onChange={(event) => setUnit(event.target.value)}
                  className={inputClass}
                >
                  {UNIT_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {t(unitTranslationKey(option))}
                    </option>
                  ))}
                </select>
                {errors.unit && (
                  <p className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    <AlertCircle className="h-3 w-3" />
                    {errors.unit}
                  </p>
                )}
              </div>
            </div>

            {/* Current Stock */}
            <div>
              <label
                htmlFor="add-item-stock"
                className="mb-1 block text-xs font-semibold text-[#1E293B] dark:text-slate-200"
              >
                {t('addItem.stockLabel') || 'Available Stock'} *
              </label>
              <input
                id="add-item-stock"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={currentStock}
                onChange={(event) => setCurrentStock(event.target.value)}
                aria-invalid={!!errors.stock}
                className={inputClass}
              />
              {errors.stock && (
                <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  {errors.stock}
                </p>
              )}
            </div>

            {/* Pricing: Cost Price & Selling Price (MRP) */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="add-item-cost"
                  className="mb-1 block text-xs font-semibold text-[#1E293B] dark:text-slate-200"
                >
                  {t('addItem.costPriceLabel') || 'Cost Price (₹)'}
                </label>
                <input
                  id="add-item-cost"
                  type="number"
                  min="0"
                  step="0.01"
                  value={costPrice}
                  onChange={(event) => setCostPrice(Number(event.target.value))}
                  aria-invalid={!!errors.costPrice}
                  className={inputClass}
                />
                {errors.costPrice && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    {errors.costPrice}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="add-item-selling"
                  className="mb-1 block text-xs font-semibold text-[#1E293B] dark:text-slate-200"
                >
                  {t('addItem.sellingPriceLabel') || 'Selling Price / MRP (₹)'} *
                </label>
                <input
                  id="add-item-selling"
                  type="number"
                  min="0"
                  step="0.01"
                  value={sellingPrice}
                  onChange={(event) =>
                    setSellingPrice(Number(event.target.value))
                  }
                  aria-invalid={!!errors.sellingPrice}
                  className={`${inputClass} font-semibold text-[#1E3A8A]`}
                />
                {errors.sellingPrice && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    {errors.sellingPrice}
                  </p>
                )}
              </div>
            </div>

            {/* Actions Footer */}
            <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div>
                {initialItem && onDelete && isOwnerOrManager && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(30);
                      setShowDeleteConfirm(true);
                    }}
                    disabled={isSaving}
                    className="h-10 px-3.5 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-700 dark:text-rose-400 text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    title={t('addItem.deleteItem') || 'Delete product'}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t('common.delete') || 'Delete'}</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSaving}
                  className="h-10 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#1E293B] dark:text-slate-200 text-xs font-medium transition-colors"
                >
                  {t('common.cancel') || 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="h-10 px-5 rounded-lg bg-[#1E3A8A] hover:bg-[#1D4ED8] dark:bg-blue-700 dark:hover:bg-blue-600 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-2xs active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Check className="w-4 h-4 stroke-[2.5px]" />
                  <span>
                    {isSaving
                      ? t('common.saving') || 'Saving...'
                      : initialItem
                      ? t('addItem.confirmSave') || 'Save Changes'
                      : t('addItem.confirmAdd') || 'Add to Inventory'}
                  </span>
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      <ConfirmDialog
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={handleConfirmDelete}
        title={t('addItem.deleteItem')}
        message={t('addItem.deleteConfirm', {
          name: initialItem?.name ?? '',
        })}
        confirmLabel={t('common.delete')}
        loading={isDeleting}
      />
    </>
  );
}
