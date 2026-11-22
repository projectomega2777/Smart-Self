'use client';

import React, { useState } from 'react';
import {
  X,
  Printer,
  Edit2,
  Trash2,
  CreditCard,
  Calendar,
  Phone,
  Building,
  CheckCircle2,
  AlertCircle,
  Clock,
  Plus,
  Loader2,
  FileText,
} from 'lucide-react';
import {
  InvoicePaymentStatus,
  PurchaseInvoice,
  PurchasePayment,
  Store,
  Supplier,
} from '@/lib/types';
import { useAuth } from '@/context/AuthContext';
import { triggerHaptic } from '@/lib/utils';
import { formatCurrency } from '@/lib/currency';

interface InvoiceDetailModalProps {
  invoice: PurchaseInvoice | null;
  supplier?: Supplier;
  store: Store;
  isOpen: boolean;
  onClose: () => void;
  onEdit: (invoice: PurchaseInvoice) => void;
  onDelete: (invoiceId: string) => Promise<void>;
  onOpenRecordPayment: (invoice: PurchaseInvoice) => void;
  onDeletePayment: (paymentId: string, invoiceId: string) => Promise<void>;
}

const STATUS_CONFIG: Record<
  InvoicePaymentStatus,
  { label: string; bg: string; text: string; border: string; icon: any }
> = {
  unpaid: {
    label: 'Unpaid',
    bg: 'bg-red-50',
    text: 'text-red-700',
    border: 'border-red-200',
    icon: AlertCircle,
  },
  partially_paid: {
    label: 'Partially Paid',
    bg: 'bg-amber-50',
    text: 'text-amber-700',
    border: 'border-amber-200',
    icon: Clock,
  },
  paid: {
    label: 'Fully Paid',
    bg: 'bg-emerald-50',
    text: 'text-emerald-700',
    border: 'border-emerald-200',
    icon: CheckCircle2,
  },
};

export function InvoiceDetailModal({
  invoice,
  supplier,
  store,
  isOpen,
  onClose,
  onEdit,
  onDelete,
  onOpenRecordPayment,
  onDeletePayment,
}: InvoiceDetailModalProps) {
  const { user } = useAuth();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletingPaymentId, setDeletingPaymentId] = useState<string | null>(null);

  if (!isOpen || !invoice) return null;

  const isOwner = !user || user.role === 'owner';
  const canManage = isOwner || user?.role === 'manager';
  const activeSupplier = invoice.supplier || supplier;

  const totalAmount = Number(invoice.total_amount) || 0;
  const amountPaid = Number(invoice.amount_paid) || 0;
  const remainingBalance = Math.max(0, totalAmount - amountPaid);
  const percentPaid = totalAmount > 0 ? Math.min(100, Math.round((amountPaid / totalAmount) * 100)) : 0;

  const statusCfg = STATUS_CONFIG[invoice.status] || STATUS_CONFIG.unpaid;
  const StatusIcon = statusCfg.icon;

  const handleDelete = async () => {
    setDeleting(true);
    triggerHaptic(20);
    try {
      await onDelete(invoice.id);
      onClose();
    } catch (err) {
      console.error('Failed to delete invoice:', err);
    } finally {
      setDeleting(false);
    }
  };

  const handleDeletePayment = async (paymentId: string) => {
    setDeletingPaymentId(paymentId);
    triggerHaptic(15);
    try {
      await onDeletePayment(paymentId, invoice.id);
    } catch (err) {
      console.error('Failed to remove payment:', err);
    } finally {
      setDeletingPaymentId(null);
    }
  };

  const handlePrint = () => {
    triggerHaptic(15);
    window.print();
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
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-[#14532D] dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800 flex items-center justify-center font-bold">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-[#1E293B] dark:text-white font-mono">
                  {invoice.invoice_number}
                </h2>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border flex items-center gap-1 ${statusCfg.bg} ${statusCfg.text} ${statusCfg.border}`}
                >
                  <StatusIcon className="w-3 h-3" />
                  <span>{statusCfg.label}</span>
                </span>
              </div>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                {activeSupplier?.name || 'Distributor'} · Recorded{' '}
                {new Date(invoice.invoice_date).toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handlePrint}
              className="p-1.5 rounded-md text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title="Print Invoice"
            >
              <Printer className="w-4 h-4" />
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

        {/* Scrollable Content */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Supplier & Store Meta */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#F8FAF9] dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div>
              <span className="text-[10px] font-semibold text-[#64748B] dark:text-slate-400 uppercase tracking-wider block">
                Billed By (Supplier)
              </span>
              <p className="text-xs font-bold text-[#1E293B] dark:text-white mt-0.5">
                {activeSupplier?.name || 'Wholesale Supplier'}
              </p>
              {activeSupplier?.phone && (
                <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5 flex items-center gap-1">
                  <Phone className="w-3 h-3 text-slate-400" />
                  <span>{activeSupplier.phone}</span>
                </p>
              )}
              {activeSupplier?.gst_number && (
                <p className="text-[10px] font-mono text-[#64748B] dark:text-slate-400 mt-0.5">
                  GSTIN: {activeSupplier.gst_number}
                </p>
              )}
            </div>

            <div>
              <span className="text-[10px] font-semibold text-[#64748B] dark:text-slate-400 uppercase tracking-wider block">
                Store Destination
              </span>
              <p className="text-xs font-bold text-[#1E293B] dark:text-white mt-0.5">
                {store.name} ({store.branch_name || 'Main Branch'})
              </p>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
                {invoice.due_date ? (
                  <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                    <Calendar className="w-3 h-3" />
                    Due on {new Date(invoice.due_date).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </span>
                ) : (
                  <span>Due on receipt</span>
                )}
              </p>
            </div>
          </div>

          {/* Payment Progress Bar */}
          <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#1E293B] dark:text-white">
                Payment Realization
              </span>
              <span className="text-xs font-mono font-bold text-[#14532D] dark:text-emerald-400">
                {percentPaid}% Paid
              </span>
            </div>

            <div className="w-full h-2.5 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden border border-slate-200/80 dark:border-slate-600">
              <div
                className={`h-full transition-all duration-300 ${
                  percentPaid >= 100
                    ? 'bg-emerald-600'
                    : percentPaid > 0
                    ? 'bg-amber-500'
                    : 'bg-slate-200 dark:bg-slate-600'
                }`}
                style={{ width: `${percentPaid}%` }}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-700 text-center">
              <div>
                <span className="text-[10px] text-[#64748B] dark:text-slate-400 block">Total Bill</span>
                <span className="text-xs font-bold text-[#1E293B] dark:text-white">
                  {formatCurrency(totalAmount)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-emerald-700 dark:text-emerald-400 block">Paid So Far</span>
                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                  {formatCurrency(amountPaid)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-red-600 dark:text-red-400 block">Due Balance</span>
                <span className="text-xs font-bold text-red-600 dark:text-red-400">
                  {formatCurrency(remainingBalance)}
                </span>
              </div>
            </div>
          </div>

          {/* Financial Breakdown */}
          <div className="bg-[#F8FAF9] dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#64748B] dark:text-slate-400">Subtotal (Taxable Value)</span>
              <span className="font-mono text-[#1E293B] dark:text-white">
                {formatCurrency(Number(invoice.subtotal))}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#64748B] dark:text-slate-400">GST / Taxes</span>
              <span className="font-mono text-[#1E293B] dark:text-white">
                {formatCurrency(Number(invoice.tax_amount))}
              </span>
            </div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs font-bold">
              <span className="text-[#1E293B] dark:text-white">Invoice Total</span>
              <span className="text-sm font-mono text-[#14532D] dark:text-emerald-400">
                {formatCurrency(totalAmount)}
              </span>
            </div>
          </div>

          {/* Payment History */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#1E293B] dark:text-white uppercase tracking-wider">
                Payment Transactions ({invoice.payments?.length || 0})
              </h3>
              {remainingBalance > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10);
                    onOpenRecordPayment(invoice);
                  }}
                  className="h-7 px-2.5 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-[11px] font-semibold flex items-center gap-1 shadow-2xs transition-colors"
                >
                  <Plus className="w-3 h-3" />
                  <span>Record Payment</span>
                </button>
              )}
            </div>

            {(!invoice.payments || invoice.payments.length === 0) ? (
              <div className="p-4 bg-white dark:bg-slate-800 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-center">
                <CreditCard className="w-5 h-5 text-slate-400 mx-auto mb-1" />
                <p className="text-xs text-[#64748B] dark:text-slate-400">
                  No payments recorded yet for this invoice.
                </p>
                {remainingBalance > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenRecordPayment(invoice)}
                    className="mt-2 text-xs font-semibold text-[#14532D] dark:text-emerald-400 hover:underline"
                  >
                    + Record First Payment
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                {invoice.payments.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between p-2.5 bg-white dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 rounded bg-emerald-50 dark:bg-emerald-950 text-[#14532D] dark:text-emerald-300 font-bold text-[10px] flex items-center justify-center uppercase">
                        {p.payment_method === 'upi'
                          ? 'UPI'
                          : p.payment_method === 'cash'
                          ? 'Cash'
                          : p.payment_method === 'cheque'
                          ? 'Chq'
                          : 'Bank'}
                      </span>
                      <div>
                        <div className="font-semibold text-[#1E293B] dark:text-white">
                          {formatCurrency(Number(p.amount))}
                        </div>
                        <div className="text-[10px] text-[#64748B] dark:text-slate-400">
                          {new Date(p.payment_date).toLocaleDateString('en-IN', {
                            day: 'numeric',
                            month: 'short',
                          })}
                          {p.reference ? ` · Ref: ${p.reference}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {p.notes && (
                        <span className="text-[10px] text-slate-400 italic hidden sm:inline">
                          {p.notes}
                        </span>
                      )}
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => handleDeletePayment(p.id)}
                          disabled={deletingPaymentId === p.id}
                          className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                          title="Delete Payment"
                        >
                          {deletingPaymentId === p.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Notes */}
          {invoice.notes && (
            <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
              <span className="text-[10px] font-semibold text-[#64748B] dark:text-slate-400 uppercase block">
                Billing Remarks
              </span>
              <p className="text-xs text-[#1E293B] dark:text-slate-200 mt-0.5">{invoice.notes}</p>
            </div>
          )}

          {/* Delete Confirmation Warning */}
          {confirmDelete && (
            <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-red-800 dark:text-red-200">
                    Delete this invoice permanently?
                  </p>
                  <p className="text-[11px] text-red-700 dark:text-red-300 mt-0.5">
                    This will also remove all associated payment entries and cannot be undone.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="h-7 px-2.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="h-7 px-3 rounded bg-red-600 hover:bg-red-700 text-xs font-semibold text-white flex items-center gap-1 shadow-2xs"
                >
                  {deleting ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <span>Confirm Delete</span>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-5 py-3 flex items-center justify-between rounded-b-xl shrink-0">
          <div>
            {isOwner && !confirmDelete && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="h-8 px-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-800 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-700 dark:text-red-400 text-xs font-semibold flex items-center gap-1 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {canManage && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(10);
                  onEdit(invoice);
                }}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center gap-1 shadow-2xs transition-colors"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
            )}

            {remainingBalance > 0 && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(15);
                  onOpenRecordPayment(invoice);
                }}
                className="h-8 px-3.5 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-xs font-semibold text-white flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>Record Payment ({formatCurrency(remainingBalance)})</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
