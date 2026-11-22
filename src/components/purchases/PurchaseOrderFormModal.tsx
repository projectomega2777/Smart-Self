'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Plus,
  Trash2,
  Calendar,
  Save,
  Send,
  Loader2,
  AlertCircle,
  Package,
  Sparkles,
} from 'lucide-react';
import {
  InventoryItem,
  PurchaseOrder,
  PurchaseOrderLineItem,
  PurchaseOrderLineItemInput,
  PurchaseOrderStatus,
  Supplier,
} from '@/lib/types';
import { triggerHaptic } from '@/lib/utils';
import { formatQuantity } from '@/lib/quantity';
import { formatCurrency } from '@/lib/currency';
import { UNIT_OPTIONS } from '@/lib/categories';

interface PurchaseOrderFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (
    order: Omit<PurchaseOrder, 'id' | 'created_at' | 'updated_at' | 'items'> & {
      id?: string;
    },
    items: PurchaseOrderLineItemInput[]
  ) => Promise<void>;
  suppliers: Supplier[];
  inventoryItems: InventoryItem[];
  suggestedPoNumber: string;
  initialOrder?: PurchaseOrder | null;
  storeId: string;
}

interface DraftLineItem {
  id?: string;
  inventory_item_id?: string;
  product_name: string;
  sku?: string;
  quantity: number;
  unit: string;
  unit_price: number;
  discount: number;
  total: number;
}

export function PurchaseOrderFormModal({
  isOpen,
  onClose,
  onSave,
  suppliers,
  inventoryItems,
  suggestedPoNumber,
  initialOrder,
  storeId,
}: PurchaseOrderFormModalProps) {
  const [supplierId, setSupplierId] = useState('');
  const [poNumber, setPoNumber] = useState('');
  const [expectedDate, setExpectedDate] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [taxAmount, setTaxAmount] = useState<number>(0);
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [lineItems, setLineItems] = useState<DraftLineItem[]>([]);
  const [selectedInventoryId, setSelectedInventoryId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const isEditing = !!initialOrder;

  // Active suppliers list
  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => s.is_active),
    [suppliers]
  );

  // Low stock inventory suggestions
  const lowStockSuggestions = useMemo(() => {
    return inventoryItems.filter(
      (item) => item.current_stock <= item.min_stock_threshold
    );
  }, [inventoryItems]);

  useEffect(() => {
    if (isOpen) {
      if (initialOrder) {
        setSupplierId(initialOrder.supplier_id);
        setPoNumber(initialOrder.po_number);
        setExpectedDate(initialOrder.expected_delivery_date || '');
        setDeliveryNotes(initialOrder.delivery_notes || '');
        setTaxAmount(Number(initialOrder.tax_amount) || 0);
        setDiscountAmount(Number(initialOrder.discount_amount) || 0);

        const items: DraftLineItem[] = (initialOrder.items || []).map((it) => ({
          id: it.id,
          inventory_item_id: it.inventory_item_id,
          product_name: it.product_name,
          sku: it.sku,
          quantity: it.quantity,
          unit: it.unit,
          unit_price: it.unit_price,
          discount: it.discount,
          total: it.total,
        }));
        setLineItems(items);
      } else {
        setSupplierId(activeSuppliers[0]?.id || '');
        setPoNumber(suggestedPoNumber);
        setExpectedDate('');
        setDeliveryNotes('Standard delivery requested');
        setTaxAmount(0);
        setDiscountAmount(0);

        // Pre-populate with low-stock shortage items if creating fresh order
        if (lowStockSuggestions.length > 0) {
          const autoItems: DraftLineItem[] = lowStockSuggestions.slice(0, 5).map((it) => {
            const suggested = Math.max(1, it.min_stock_threshold * 2 - it.current_stock);
            const price = Number(it.cost_price) || 0;
            return {
              inventory_item_id: it.id,
              product_name: it.name,
              sku: it.barcode,
              quantity: suggested,
              unit: it.unit || 'pcs',
              unit_price: price,
              discount: 0,
              total: suggested * price,
            };
          });
          setLineItems(autoItems);
        } else {
          setLineItems([]);
        }
      }
      setError('');
      setSaving(false);
    }
  }, [isOpen, initialOrder, suggestedPoNumber, activeSuppliers, lowStockSuggestions]);

  // Recalculate line total on qty/price/disc change
  const handleItemChange = (
    index: number,
    field: keyof DraftLineItem,
    val: any
  ) => {
    setLineItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== index) return it;
        const updated = { ...it, [field]: val };
        const q = Number(updated.quantity) || 0;
        const p = Number(updated.unit_price) || 0;
        const d = Number(updated.discount) || 0;
        updated.total = Math.max(0, q * p - d);
        return updated;
      })
    );
  };

  const handleAddManualItem = () => {
    triggerHaptic(10);
    setLineItems((prev) => [
      ...prev,
      {
        product_name: '',
        quantity: 1,
        unit: 'pcs',
        unit_price: 0,
        discount: 0,
        total: 0,
      },
    ]);
  };

  const handleAddFromInventory = (itemId: string) => {
    if (!itemId) return;
    const inv = inventoryItems.find((i) => i.id === itemId);
    if (!inv) return;

    triggerHaptic(10);
    const suggested = Math.max(1, inv.min_stock_threshold * 2 - inv.current_stock);
    const price = Number(inv.cost_price) || 0;

    setLineItems((prev) => [
      ...prev,
      {
        inventory_item_id: inv.id,
        product_name: inv.name,
        sku: inv.barcode,
        quantity: suggested,
        unit: inv.unit || 'pcs',
        unit_price: price,
        discount: 0,
        total: suggested * price,
      },
    ]);
    setSelectedInventoryId('');
  };

  const handleRemoveItem = (index: number) => {
    triggerHaptic(15);
    setLineItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  // Calculations
  const subtotal = useMemo(
    () => lineItems.reduce((acc, it) => acc + (Number(it.total) || 0), 0),
    [lineItems]
  );
  const grandTotal = useMemo(
    () => Math.max(0, subtotal + Number(taxAmount || 0) - Number(discountAmount || 0)),
    [subtotal, taxAmount, discountAmount]
  );

  const handleSubmit = async (targetStatus: PurchaseOrderStatus) => {
    if (!supplierId) {
      setError('Please select a supplier for this purchase order.');
      return;
    }
    if (!poNumber.trim()) {
      setError('Purchase Order number is required.');
      return;
    }
    if (lineItems.length === 0) {
      setError('Please add at least one line item to the order.');
      return;
    }

    // Validate that line items have product names and quantities > 0
    for (const it of lineItems) {
      if (!it.product_name.trim()) {
        setError('All line items must have a product description.');
        return;
      }
      if (Number(it.quantity) <= 0) {
        setError(`Quantity for "${it.product_name}" must be greater than 0.`);
        return;
      }
    }

    setSaving(true);
    setError('');

    try {
      await onSave(
        {
          ...(initialOrder ? { id: initialOrder.id } : {}),
          store_id: storeId,
          supplier_id: supplierId,
          po_number: poNumber.trim(),
          status: targetStatus,
          subtotal,
          tax_amount: Number(taxAmount) || 0,
          discount_amount: Number(discountAmount) || 0,
          total_amount: grandTotal,
          delivery_notes: deliveryNotes.trim() || undefined,
          expected_delivery_date: expectedDate || undefined,
        },
        lineItems.map((it) => ({
          id: it.id,
          inventory_item_id: it.inventory_item_id,
          product_name: it.product_name.trim(),
          sku: it.sku?.trim(),
          quantity: Number(it.quantity) || 1,
          unit: it.unit || 'pcs',
          unit_price: Number(it.unit_price) || 0,
          discount: Number(it.discount) || 0,
          total: Number(it.total) || 0,
          received_qty: 0,
        }))
      );
      onClose();
    } catch (err) {
      console.error('Failed to save purchase order:', err);
      setError('Failed to save purchase order. Please check your connection.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-2xs"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal Dialog */}
      <div className="relative bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 w-full max-w-3xl max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between rounded-t-xl shrink-0">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-[#14532D] dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800 flex items-center justify-center font-bold">
              <Package className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-[#1E293B] dark:text-white">
                {isEditing ? `Edit Purchase Order (${initialOrder?.po_number})` : 'New Purchase Order'}
              </h2>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                Draft or submit order directly to supplier
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600 dark:text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {/* Top Form Grid: Supplier, PO#, Expected Date */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 rounded-xl border border-slate-100 dark:border-slate-700/60">
            {/* Supplier Selector */}
            <div>
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
                Supplier <span className="text-red-500">*</span>
              </label>
              {activeSuppliers.length === 0 ? (
                <div className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 p-2 rounded-lg border border-amber-200 dark:border-amber-800">
                  No suppliers found. Please add a supplier first.
                </div>
              ) : (
                <select
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-[#1E293B] dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors"
                  required
                >
                  <option value="">Select a supplier...</option>
                  {activeSuppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} {s.contact_person ? `(${s.contact_person})` : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* PO Number */}
            <div>
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
                PO Number <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono font-medium text-[#1E293B] dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors"
                required
              />
            </div>

            {/* Expected Delivery Date */}
            <div>
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
                Expected Delivery Date
              </label>
              <input
                type="date"
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#1E293B] dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors"
              />
            </div>
          </div>

          {/* Line Items Section */}
          <div className="space-y-2.5">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
                Order Items ({lineItems.length})
              </h3>

              {/* Add from inventory dropdown + manual item */}
              <div className="flex items-center gap-2 w-full sm:w-auto">
                {inventoryItems.length > 0 && (
                  <select
                    value={selectedInventoryId}
                    onChange={(e) => handleAddFromInventory(e.target.value)}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#1E293B] dark:text-slate-200 focus:outline-none max-w-[200px] truncate"
                  >
                    <option value="">+ Add from store stock...</option>
                    {inventoryItems.map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.name} (Stock: {formatQuantity(inv.current_stock)} {inv.unit})
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={handleAddManualItem}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center gap-1 shadow-2xs transition-colors shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
                  <span>Custom Item</span>
                </button>
              </div>
            </div>

            {/* Line Items Table */}
            <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-800 text-[#64748B] dark:text-slate-400 font-medium text-[13px] border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3 min-w-[180px]">Item Description</th>
                      <th className="py-2.5 px-2 w-20 text-center">Qty</th>
                      <th className="py-2.5 px-2 w-20 text-center">Unit</th>
                      <th className="py-2.5 px-2 w-24 text-right">Cost (₹)</th>
                      <th className="py-2.5 px-2 w-20 text-right">Disc (₹)</th>
                      <th className="py-2.5 px-3 w-28 text-right">Total (₹)</th>
                      <th className="py-2.5 px-2 w-10 text-center"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700 bg-white dark:bg-slate-900">
                    {lineItems.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-6 text-center text-[#64748B] dark:text-slate-400 italic"
                        >
                          No items added yet. Choose from store stock or add a custom item.
                        </td>
                      </tr>
                    ) : (
                      lineItems.map((item, idx) => (
                        <tr key={idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50">
                          <td className="py-2 px-3 font-mono text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              value={item.product_name}
                              onChange={(e) =>
                                handleItemChange(idx, 'product_name', e.target.value)
                              }
                              placeholder="Product name / SKU"
                              className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#1E293B] dark:text-slate-200 focus:outline-none focus:border-[#14532D]"
                              required
                            />
                          </td>
                          <td className="py-2 px-2 text-center">
                            <input
                              type="number"
                              min="0.1"
                              step="any"
                              value={item.quantity || ''}
                              onChange={(e) =>
                                handleItemChange(
                                  idx,
                                  'quantity',
                                  parseFloat(e.target.value) || 0
                                )
                              }
                              className="w-16 h-8 px-1.5 text-center rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-[#1E293B] dark:text-slate-200 focus:outline-none focus:border-[#14532D]"
                              required
                            />
                          </td>
                          <td className="py-2 px-2 text-center">
                            <select
                              value={item.unit}
                              onChange={(e) =>
                                handleItemChange(idx, 'unit', e.target.value)
                              }
                              className="w-16 h-8 px-1 rounded border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 focus:outline-none"
                            >
                              {UNIT_OPTIONS.map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.unit_price || ''}
                              onChange={(e) =>
                                handleItemChange(
                                  idx,
                                  'unit_price',
                                  parseFloat(e.target.value) || 0
                                )
                              }
                              className="w-20 h-8 px-1.5 text-right rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-[#1E293B] dark:text-slate-200 focus:outline-none focus:border-[#14532D]"
                            />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.discount || ''}
                              onChange={(e) =>
                                handleItemChange(
                                  idx,
                                  'discount',
                                  parseFloat(e.target.value) || 0
                                )
                              }
                              className="w-16 h-8 px-1.5 text-right rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-[#1E293B] dark:text-slate-200 focus:outline-none focus:border-[#14532D]"
                            />
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-bold text-[#1E293B] dark:text-white">
                            {formatCurrency(item.total)}
                          </td>
                          <td className="py-2 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(idx)}
                              className="p-1 rounded text-slate-400 hover:text-red-600 transition-colors"
                              title="Remove item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Delivery Notes & Summary Totals */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <div>
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
                Delivery Instructions / Notes
              </label>
              <textarea
                value={deliveryNotes}
                onChange={(e) => setDeliveryNotes(e.target.value)}
                placeholder="e.g. Call before delivery, unload at rear entrance..."
                rows={3}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#1E293B] dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] resize-none"
              />
            </div>

            <div className="bg-slate-50/80 dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
              <div className="flex justify-between text-[#64748B] dark:text-slate-400">
                <span>Items Subtotal:</span>
                <span className="font-mono font-semibold text-[#1E293B] dark:text-white">
                  {formatCurrency(subtotal)}
                </span>
              </div>

              <div className="flex items-center justify-between text-[#64748B] dark:text-slate-400">
                <span>Tax / GST:</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={taxAmount || ''}
                  onChange={(e) => setTaxAmount(parseFloat(e.target.value) || 0)}
                  placeholder="0.00"
                  className="w-24 h-7 px-2 text-right rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 font-mono text-xs focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between text-[#64748B] dark:text-slate-400">
                <span>Discount:</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={discountAmount || ''}
                  onChange={(e) =>
                    setDiscountAmount(parseFloat(e.target.value) || 0)
                  }
                  placeholder="0.00"
                  className="w-24 h-7 px-2 text-right rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 font-mono text-xs focus:outline-none"
                />
              </div>

              <div className="flex justify-between items-center pt-2 border-t border-slate-200 dark:border-slate-700 font-bold text-sm text-[#1E293B] dark:text-white">
                <span>Total Estimated Cost:</span>
                <span className="text-[#14532D] dark:text-emerald-400 font-mono text-base">
                  {formatCurrency(grandTotal)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between rounded-b-xl shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-[#64748B] dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            Cancel
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSubmit('draft')}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5 shadow-2xs transition-colors disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5 text-slate-500" />
              <span>Save as Draft</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => handleSubmit('submitted')}
              className="h-9 px-4.5 rounded-lg bg-[#14532D] hover:bg-[#166534] text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Submit Order</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
