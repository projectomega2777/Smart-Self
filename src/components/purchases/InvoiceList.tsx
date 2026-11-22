'use client';

import React, { useState, useMemo } from 'react';
import {
  Search,
  Plus,
  Receipt,
  Calendar,
  ChevronRight,
  Filter,
  CreditCard,
  Clock,
  CheckCircle2,
  AlertCircle,
  Building,
  DollarSign,
} from 'lucide-react';
import {
  InvoicePaymentStatus,
  PurchaseInvoice,
  Supplier,
} from '@/lib/types';
import { useAuth } from '@/context/AuthContext';
import { triggerHaptic } from '@/lib/utils';

interface InvoiceListProps {
  invoices: PurchaseInvoice[];
  suppliers: Supplier[];
  loading: boolean;
  onAdd: () => void;
  onSelect: (invoice: PurchaseInvoice) => void;
  onEdit: (invoice: PurchaseInvoice) => void;
  onRecordPayment: (invoice: PurchaseInvoice) => void;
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
    label: 'Partial',
    bg: 'bg-amber-50',
    text: 'text-amber-700',
    border: 'border-amber-200',
    icon: Clock,
  },
  paid: {
    label: 'Paid',
    bg: 'bg-emerald-50',
    text: 'text-emerald-700',
    border: 'border-emerald-200',
    icon: CheckCircle2,
  },
};

export function InvoiceList({
  invoices,
  suppliers,
  loading,
  onAdd,
  onSelect,
  onEdit,
  onRecordPayment,
}: InvoiceListProps) {
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [supplierFilter, setSupplierFilter] = useState<string>('all');

  const canManage = !user || user.role === 'owner' || user.role === 'manager';

  const supplierMap = useMemo(() => {
    const map = new Map<string, Supplier>();
    for (const s of suppliers) {
      map.set(s.id, s);
    }
    return map;
  }, [suppliers]);

  const filteredInvoices = useMemo(() => {
    let result = invoices;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter((inv) => {
        const supplierName =
          inv.supplier?.name || supplierMap.get(inv.supplier_id)?.name || '';
        return (
          inv.invoice_number.toLowerCase().includes(q) ||
          supplierName.toLowerCase().includes(q) ||
          (inv.notes && inv.notes.toLowerCase().includes(q))
        );
      });
    }

    if (statusFilter !== 'all') {
      result = result.filter((inv) => inv.status === statusFilter);
    }

    if (supplierFilter !== 'all') {
      result = result.filter((inv) => inv.supplier_id === supplierFilter);
    }

    return result;
  }, [invoices, searchQuery, statusFilter, supplierFilter, supplierMap]);

  // Overall Financial Totals
  const { totalInvoiced, totalPaid, totalOutstanding, unpaidCount } = useMemo(() => {
    let invoiced = 0;
    let paid = 0;
    let outstanding = 0;
    let unpd = 0;

    for (const inv of invoices) {
      const tot = Number(inv.total_amount) || 0;
      const pd = Number(inv.amount_paid) || 0;
      invoiced += tot;
      paid += pd;
      if (inv.status !== 'paid') {
        outstanding += Math.max(0, tot - pd);
        unpd++;
      }
    }

    return {
      totalInvoiced: invoiced,
      totalPaid: paid,
      totalOutstanding: outstanding,
      unpaidCount: unpd,
    };
  }, [invoices]);

  return (
    <div className="space-y-4">
      {/* Financial Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs">
          <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 block">
            Total Invoiced
          </span>
          <span className="text-xl font-bold text-[#1E293B] dark:text-white mt-1 block">
            ₹{totalInvoiced.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </span>
          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
            Across {invoices.length} recorded bills
          </span>
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs">
          <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 block">
            Amount Paid
          </span>
          <span className="text-xl font-bold text-emerald-700 dark:text-emerald-400 mt-1 block">
            ₹{totalPaid.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </span>
          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
            Total settled payments
          </span>
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs">
          <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 block">
            Outstanding Supplier Dues
          </span>
          <span
            className={`text-xl font-bold mt-1 block ${
              totalOutstanding > 0 ? 'text-amber-700' : 'text-[#1E293B] dark:text-white'
            }`}
          >
            ₹{totalOutstanding.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </span>
          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
            {unpaidCount} bills with pending balance
          </span>
        </div>
      </div>

      {/* Control Bar: Search & Filters */}
      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-3 shadow-2xs space-y-3 sm:space-y-0 sm:flex sm:items-center sm:justify-between sm:gap-3">
        {/* Search Input */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by invoice #, supplier name..."
            className="w-full h-9 pl-9 pr-3 bg-[#F8FAF9] dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-white placeholder-slate-400 dark:placeholder:text-slate-500 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] focus:border-[#14532D] dark:focus:border-emerald-500 transition-colors"
          />
        </div>

        {/* Filter Dropdowns & Add Button */}
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-white focus:outline-hidden focus:ring-1 focus:ring-[#14532D]"
          >
            <option value="all">All Statuses</option>
            <option value="unpaid">Unpaid</option>
            <option value="partially_paid">Partially Paid</option>
            <option value="paid">Paid</option>
          </select>

          {/* Supplier Filter */}
          <select
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            className="h-9 px-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-white focus:outline-hidden focus:ring-1 focus:ring-[#14532D] max-w-[150px] truncate"
          >
            <option value="all">All Suppliers</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          {canManage && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                onAdd();
              }}
              className="h-9 px-3 rounded-lg bg-[#14532D] hover:bg-[#166534] text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record Bill</span>
            </button>
          )}
        </div>
      </div>

      {/* Invoice List Content */}
      {loading ? (
        <div className="p-8 text-center bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs">
          <div className="w-6 h-6 border-2 border-[#14532D] border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          <p className="text-xs text-[#64748B] dark:text-slate-400">Loading invoices...</p>
        </div>
      ) : filteredInvoices.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs">
          <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-400 flex items-center justify-center mx-auto mb-3">
            <Receipt className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-semibold text-[#1E293B] dark:text-white mb-1">
            {searchQuery || statusFilter !== 'all' || supplierFilter !== 'all'
              ? 'No matching invoices found'
              : 'No purchase invoices recorded yet'}
          </h3>
          <p className="text-xs text-[#64748B] dark:text-slate-400 max-w-sm mx-auto mb-4">
            Record distributor bills, keep track of payments and maintain accurate supplier ledgers.
          </p>
          {canManage && (
            <button
              type="button"
              onClick={onAdd}
              className="h-8 px-3.5 rounded-lg bg-[#14532D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record First Bill</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredInvoices.map((inv) => {
            const supplier =
              inv.supplier || supplierMap.get(inv.supplier_id);
            const statusCfg = STATUS_CONFIG[inv.status] || STATUS_CONFIG.unpaid;
            const StatusIcon = statusCfg.icon;

            const total = Number(inv.total_amount) || 0;
            const paid = Number(inv.amount_paid) || 0;
            const balance = Math.max(0, total - paid);
            const percentPaid = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;

            return (
              <div
                key={inv.id}
                className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 sm:p-4 shadow-2xs hover:border-slate-300 dark:hover:border-slate-600 transition-colors flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
              >
                {/* Main Info */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    onSelect(inv);
                  }}
                  className="flex items-start gap-3 text-left min-w-0 flex-1 w-full sm:w-auto"
                >
                  <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-[#14532D] dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800 flex items-center justify-center shrink-0 mt-0.5 sm:mt-0 font-bold">
                    <Receipt className="w-4 h-4" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-[#1E293B] dark:text-white">
                        {inv.invoice_number}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border flex items-center gap-1 ${statusCfg.bg} ${statusCfg.text} ${statusCfg.border}`}
                      >
                        <StatusIcon className="w-3 h-3" />
                        <span>{statusCfg.label}</span>
                      </span>
                    </div>

                    <div className="flex items-center gap-2 mt-1 text-xs text-[#64748B] dark:text-slate-400 flex-wrap">
                      <span className="font-semibold text-[#1E293B] dark:text-slate-200 truncate max-w-[200px]">
                        {supplier?.name || 'Wholesale Supplier'}
                      </span>
                      <span>·</span>
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-400" />
                        {new Date(inv.invoice_date).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </span>
                      {inv.due_date && inv.status !== 'paid' && (
                        <>
                          <span>·</span>
                          <span className="text-amber-700 dark:text-amber-400 font-medium">
                            Due{' '}
                            {new Date(inv.due_date).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                            })}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Progress Bar */}
                    <div className="w-full max-w-xs mt-2 flex items-center gap-2">
                      <div className="flex-1 h-1.5 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden border border-slate-200 dark:border-slate-600">
                        <div
                          className={`h-full ${
                            percentPaid >= 100
                              ? 'bg-emerald-600'
                              : percentPaid > 0
                              ? 'bg-amber-500'
                              : 'bg-transparent'
                          }`}
                          style={{ width: `${percentPaid}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-slate-400 font-mono">
                        {percentPaid}%
                      </span>
                    </div>
                  </div>
                </button>

                {/* Financial Figures & Actions */}
                <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-700">
                  <div className="text-left sm:text-right">
                    <div className="text-xs text-[#64748B] dark:text-slate-400">Total Bill</div>
                    <div className="text-sm font-bold text-[#1E293B] dark:text-white">
                      ₹{total.toLocaleString('en-IN', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                    {balance > 0 ? (
                      <div className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                        ₹{balance.toFixed(2)} due
                      </div>
                    ) : (
                      <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        Settled
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {balance > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic(10);
                          onRecordPayment(inv);
                        }}
                        className="h-8 px-2.5 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-xs font-semibold text-white flex items-center gap-1 shadow-2xs transition-colors"
                        title="Record Payment"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>Pay</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(15);
                        onSelect(inv);
                      }}
                      className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center gap-1 shadow-2xs transition-colors"
                    >
                      <span>View</span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
