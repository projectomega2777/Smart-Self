'use client';

import React, { useState, useEffect } from 'react';
import {
  X,
  Receipt,
  FileText,
  Calendar,
  AlertCircle,
  Loader2,
  Building,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import {
  PurchaseInvoice,
  PurchaseInvoiceInput,
  PurchaseOrder,
  Supplier,
} from '@/lib/types';
import { triggerHaptic } from '@/lib/utils';
import { formatCurrency } from '@/lib/currency';

interface InvoiceFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (invoice: PurchaseInvoiceInput) => Promise<void>;
  suppliers: Supplier[];
  purchaseOrders?: PurchaseOrder[];
  initialInvoice?: PurchaseInvoice | null;
  initialPo?: PurchaseOrder | null;
  storeId: string;
}

export function InvoiceFormModal({
  isOpen,
  onClose,
  onSave,
  suppliers,
  purchaseOrders = [],
  initialInvoice,
  initialPo,
  storeId,
}: InvoiceFormModalProps) {
  const [supplierId, setSupplierId] = useState('');
  const [poId, setPoId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [subtotal, setSubtotal] = useState<number>(0);
  const [taxAmount, setTaxAmount] = useState<number>(0);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const todayStr = new Date().toISOString().split('T')[0];

  useEffect(() => {
    if (!isOpen) return;

    if (initialInvoice) {
      setSupplierId(initialInvoice.supplier_id);
      setPoId(initialInvoice.po_id || '');
      setInvoiceNumber(initialInvoice.invoice_number);
      setInvoiceDate(initialInvoice.invoice_date);
      setDueDate(initialInvoice.due_date || '');
      setSubtotal(Number(initialInvoice.subtotal) || 0);
      setTaxAmount(Number(initialInvoice.tax_amount) || 0);
      setNotes(initialInvoice.notes || '');
    } else if (initialPo) {
      setSupplierId(initialPo.supplier_id);
      setPoId(initialPo.id);
      setInvoiceNumber(`INV-${initialPo.po_number.replace('PO-', '')}`);
      setInvoiceDate(todayStr);
      setDueDate('');
      setSubtotal(Number(initialPo.subtotal) || Number(initialPo.total_amount) || 0);
      setTaxAmount(Number(initialPo.tax_amount) || 0);
      setNotes(`Generated from Purchase Order ${initialPo.po_number}`);
    } else {
      setSupplierId(suppliers.length > 0 ? suppliers[0].id : '');
      setPoId('');
      setInvoiceNumber('');
      setInvoiceDate(todayStr);
      setDueDate('');
      setSubtotal(0);
      setTaxAmount(0);
      setNotes('');
    }
    setError('');
    setSubmitting(false);
  }, [isOpen, initialInvoice, initialPo, suppliers, todayStr]);

  // When PO is chosen, auto fill subtotal and tax
  const handlePoChange = (selectedPoId: string) => {
    setPoId(selectedPoId);
    if (!selectedPoId) return;

    const po = purchaseOrders.find((p) => p.id === selectedPoId);
    if (po) {
      setSubtotal(Number(po.subtotal) || Number(po.total_amount) || 0);
      setTaxAmount(Number(po.tax_amount) || 0);
      if (!invoiceNumber) {
        setInvoiceNumber(`INV-${po.po_number.replace('PO-', '')}`);
      }
      if (!notes) {
        setNotes(`Invoice for ${po.po_number}`);
      }
    }
  };

  // Helper for Net term buttons
  const setNetDays = (days: number) => {
    triggerHaptic(10);
    const d = new Date(invoiceDate || todayStr);
    d.setDate(d.getDate() + days);
    setDueDate(d.toISOString().split('T')[0]);
  };

  if (!isOpen) return null;

  const totalAmount = Number(subtotal) + Number(taxAmount);

  // Available POs for selected supplier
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

    if (!invoiceNumber.trim()) {
      setError('Invoice number is required');
      return;
    }

    if (!invoiceDate) {
      setError('Invoice date is required');
      return;
    }

    if (totalAmount <= 0) {
      setError('Invoice total amount must be greater than ₹0');
      return;
    }

    setSubmitting(true);
    triggerHaptic(20);

    try {
      await onSave({
        id: initialInvoice?.id,
        store_id: storeId,
        supplier_id: supplierId,
        po_id: poId || undefined,
        invoice_number: invoiceNumber.trim(),
        invoice_date: invoiceDate,
        due_date: dueDate || undefined,
        subtotal,
        tax_amount: taxAmount,
        total_amount: totalAmount,
        notes: notes.trim() || undefined,
      });

      onClose();
    } catch (err: any) {
      console.error('Failed to save invoice:', err);
      setError(err.message || 'Failed to save invoice');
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
      <div className="relative bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 w-full max-w-lg max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between rounded-t-xl z-10">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-[#14532D] dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800 flex items-center justify-center font-bold">
              <Receipt className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#1E293B] dark:text-white">
                {initialInvoice ? 'Edit Purchase Invoice' : 'Record Supplier Bill / Invoice'}
              </h2>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                Enter supplier tax invoice details and payment terms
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
            <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Supplier Picker */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
              Supplier / Distributor <span className="text-red-500">*</span>
            </label>
            <select
              value={supplierId}
              onChange={(e) => {
                setSupplierId(e.target.value);
                setPoId('');
              }}
              required
              className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] focus:border-[#14532D]"
            >
              <option value="">Select a supplier...</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.phone ? `(${s.phone})` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Link to Purchase Order (Optional) */}
          {supplierPos.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
                Link to Purchase Order (Optional)
              </label>
              <select
                value={poId}
                onChange={(e) => handlePoChange(e.target.value)}
                className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] focus:border-[#14532D]"
              >
                <option value="">None / Direct Invoice</option>
                {supplierPos.map((po) => (
                  <option key={po.id} value={po.id}>
                    {po.po_number} — {formatCurrency(Number(po.total_amount))} ({po.status})
                  </option>
                ))}
              </select>
              <span className="text-[10px] text-[#64748B] dark:text-slate-400 block mt-0.5">
                Selecting a PO pre-populates the billing amount.
              </span>
            </div>
          )}

          {/* Invoice Number & Invoice Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
                Supplier Invoice / Bill # <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="e.g. GST-8849 / INV-001"
                required
                className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-mono font-bold text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] focus:border-[#14532D]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
                Invoice Date <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                required
                className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] focus:border-[#14532D]"
              />
            </div>
          </div>

          {/* Due Date & Quick Term Buttons */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200">
                Payment Due Date
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setNetDays(0)}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#64748B] dark:text-slate-300 font-medium"
                >
                  Immediate
                </button>
                <button
                  type="button"
                  onClick={() => setNetDays(15)}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#64748B] dark:text-slate-300 font-medium"
                >
                  Net 15
                </button>
                <button
                  type="button"
                  onClick={() => setNetDays(30)}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#64748B] dark:text-slate-300 font-medium"
                >
                  Net 30
                </button>
              </div>
            </div>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] focus:border-[#14532D]"
            />
          </div>

          {/* Financial Breakdown (Subtotal, Tax, Grand Total) */}
          <div className="bg-[#F8FAF9] dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-3">
            <h4 className="text-xs font-bold text-[#1E293B] dark:text-white uppercase tracking-wider">
              Financial Amounts
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#64748B] dark:text-slate-400 mb-1">
                  Subtotal (Taxable Value) (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={subtotal || ''}
                  onChange={(e) => setSubtotal(parseFloat(e.target.value) || 0)}
                  placeholder="0.00"
                  className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#64748B] dark:text-slate-400 mb-1">
                  GST / Tax Amount (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={taxAmount || ''}
                  onChange={(e) => setTaxAmount(parseFloat(e.target.value) || 0)}
                  placeholder="0.00"
                  className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D]"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <span className="text-xs font-bold text-[#1E293B] dark:text-white">
                Grand Total Invoice Amount
              </span>
              <span className="text-base font-bold text-[#14532D] dark:text-emerald-400">
                {formatCurrency(totalAmount)}
              </span>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] dark:text-slate-200 mb-1">
              Notes / Terms
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. 5% cash discount if paid within 7 days"
              className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] focus:border-[#14532D]"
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
              disabled={submitting}
              className="h-9 px-4 rounded-lg bg-[#14532D] hover:bg-[#166534] text-xs font-semibold text-white flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Save Invoice</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
