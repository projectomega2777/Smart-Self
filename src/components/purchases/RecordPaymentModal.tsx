'use client';

import React, { useState, useEffect } from 'react';
import {
  X,
  CreditCard,
  IndianRupee,
  Calendar,
  FileText,
  Loader2,
  CheckCircle2,
  AlertCircle,
  QrCode,
  Building,
} from 'lucide-react';
import {
  PurchaseInvoice,
  PurchasePaymentInput,
  PurchasePaymentMethod,
  Supplier,
} from '@/lib/types';
import { triggerHaptic } from '@/lib/utils';
import { formatCurrency } from '@/lib/currency';

interface RecordPaymentModalProps {
  invoice: PurchaseInvoice | null;
  supplier?: Supplier;
  isOpen: boolean;
  onClose: () => void;
  onRecordPayment: (payment: PurchasePaymentInput) => Promise<void>;
}

const PAYMENT_METHODS: {
  id: PurchasePaymentMethod;
  label: string;
  sub: string;
}[] = [
  { id: 'upi', label: 'UPI / QR', sub: 'Instant transfer' },
  { id: 'cash', label: 'Cash', sub: 'Cash drawer' },
  { id: 'bank_transfer', label: 'Bank (NEFT/RTGS)', sub: 'Direct transfer' },
  { id: 'cheque', label: 'Cheque', sub: 'Bank cheque' },
];

export function RecordPaymentModal({
  invoice,
  supplier,
  isOpen,
  onClose,
  onRecordPayment,
}: RecordPaymentModalProps) {
  const [amount, setAmount] = useState<string>('');
  const [method, setMethod] = useState<PurchasePaymentMethod>('upi');
  const [paymentDate, setPaymentDate] = useState<string>('');
  const [reference, setReference] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>('');

  const activeSupplier = invoice?.supplier || supplier;

  // Calculate current outstanding balance
  const remainingBalance = Math.max(
    0,
    Number(invoice?.total_amount || 0) - Number(invoice?.amount_paid || 0)
  );

  useEffect(() => {
    if (isOpen && invoice) {
      const today = new Date().toISOString().split('T')[0];
      setPaymentDate(today);
      setAmount(remainingBalance > 0 ? remainingBalance.toString() : '');
      setMethod('upi');
      setReference('');
      setNotes('');
      setError('');
      setSubmitting(false);
    }
  }, [isOpen, invoice, remainingBalance]);

  if (!isOpen || !invoice) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const paymentAmount = Number(amount);
    if (isNaN(paymentAmount) || paymentAmount <= 0) {
      setError('Please enter a valid payment amount greater than ₹0');
      return;
    }

    if (paymentAmount > remainingBalance) {
      setError(
        `Amount (₹${paymentAmount}) exceeds the remaining balance (₹${remainingBalance.toFixed(2)})`
      );
      return;
    }

    if (!paymentDate) {
      setError('Payment date is required');
      return;
    }

    setSubmitting(true);
    triggerHaptic(20);

    try {
      await onRecordPayment({
        store_id: invoice.store_id,
        invoice_id: invoice.id,
        amount: paymentAmount,
        payment_method: method,
        payment_date: paymentDate,
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
      });

      onClose();
    } catch (err: any) {
      console.error('Failed to submit payment:', err);
      setError(err.message || 'Payment recording failed. Please try again.');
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
      <div className="relative bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 w-full max-w-md max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between rounded-t-xl z-10">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-[#14532D] dark:text-emerald-400 border border-emerald-100 dark:border-emerald-800/60 flex items-center justify-center font-bold">
              <CreditCard className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#1E293B] dark:text-white">Record Payment</h2>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                {invoice.invoice_number} · {activeSupplier?.name || 'Supplier'}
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

        {/* Content Form */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-lg text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Invoice Summary Card */}
          <div className="bg-[#F8FAF9] dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#64748B] dark:text-slate-400">Total Invoice Value</span>
              <span className="font-semibold text-[#1E293B] dark:text-white">
                {formatCurrency(Number(invoice.total_amount))}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#64748B] dark:text-slate-400">Already Paid</span>
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                {formatCurrency(Number(invoice.amount_paid || 0))}
              </span>
            </div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <span className="text-xs font-bold text-[#1E293B] dark:text-white">
                Remaining Balance
              </span>
              <span className="text-sm font-bold text-[#14532D] dark:text-emerald-400">
                {formatCurrency(remainingBalance)}
              </span>
            </div>
          </div>

          {/* Quick Amount Chips */}
          {remainingBalance > 0 && (
            <div>
              <label className="block text-[11px] font-semibold text-[#64748B] dark:text-slate-400 uppercase tracking-wider mb-1.5">
                Quick Fill Amount
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10);
                    setAmount(remainingBalance.toString());
                  }}
                  className={`h-8 px-2 rounded-lg text-xs font-semibold border transition-colors flex items-center justify-center gap-1 ${
                    Number(amount) === remainingBalance
                      ? 'bg-[#14532D] dark:bg-emerald-700 text-white border-[#14532D] dark:border-emerald-600'
                      : 'bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#1E293B] dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <span>Full Balance</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10);
                    setAmount((remainingBalance / 2).toFixed(2));
                  }}
                  className={`h-8 px-2 rounded-lg text-xs font-semibold border transition-colors flex items-center justify-center gap-1 ${
                    Number(amount) === Number((remainingBalance / 2).toFixed(2))
                      ? 'bg-[#14532D] dark:bg-emerald-700 text-white border-[#14532D] dark:border-emerald-600'
                      : 'bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#1E293B] dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <span>50% ({formatCurrency(remainingBalance / 2)})</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10);
                    setAmount('');
                  }}
                  className="h-8 px-2 rounded-lg text-xs font-semibold border bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#64748B] dark:text-slate-400 border-slate-200 dark:border-slate-700 flex items-center justify-center"
                >
                  <span>Custom</span>
                </button>
              </div>
            </div>
          )}

          {/* Payment Amount Input */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
              Payment Amount (₹) <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 font-bold text-sm">
                ₹
              </span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={remainingBalance}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                required
                className="w-full h-10 pl-8 pr-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-base font-bold text-[#1E293B] dark:text-white focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600 focus:border-[#14532D] dark:focus:border-emerald-600 transition-colors"
              />
            </div>
          </div>

          {/* Payment Method Selector */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1.5">
              Payment Method <span className="text-red-500">*</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {PAYMENT_METHODS.map((pm) => {
                const isSelected = method === pm.id;
                return (
                  <button
                    key={pm.id}
                    type="button"
                    onClick={() => {
                      triggerHaptic(10);
                      setMethod(pm.id);
                    }}
                    className={`p-2.5 rounded-lg border text-left transition-all ${
                      isSelected
                        ? 'border-[#14532D] dark:border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/30 shadow-2xs'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-xs font-bold ${
                          isSelected ? 'text-[#14532D] dark:text-emerald-400' : 'text-[#1E293B] dark:text-slate-200'
                        }`}
                      >
                        {pm.label}
                      </span>
                      {isSelected && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
                      )}
                    </div>
                    <span className="text-[10px] text-[#64748B] dark:text-slate-400 block mt-0.5">
                      {pm.sub}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Payment Date & Reference */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
                Payment Date <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                required
                className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600 focus:border-[#14532D] dark:focus:border-emerald-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
                Reference / UTR / Cheque #
              </label>
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="e.g. UPI Ref / Cheque 1024"
                className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600 focus:border-[#14532D] dark:focus:border-emerald-600"
              />
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
              Payment Remarks (Optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Paid via GPay at counter"
              className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600 focus:border-[#14532D] dark:focus:border-emerald-600"
            />
          </div>

          {/* Actions */}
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
              disabled={submitting || remainingBalance <= 0}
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
                  <span>
                    Record {formatCurrency(Number(amount) || 0)}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
