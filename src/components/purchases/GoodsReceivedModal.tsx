'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  PackageCheck,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  Loader2,
  FileText,
  Truck,
} from 'lucide-react';
import {
  PurchaseOrder,
  PurchaseOrderLineItem,
  GRNLineItemInput,
  Supplier,
} from '@/lib/types';
import { triggerHaptic } from '@/lib/utils';
import { useLanguage } from '@/context/LanguageContext';
import { VoiceMicButton } from '@/components/voice/VoiceMicButton';
import { getSpeechLang } from '@/lib/voice/languages';
import { parseSpokenQuantity } from '@/lib/voice/spoken-quantity';
import { formatQuantity, healthyQuantity, sumQuantities } from '@/lib/quantity';

interface GoodsReceivedModalProps {
  order: PurchaseOrder | null;
  supplier?: Supplier;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (
    po: PurchaseOrder,
    items: GRNLineItemInput[],
    notes?: string
  ) => Promise<void>;
}

interface ReceivingItemState {
  poItemId: string;
  inventoryItemId?: string;
  productName: string;
  unit: string;
  orderedQty: number;
  previouslyReceived: number;
  remainingQty: number;
  receivingNow: string;
  damagedQty: string;
  notes: string;
}

export function GoodsReceivedModal({
  order,
  supplier,
  isOpen,
  onClose,
  onConfirm,
}: GoodsReceivedModalProps) {
  const { t, language } = useLanguage();
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [itemStates, setItemStates] = useState<ReceivingItemState[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  // Guards against a second submit firing before React re-renders the disabled
  // button. Double receipts would duplicate GRN line items and stock movements.
  const submittingRef = useRef(false);

  const activeSupplier = order?.supplier || supplier;

  useEffect(() => {
    if (isOpen && order) {
      setDeliveryNotes('');
      setError('');
      setSubmitting(false);
      submittingRef.current = false;

      const states: ReceivingItemState[] = (order.items || []).map((poItem) => {
        const ordered = Number(poItem.quantity) || 0;
        const prev = Number(poItem.received_qty) || 0;
        const remaining = Math.max(0, ordered - prev);

        return {
          poItemId: poItem.id,
          inventoryItemId: poItem.inventory_item_id,
          productName: poItem.product_name,
          unit: poItem.unit || 'pcs',
          orderedQty: ordered,
          previouslyReceived: prev,
          remainingQty: remaining,
          receivingNow: String(remaining), // default to remaining
          damagedQty: '0',
          notes: '',
        };
      });

      setItemStates(states);
    }
  }, [isOpen, order]);

  const handleItemChange = (
    poItemId: string,
    field: 'receivingNow' | 'damagedQty' | 'notes',
    value: any
  ) => {
    setItemStates((prev) =>
      prev.map((it) => {
        if (it.poItemId !== poItemId) return it;
        return {
          ...it,
          [field]: value,
        };
      })
    );
  };

  const handleFillAllRemaining = () => {
    triggerHaptic(10);
    setItemStates((prev) =>
      prev.map((it) => ({
        ...it,
        receivingNow: String(it.remainingQty),
        damagedQty: '0',
      }))
    );
  };

  const totalHealthyUnits = useMemo(() => {
    return sumQuantities(
      itemStates.map((it) => healthyQuantity(it.receivingNow, it.damagedQty))
    );
  }, [itemStates]);

  const totalDamagedUnits = useMemo(() => {
    return sumQuantities(itemStates.map((it) => Number(it.damagedQty) || 0));
  }, [itemStates]);

  const totalReceivingNow = useMemo(() => {
    return sumQuantities(itemStates.map((it) => Number(it.receivingNow) || 0));
  }, [itemStates]);

  const willBeFullyCompleted = useMemo(() => {
    return itemStates.every(
      (it) =>
        it.previouslyReceived + (Number(it.receivingNow) || 0) >= it.orderedQty
    );
  }, [itemStates]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order || submittingRef.current) return;

    if (totalReceivingNow <= 0) {
      setError('Please specify a received quantity greater than 0 for at least one item.');
      return;
    }

    // Validate damaged <= received
    for (const it of itemStates) {
      if (Number(it.damagedQty) > Number(it.receivingNow)) {
        setError(`Damaged quantity for "${it.productName}" cannot exceed received quantity.`);
        return;
      }
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError('');

    try {
      const inputs: GRNLineItemInput[] = itemStates
        .filter((it) => Number(it.receivingNow) > 0)
        .map((it) => ({
          po_item_id: it.poItemId,
          inventory_item_id: it.inventoryItemId,
          received_qty: Number(it.receivingNow) || 0,
          damaged_qty: Number(it.damagedQty) || 0,
          notes: it.notes.trim() || undefined,
          unit: it.unit,
        }));

      await onConfirm(order, inputs, deliveryNotes);
      onClose();
    } catch (err) {
      console.error('Failed to record goods received:', err);
      setError('Failed to record goods receipt. Please try again.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (!isOpen || !order) return null;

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
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-[#14532D] dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800 flex items-center justify-center font-bold">
              <PackageCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-[#1E293B] dark:text-white">
                  Record Goods Received
                </h2>
                <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                  {order.po_number}
                </span>
              </div>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                Verify incoming shipment from {activeSupplier?.name || 'Supplier'}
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

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-4 flex-1">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 dark:text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {/* Quick Action Banner */}
          <div className="bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 text-xs">
            <div className="flex items-center gap-2 text-[#14532D] dark:text-emerald-300">
              <Truck className="w-4 h-4 shrink-0" />
              <span>
                Enter quantities delivered in this shipment. Healthy items will automatically update inventory stock.
              </span>
            </div>

            <button
              type="button"
              onClick={handleFillAllRemaining}
              className="h-7 px-2.5 rounded-md bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-[11px] font-semibold text-[#14532D] dark:text-emerald-300 hover:bg-emerald-100/60 dark:hover:bg-emerald-900/60 shadow-2xs transition-colors shrink-0"
            >
              Fill All Remaining
            </button>
          </div>

          {/* Items Receiving Table */}
          <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-800 text-[#64748B] dark:text-slate-400 font-medium text-[13px] border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="py-2.5 px-3">Product Description</th>
                    <th className="py-2.5 px-2 text-center w-20">Ordered</th>
                    <th className="py-2.5 px-2 text-center w-20">Prior Recv</th>
                    <th className="py-2.5 px-2 text-center w-32">Receiving Now</th>
                    <th className="py-2.5 px-2 text-center w-20 text-red-600 dark:text-red-400">Damaged</th>
                    <th className="py-2.5 px-3 min-w-[120px]">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                  {itemStates.map((it) => {
                    const isFullyDelivered =
                      it.previouslyReceived + (Number(it.receivingNow) || 0) >= it.orderedQty;

                    return (
                      <tr key={it.poItemId} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50">
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-[#1E293B] dark:text-white">
                            {it.productName}
                          </div>
                          <div className="text-[10px] text-[#64748B] dark:text-slate-400">
                            Remaining: {formatQuantity(it.remainingQty)} {it.unit}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono text-slate-500 dark:text-slate-400">
                          {formatQuantity(it.orderedQty)} {it.unit}
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono text-slate-500 dark:text-slate-400">
                          {formatQuantity(it.previouslyReceived)}
                        </td>
                        <td className="py-2.5 px-2 text-center">
                          <div className="flex items-center justify-center gap-1">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={it.receivingNow || ''}
                              onChange={(e) =>
                                handleItemChange(
                                  it.poItemId,
                                  'receivingNow',
                                  e.target.value
                                )
                              }
                              className={`w-16 h-8 px-2 text-center rounded border font-mono text-xs font-semibold focus:outline-none ${
                                it.receivingNow && Number(it.receivingNow) > 0
                                  ? 'border-[#14532D] dark:border-emerald-500 text-[#14532D] dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/40'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-400 dark:text-slate-500'
                              }`}
                            />
                            {/* Optional voice entry for the delivered quantity.
                                Applies to this editable field only after review. */}
                            <VoiceMicButton
                              lang={getSpeechLang(language)}
                              label={`Received quantity for ${it.productName}`}
                              mode="quantity"
                              onApply={(text) => {
                                const parsed = parseSpokenQuantity(text);
                                if (!parsed || parsed.quantity < 0) {
                                  setError(t('voice.quantityNotUnderstood'));
                                  return;
                                }
                                triggerHaptic(10);
                                handleItemChange(
                                  it.poItemId,
                                  'receivingNow',
                                  String(parsed.quantity)
                                );
                              }}
                            />
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-center">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={it.damagedQty || ''}
                            onChange={(e) =>
                              handleItemChange(
                                it.poItemId,
                                'damagedQty',
                                e.target.value
                              )
                            }
                            placeholder="0"
                            className="w-16 h-8 px-1.5 text-center rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-red-600 dark:text-red-400 focus:outline-none focus:border-red-500"
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="text"
                            value={it.notes}
                            onChange={(e) =>
                              handleItemChange(
                                it.poItemId,
                                'notes',
                                e.target.value
                              )
                            }
                            placeholder="Condition notes..."
                            className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#1E293B] dark:text-slate-200 focus:outline-none"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Delivery & Transport Notes */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
              Delivery Slip / Vehicle / Courier Notes
            </label>
            <input
              type="text"
              value={deliveryNotes}
              onChange={(e) => setDeliveryNotes(e.target.value)}
              placeholder="e.g. Delivered by Tempo MH-12-AB-1234, Delivery Slip #891"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#1E293B] dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D]"
            />
          </div>

          {/* Summary Banner */}
          <div className="bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="text-[#1E293B] dark:text-white font-semibold flex items-center gap-2">
                <span>Adding to Stock:</span>
                <span className="font-mono text-sm text-[#14532D] dark:text-emerald-400 font-bold">
                  +{formatQuantity(totalHealthyUnits)} units
                </span>
                {totalDamagedUnits > 0 && (
                  <span className="font-mono text-xs text-red-600 dark:text-red-400">
                    ({formatQuantity(totalDamagedUnits)} damaged)
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[#64748B] dark:text-slate-400">
                {willBeFullyCompleted ? (
                  <span className="text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    This receipt fulfills all ordered quantities (Order will be marked Completed).
                  </span>
                ) : (
                  <span>
                    Some quantities remain unfulfilled (Order will be marked Partially Received).
                  </span>
                )}
              </div>
            </div>
          </div>
        </form>

        {/* Footer Actions */}
        <div className="bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between rounded-b-xl shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-[#64748B] dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={submitting || totalReceivingNow <= 0}
            onClick={handleSubmit}
            className="h-9 px-4.5 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <PackageCheck className="w-3.5 h-3.5" />
            )}
            <span>Confirm & Update Inventory Stock</span>
          </button>
        </div>
      </div>
    </div>
  );
}
