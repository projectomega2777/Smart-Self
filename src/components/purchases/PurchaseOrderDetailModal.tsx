'use client';

import React, { useState } from 'react';
import {
  X,
  Printer,
  MessageSquare,
  Edit2,
  Trash2,
  Send,
  XCircle,
  CheckCircle2,
  Calendar,
  Phone,
  Package,
  PackageCheck,
  FileText,
  AlertTriangle,
  Loader2,
  History,
  Receipt,
  RotateCcw,
} from 'lucide-react';
import {
  PurchaseOrder,
  PurchaseOrderStatus,
  Supplier,
  Store,
} from '@/lib/types';
import { useAuth } from '@/context/AuthContext';
import { triggerHaptic } from '@/lib/utils';
import { formatCurrency } from '@/lib/currency';

interface PurchaseOrderDetailModalProps {
  order: PurchaseOrder | null;
  supplier?: Supplier;
  store: Store;
  grnCount?: number;
  isOpen: boolean;
  onClose: () => void;
  onEdit: (order: PurchaseOrder) => void;
  onStatusChange: (orderId: string, status: PurchaseOrderStatus) => Promise<void>;
  onDelete: (orderId: string) => Promise<void>;
  onOpenReceiveGoods?: (order: PurchaseOrder) => void;
  onOpenViewGrns?: (order: PurchaseOrder) => void;
  onCreateInvoice?: (order: PurchaseOrder) => void;
  onOpenReturnGoods?: (order: PurchaseOrder) => void;
}

export function PurchaseOrderDetailModal({
  order,
  supplier,
  store,
  grnCount = 0,
  isOpen,
  onClose,
  onEdit,
  onStatusChange,
  onDelete,
  onOpenReceiveGoods,
  onOpenViewGrns,
  onCreateInvoice,
  onOpenReturnGoods,
}: PurchaseOrderDetailModalProps) {
  const { user } = useAuth();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [processing, setProcessing] = useState(false);

  if (!isOpen || !order) return null;

  const isOwner = !user || user.role === 'owner';
  const canManage = isOwner || user?.role === 'manager';
  const activeSupplier = order.supplier || supplier;

  // WhatsApp order text generation
  const generateWhatsAppMessage = () => {
    let msg = `📦 *PURCHASE ORDER: ${order.po_number}*\n`;
    msg += `🏢 *From:* ${store.name.toUpperCase()} (${store.branch_name || 'Main Counter'})\n`;
    msg += `📍 *Delivery Address:* ${store.address || 'Standard Store Address'}\n`;
    if (order.expected_delivery_date) {
      msg += `📅 *Expected Delivery:* ${order.expected_delivery_date}\n`;
    }
    msg += `\n*REQUIRED ITEMS:*\n`;

    (order.items || []).forEach((item, idx) => {
      msg += `${idx + 1}. *${item.product_name}* — ${item.quantity} ${item.unit} @ ₹${item.unit_price}\n`;
    });

    msg += `\n💰 *Total Estimated Value:* ₹${Number(order.total_amount).toFixed(2)}\n`;
    if (order.delivery_notes) {
      msg += `📝 *Instructions:* ${order.delivery_notes}\n`;
    }
    msg += `\nPlease confirm order receipt and expected delivery schedule. Thank you!`;
    return encodeURIComponent(msg);
  };

  const handleSendWhatsApp = () => {
    triggerHaptic(15);
    const text = generateWhatsAppMessage();
    const phone = activeSupplier?.phone?.replace(/[^0-9]/g, '');
    const url = phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handlePrint = () => {
    triggerHaptic(15);
    window.print();
  };

  const handleStatusTransition = async (newStatus: PurchaseOrderStatus) => {
    triggerHaptic(20);
    setProcessing(true);
    try {
      await onStatusChange(order.id, newStatus);
    } catch (err) {
      console.error('Failed to change order status:', err);
    } finally {
      setProcessing(false);
    }
  };

  const handleDelete = async () => {
    triggerHaptic(25);
    setProcessing(true);
    try {
      await onDelete(order.id);
      onClose();
    } catch (err) {
      console.error('Failed to delete order:', err);
    } finally {
      setProcessing(false);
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
      <div className="relative bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 w-full max-w-3xl max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between rounded-t-xl shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-[#14532D] dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800 flex items-center justify-center font-bold">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold font-mono text-[#1E293B] dark:text-white">
                  {order.po_number}
                </h2>
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                  {order.status.replace('_', ' ')}
                </span>
              </div>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                Created on{' '}
                {new Date(order.created_at).toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5 shadow-2xs transition-colors"
              title="Print Order"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span className="hidden sm:inline">Print</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Supplier & Store Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 rounded-xl border border-slate-100 dark:border-slate-700/60 text-xs">
            <div>
              <span className="text-[10px] font-bold uppercase text-[#64748B] dark:text-slate-400 block mb-1">
                Supplier Information
              </span>
              <div className="font-semibold text-sm text-[#1E293B] dark:text-white">
                {activeSupplier?.name || 'Wholesale Supplier'}
              </div>
              {activeSupplier?.contact_person && (
                <div className="text-[#64748B] dark:text-slate-400 mt-0.5">
                  Attn: {activeSupplier.contact_person}
                </div>
              )}
              {activeSupplier?.phone && (
                <div className="text-[#64748B] dark:text-slate-400 mt-0.5 flex items-center gap-1">
                  <Phone className="w-3 h-3" />
                  <span>{activeSupplier.phone}</span>
                </div>
              )}
            </div>

            <div>
              <span className="text-[10px] font-bold uppercase text-[#64748B] dark:text-slate-400 block mb-1">
                Delivery Schedule
              </span>
              <div className="text-[#1E293B] dark:text-slate-200">
                <strong>Expected:</strong>{' '}
                {order.expected_delivery_date
                  ? new Date(order.expected_delivery_date).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })
                  : 'Standard Dispatch'}
              </div>
              {order.submitted_at && (
                <div className="text-[#64748B] dark:text-slate-400 mt-0.5">
                  Submitted: {new Date(order.submitted_at).toLocaleDateString('en-IN')}
                </div>
              )}
              {order.completed_at && (
                <div className="text-emerald-700 dark:text-emerald-400 font-medium mt-0.5">
                  Fulfilled: {new Date(order.completed_at).toLocaleDateString('en-IN')}
                </div>
              )}
            </div>
          </div>

          {/* Delivery Notes */}
          {order.delivery_notes && (
            <div className="text-xs bg-white dark:bg-slate-800 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="font-semibold text-[#1E293B] dark:text-slate-200 block mb-0.5">
                Delivery Instructions:
              </span>
              <p className="text-[#64748B] dark:text-slate-400">{order.delivery_notes}</p>
            </div>
          )}

          {/* Line Items Table */}
          <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden shadow-2xs">
            <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
                Ordered Products ({order.items?.length || 0})
              </h3>
              {grnCount > 0 && onOpenViewGrns && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10);
                    onOpenViewGrns(order);
                  }}
                  className="text-[13px] font-medium text-[#14532D] dark:text-emerald-400 hover:underline flex items-center gap-1"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Shipment Receipts ({grnCount})</span>
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-white dark:bg-slate-900 text-[#64748B] dark:text-slate-400 font-medium text-[13px] border-b border-slate-100 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Description</th>
                    <th className="py-2.5 px-3 text-center">Ordered</th>
                    <th className="py-2.5 px-3 text-center">Fulfillment</th>
                    <th className="py-2.5 px-3 text-right">Unit Price</th>
                    <th className="py-2.5 px-3 text-right">Discount</th>
                    <th className="py-2.5 px-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                  {(order.items || []).map((item, idx) => {
                    const recv = Number(item.received_qty) || 0;
                    const ord = Number(item.quantity) || 0;
                    const isFull = recv >= ord;
                    const isPartial = recv > 0 && recv < ord;

                    return (
                      <tr key={item.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50">
                        <td className="py-2.5 px-3 font-mono text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-[#1E293B] dark:text-white">
                            {item.product_name}
                          </div>
                          {item.sku && (
                            <div className="text-[10px] font-mono text-slate-400">
                              SKU: {item.sku}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-[#1E293B] dark:text-slate-200">
                          {item.quantity} {item.unit}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`font-mono text-[11px] font-semibold px-2 py-0.5 rounded ${
                              isFull
                                ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                                : isPartial
                                ? 'bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {recv} / {ord} {item.unit}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#1E293B] dark:text-slate-200">
                          {formatCurrency(Number(item.unit_price))}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-400">
                          {Number(item.discount) > 0 ? formatCurrency(Number(item.discount)) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-[#1E293B] dark:text-white">
                          {formatCurrency(Number(item.total))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Financial Breakdown */}
          <div className="flex justify-end">
            <div className="w-full sm:w-72 bg-slate-50/80 dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
              <div className="flex justify-between text-[#64748B] dark:text-slate-400">
                <span>Subtotal:</span>
                <span className="font-mono text-[#1E293B] dark:text-white">
                  {formatCurrency(Number(order.subtotal))}
                </span>
              </div>
              {Number(order.tax_amount) > 0 && (
                <div className="flex justify-between text-[#64748B] dark:text-slate-400">
                  <span>GST / Tax:</span>
                  <span className="font-mono text-[#1E293B] dark:text-white">
                    +{formatCurrency(Number(order.tax_amount))}
                  </span>
                </div>
              )}
              {Number(order.discount_amount) > 0 && (
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                  <span>Discount:</span>
                  <span className="font-mono">
                    -{formatCurrency(Number(order.discount_amount))}
                  </span>
                </div>
              )}
              <div className="flex justify-between items-center pt-2 border-t border-slate-200 dark:border-slate-700 font-bold text-sm text-[#1E293B] dark:text-white">
                <span>Total Amount:</span>
                <span className="text-[#14532D] dark:text-emerald-400 font-mono text-base">
                  {formatCurrency(Number(order.total_amount))}
                </span>
              </div>
            </div>
          </div>

          {/* Delete Confirmation Warning */}
          {confirmDelete && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <p className="font-semibold text-red-800 dark:text-red-200">
                    Delete purchase order {order.po_number}?
                  </p>
                  <p className="text-red-700 dark:text-red-300 mt-0.5">
                    This will permanently remove the order record and all line items.
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-[#64748B] dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={processing}
                  className="h-8 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition-colors"
                >
                  {processing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  Confirm Delete
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-5 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-3 rounded-b-xl shrink-0">
          <div>
            {isOwner && (order.status === 'draft' || order.status === 'cancelled') && !confirmDelete && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="h-8 px-3 rounded-lg text-xs font-medium text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Order</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap justify-end w-full sm:w-auto">
            {order.status === 'draft' && canManage && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEdit(order);
                  }}
                  className="h-8 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5 shadow-2xs transition-colors"
                >
                  <Edit2 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Edit Draft</span>
                </button>

                <button
                  type="button"
                  disabled={processing}
                  onClick={() => handleStatusTransition('submitted')}
                  className="h-8 px-4 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors"
                >
                  {processing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>Submit Order</span>
                </button>
              </>
            )}

            {order.status === 'submitted' && (
              <>
                {canManage && (
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => handleStatusTransition('cancelled')}
                    className="h-8 px-3 rounded-lg border border-red-200 dark:border-red-900 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-1.5 transition-colors"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Cancel Order</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSendWhatsApp}
                  className="h-8 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Send via WhatsApp</span>
                </button>
              </>
            )}

            {(order.status === 'submitted' ||
              order.status === 'partially_received' ||
              order.status === 'completed') &&
              onCreateInvoice &&
              canManage && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    onClose();
                    onCreateInvoice(order);
                  }}
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5 shadow-2xs transition-colors"
                  title="Generate supplier invoice from this order"
                >
                  <Receipt className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
                  <span>Record Bill</span>
                </button>
              )}

            {(order.status === 'partially_received' ||
              order.status === 'completed') &&
              onOpenReturnGoods &&
              canManage && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    onClose();
                    onOpenReturnGoods(order);
                  }}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5 shadow-2xs transition-colors"
                  title="Create return against this order"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                  <span>Return</span>
                </button>
              )}

            {(order.status === 'submitted' || order.status === 'partially_received') && onOpenReceiveGoods && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(20);
                  onClose();
                  onOpenReceiveGoods(order);
                }}
                className="h-8 px-4 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors"
              >
                <PackageCheck className="w-3.5 h-3.5" />
                <span>Receive Goods</span>
              </button>
            )}

            {order.status === 'completed' && (
              <span className="text-xs text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-200 font-medium flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Order Fully Fulfilled</span>
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
