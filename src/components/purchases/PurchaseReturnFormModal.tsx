'use client';

import React, { useState, useEffect } from 'react';
import {
  X,
  RotateCcw,
  Plus,
  Trash2,
  AlertCircle,
  Loader2,
  CheckCircle2,
  Package,
} from 'lucide-react';
import {
  InventoryItem,
  PurchaseOrder,
  PurchaseReturnInput,
  PurchaseReturnLineItemInput,
  PurchaseReturnReason,
  Supplier,
} from '@/lib/types';
import { triggerHaptic } from '@/lib/utils';
import { formatQuantity } from '@/lib/quantity';
import { formatCurrency } from '@/lib/currency';

interface PurchaseReturnFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (
    returnInput: PurchaseReturnInput,
    items: PurchaseReturnLineItemInput[],
    adjustStock: boolean
  ) => Promise<void>;
  suppliers: Supplier[];
  inventoryItems: InventoryItem[];
  purchaseOrders?: PurchaseOrder[];
  suggestedReturnNumber: string;
  initialPo?: PurchaseOrder | null;
  storeId: string;
}

interface ItemRowState {
  id: string;
  inventoryItemId?: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  reason: PurchaseReturnReason;
  unit?: string;
}

const REASONS: { id: PurchaseReturnReason; label: string }[] = [
  { id: 'damaged', label: 'Damaged / Broken' },
  { id: 'expired', label: 'Expired / Near Expiry' },
  { id: 'wrong_item', label: 'Wrong Item Delivered' },
  { id: 'quality', label: 'Poor Quality / Leakage' },
  { id: 'other', label: 'Other Reason' },
];

export function PurchaseReturnFormModal({
  isOpen,
  onClose,
  onSave,
  suppliers,
  inventoryItems,
  purchaseOrders = [],
  suggestedReturnNumber,
  initialPo,
  storeId,
}: PurchaseReturnFormModalProps) {
  const [supplierId, setSupplierId] = useState('');
  const [poId, setPoId] = useState('');
  const [returnNumber, setReturnNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [adjustStock, setAdjustStock] = useState(true);
  const [items, setItems] = useState<ItemRowState[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;

    if (initialPo) {
      setSupplierId(initialPo.supplier_id);
      setPoId(initialPo.id);
      setReturnNumber(suggestedReturnNumber);
      setNotes(`Return against PO ${initialPo.po_number}`);
      setAdjustStock(true);

      // Pre-fill line items from PO
      if (initialPo.items && initialPo.items.length > 0) {
        setItems(
          initialPo.items.map((pi) => ({
            id: crypto.randomUUID(),
            inventoryItemId: pi.inventory_item_id,
            productName: pi.product_name,
            quantity: 1,
            unitPrice: Number(pi.unit_price) || 0,
            reason: 'damaged',
            unit: pi.unit || 'pcs',
          }))
        );
      } else {
        setItems([]);
      }
    } else {
      setSupplierId(suppliers.length > 0 ? suppliers[0].id : '');
      setPoId('');
      setReturnNumber(suggestedReturnNumber);
      setNotes('');
      setAdjustStock(true);
      setItems([
        {
          id: crypto.randomUUID(),
          productName: '',
          quantity: 1,
          unitPrice: 0,
          reason: 'damaged',
        },
      ]);
    }

    setError('');
    setSubmitting(false);
  }, [isOpen, initialPo, suppliers, suggestedReturnNumber]);

  // When PO is selected, optionally populate items
  const handlePoChange = (selectedPoId: string) => {
    setPoId(selectedPoId);
    if (!selectedPoId) return;

    const po = purchaseOrders.find((p) => p.id === selectedPoId);
    if (po && po.items && po.items.length > 0) {
      setItems(
        po.items.map((pi) => ({
          id: crypto.randomUUID(),
          inventoryItemId: pi.inventory_item_id,
          productName: pi.product_name,
          quantity: 1,
          unitPrice: Number(pi.unit_price) || 0,
          reason: 'damaged',
          unit: pi.unit || 'pcs',
        }))
      );
      setNotes(`Return against order ${po.po_number}`);
    }
  };

  const handleAddItem = () => {
    triggerHaptic(10);
    setItems((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        productName: '',
        quantity: 1,
        unitPrice: 0,
        reason: 'damaged',
      },
    ]);
  };

  const handleRemoveItem = (id: string) => {
    triggerHaptic(10);
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  const handleProductSelect = (id: string, inventoryItemId: string) => {
    const inv = inventoryItems.find((i) => i.id === inventoryItemId);
    if (!inv) return;

    setItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              inventoryItemId: inv.id,
              productName: inv.name,
              unitPrice: Number(inv.cost_price) || Number(inv.selling_price) || 0,
              unit: inv.unit || 'pcs',
            }
          : item
      )
    );
  };

  const handleItemChange = (
    id: string,
    field: keyof ItemRowState,
    value: any
  ) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, [field]: value } : item))
    );
  };

  if (!isOpen) return null;

  const totalReturnValue = items.reduce(
    (sum, i) => sum + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0),
    0
  );

  const supplierPos = purchaseOrders.filter(
    (po) => !supplierId || po.supplier_id === supplierId
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!supplierId) {
      setError('Please select a supplier');
      return;
    }

    if (!returnNumber.trim()) {
      setError('Return memo number is required');
      return;
    }

    if (items.length === 0) {
      setError('Please add at least one item to return');
      return;
    }

    for (const it of items) {
      if (!it.productName.trim()) {
        setError('All line items must have a product name');
        return;
      }
      if (Number(it.quantity) <= 0) {
        setError(`Quantity for "${it.productName}" must be greater than zero`);
        return;
      }
      if (Number(it.unitPrice) < 0) {
        setError(`Unit price for "${it.productName}" cannot be negative`);
        return;
      }
    }

    setSubmitting(true);
    triggerHaptic(20);

    try {
      await onSave(
        {
          store_id: storeId,
          supplier_id: supplierId,
          po_id: poId || undefined,
          return_number: returnNumber.trim(),
          status: 'pending',
          total_amount: totalReturnValue,
          notes: notes.trim() || undefined,
        },
        items.map((i) => ({
          inventory_item_id: i.inventoryItemId,
          product_name: i.productName.trim(),
          quantity: Number(i.quantity),
          unit_price: Number(i.unitPrice),
          reason: i.reason,
          unit: i.unit,
        })),
        adjustStock
      );

      onClose();
    } catch (err: any) {
      console.error('Failed to create purchase return:', err);
      setError(err.message || 'Failed to record return');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-2xs"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal Dialog */}
      <div className="relative bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 w-full max-w-2xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between rounded-t-xl shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-[#14532D] dark:text-emerald-400 border border-emerald-100 dark:border-emerald-800/60 flex items-center justify-center font-bold">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#1E293B] dark:text-white">
                Record Purchase Return
              </h2>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                Return damaged, expired or incorrect goods back to supplier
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

        {/* Scrollable Form */}
        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-lg text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Supplier & Linked PO */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
                Supplier <span className="text-red-500">*</span>
              </label>
              <select
                value={supplierId}
                onChange={(e) => {
                  setSupplierId(e.target.value);
                  setPoId('');
                }}
                required
                className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600"
              >
                <option value="">Select supplier...</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
                Link to Purchase Order (Optional)
              </label>
              <select
                value={poId}
                onChange={(e) => handlePoChange(e.target.value)}
                className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600"
              >
                <option value="">None / Direct Return</option>
                {supplierPos.map((po) => (
                  <option key={po.id} value={po.id}>
                    {po.po_number} — {formatCurrency(Number(po.total_amount))}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Return Memo Number */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
              Return Memo / Debit Note # <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={returnNumber}
              onChange={(e) => setReturnNumber(e.target.value)}
              required
              className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-mono font-bold text-[#1E293B] dark:text-white focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600"
            />
          </div>

          {/* Items Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-[#1E293B] dark:text-white uppercase tracking-wider">
                Items Being Returned ({items.length})
              </label>
              <button
                type="button"
                onClick={handleAddItem}
                className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-semibold text-[#14532D] dark:text-emerald-400 flex items-center gap-1 shadow-2xs transition-colors"
              >
                <Plus className="w-3 h-3" />
                <span>Add Item</span>
              </button>
            </div>

            <div className="space-y-2.5">
              {items.map((item, idx) => (
                <div
                  key={item.id}
                  className="p-3 bg-[#F8FAF9] dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#64748B] dark:text-slate-400">
                      #{idx + 1}
                    </span>
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(item.id)}
                        className="text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Pick Inventory or Type Custom Name */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-medium text-[#64748B] dark:text-slate-400 mb-0.5">
                        Inventory Item
                      </label>
                      <select
                        value={item.inventoryItemId || ''}
                        onChange={(e) =>
                          handleProductSelect(item.id, e.target.value)
                        }
                        className="w-full h-8 px-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600"
                      >
                        <option value="">Custom / Not in inventory</option>
                        {inventoryItems.map((inv) => (
                          <option key={inv.id} value={inv.id}>
                            {inv.name} (Stock: {formatQuantity(inv.current_stock ?? 0)})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-medium text-[#64748B] dark:text-slate-400 mb-0.5">
                        Product Description
                      </label>
                      <input
                        type="text"
                        value={item.productName}
                        onChange={(e) =>
                          handleItemChange(item.id, 'productName', e.target.value)
                        }
                        placeholder="Item name"
                        required
                        className="w-full h-8 px-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600"
                      />
                    </div>
                  </div>

                  {/* Quantity, Unit Price, Reason */}
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] font-medium text-[#64748B] dark:text-slate-400 mb-0.5">
                        Return Qty
                      </label>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={item.quantity || ''}
                        onChange={(e) =>
                          handleItemChange(
                            item.id,
                            'quantity',
                            parseFloat(e.target.value) || 0
                          )
                        }
                        required
                        className="w-full h-8 px-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-medium text-[#64748B] dark:text-slate-400 mb-0.5">
                        Unit Price (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={item.unitPrice || ''}
                        onChange={(e) =>
                          handleItemChange(
                            item.id,
                            'unitPrice',
                            parseFloat(e.target.value) || 0
                          )
                        }
                        required
                        className="w-full h-8 px-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-medium text-[#64748B] dark:text-slate-400 mb-0.5">
                        Reason
                      </label>
                      <select
                        value={item.reason}
                        onChange={(e) =>
                          handleItemChange(
                            item.id,
                            'reason',
                            e.target.value as PurchaseReturnReason
                          )
                        }
                        className="w-full h-8 px-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600"
                      >
                        {REASONS.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Automatic Inventory Reduction Checkbox */}
          <div className="p-3 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-xl flex items-start gap-2.5">
            <input
              type="checkbox"
              id="adjustStockCheckbox"
              checked={adjustStock}
              onChange={(e) => setAdjustStock(e.target.checked)}
              className="mt-0.5 rounded text-[#14532D] focus:ring-[#14532D]"
            />
            <label
              htmlFor="adjustStockCheckbox"
              className="text-xs text-[#14532D] dark:text-emerald-300 cursor-pointer"
            >
              <span className="font-bold block">
                Automatically decrement store inventory stock
              </span>
              <span className="text-[11px] text-emerald-800 dark:text-emerald-400 mt-0.5 block">
                When enabled, returns reduce active store stock and write traceable movement audit records.
              </span>
            </label>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
              Remarks / Dispatch Notes
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Returned with delivery driver Mohan"
              className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600"
            />
          </div>

          {/* Value Summary */}
          <div className="bg-[#F8FAF9] dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-between">
            <span className="text-xs font-bold text-[#1E293B] dark:text-white">
              Total Return Credit Value
            </span>
            <span className="text-base font-bold text-[#14532D] dark:text-emerald-400">
              {formatCurrency(totalReturnValue)}
            </span>
          </div>

          {/* Footer Actions */}
          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || items.length === 0}
              className="h-9 px-4 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-xs font-semibold text-white flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Recording...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Record Return (₹{totalReturnValue.toFixed(0)})</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
