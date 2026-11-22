'use client';

import React, { useMemo } from 'react';
import {
  FileText,
  Users,
  Receipt,
  RotateCcw,
  Truck,
  Plus,
  ArrowRight,
  TrendingUp,
  AlertCircle,
  Clock,
  CheckCircle2,
  Calendar,
  CreditCard,
  PackageCheck,
  Package,
  DollarSign,
  ChevronRight,
  ShieldCheck,
} from 'lucide-react';
import {
  GoodsReceivedNote,
  PurchaseInvoice,
  PurchaseOrder,
  PurchaseReturn,
  Supplier,
} from '@/lib/types';
import { triggerHaptic } from '@/lib/utils';

interface PurchasesOverviewProps {
  orders: PurchaseOrder[];
  suppliers: Supplier[];
  invoices: PurchaseInvoice[];
  returns: PurchaseReturn[];
  grns: GoodsReceivedNote[];
  totalPurchasesVolume: number;
  totalOutstanding: number;
  totalReturnsValue: number;
  onTabChange: (tab: 'orders' | 'suppliers' | 'invoices' | 'returns') => void;
  onAddPo: () => void;
  onAddSupplier: () => void;
  onAddInvoice: () => void;
  onAddReturn: () => void;
  onSelectOrder: (order: PurchaseOrder) => void;
  onSelectInvoice: (invoice: PurchaseInvoice) => void;
  onSelectReturn: (returnRecord: PurchaseReturn) => void;
  onSelectSupplier: (supplier: Supplier) => void;
}

type ActivityItem = {
  id: string;
  type: 'order' | 'grn' | 'invoice' | 'payment' | 'return';
  timestamp: string;
  title: string;
  description: string;
  amount?: number;
  statusBadge?: { label: string; bg: string; text: string };
  onClick?: () => void;
};

export function PurchasesOverview({
  orders,
  suppliers,
  invoices,
  returns,
  grns,
  totalPurchasesVolume,
  totalOutstanding,
  totalReturnsValue,
  onTabChange,
  onAddPo,
  onAddSupplier,
  onAddInvoice,
  onAddReturn,
  onSelectOrder,
  onSelectInvoice,
  onSelectReturn,
  onSelectSupplier,
}: PurchasesOverviewProps) {
  // 1. Calculate Monthly Purchases
  const purchasesThisMonth = useMemo(() => {
    const now = new Date();
    const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return orders
      .filter(
        (o) =>
          o.created_at.startsWith(currentMonthStr) && o.status !== 'cancelled'
      )
      .reduce((sum, o) => sum + Number(o.total_amount), 0);
  }, [orders]);

  // 2. Pending Orders Count
  const pendingOrdersCount = useMemo(() => {
    return orders.filter(
      (o) => o.status === 'submitted' || o.status === 'partially_received'
    ).length;
  }, [orders]);

  // 3. Top Suppliers with metrics
  const supplierLedger = useMemo(() => {
    return suppliers.map((supplier) => {
      const supplierOrders = orders.filter((o) => o.supplier_id === supplier.id);
      const supplierInvoices = invoices.filter((i) => i.supplier_id === supplier.id);
      const supplierDues = supplierInvoices
        .filter((i) => i.status !== 'paid')
        .reduce(
          (sum, i) =>
            sum + Math.max(0, Number(i.total_amount) - Number(i.amount_paid || 0)),
          0
        );
      const totalOrderVolume = supplierOrders.reduce(
        (sum, o) => sum + Number(o.total_amount),
        0
      );

      return {
        supplier,
        orderCount: supplierOrders.length,
        totalOrderVolume,
        dues: supplierDues,
      };
    });
  }, [suppliers, orders, invoices]);

  const topSuppliers = useMemo(() => {
    return [...supplierLedger]
      .sort((a, b) => b.dues - a.dues || b.totalOrderVolume - a.totalOrderVolume)
      .slice(0, 4);
  }, [supplierLedger]);

  // 4. Unified Chronological Activity Feed
  const recentActivities: ActivityItem[] = useMemo(() => {
    const list: ActivityItem[] = [];

    // Orders
    for (const o of orders) {
      list.push({
        id: `po-${o.id}`,
        type: 'order',
        timestamp: o.created_at,
        title: `Purchase Order ${o.po_number}`,
        description: `Order ${o.status.replace('_', ' ')} · ${o.items?.length || 0} items`,
        amount: Number(o.total_amount),
        statusBadge:
          o.status === 'completed'
            ? { label: 'Completed', bg: 'bg-emerald-50', text: 'text-emerald-700' }
            : o.status === 'partially_received'
            ? { label: 'Partial', bg: 'bg-amber-50', text: 'text-amber-700' }
            : o.status === 'submitted'
            ? { label: 'Submitted', bg: 'bg-blue-50', text: 'text-blue-700' }
            : undefined,
        onClick: () => onSelectOrder(o),
      });
    }

    // Goods Receipts
    for (const g of grns) {
      list.push({
        id: `grn-${g.id}`,
        type: 'grn',
        timestamp: g.received_at || g.created_at,
        title: `Delivery Received (${g.grn_number})`,
        description: g.notes || 'Items added to inventory stock',
        onClick: () => {
          const matchedPo = orders.find((o) => o.id === g.po_id);
          if (matchedPo) onSelectOrder(matchedPo);
        },
      });
    }

    // Invoices
    for (const inv of invoices) {
      list.push({
        id: `inv-${inv.id}`,
        type: 'invoice',
        timestamp: inv.created_at || inv.invoice_date,
        title: `Supplier Bill ${inv.invoice_number}`,
        description: `${inv.status === 'paid' ? 'Paid in full' : 'Pending payment'}`,
        amount: Number(inv.total_amount),
        statusBadge:
          inv.status === 'paid'
            ? { label: 'Paid', bg: 'bg-emerald-50', text: 'text-emerald-700' }
            : inv.status === 'partially_paid'
            ? { label: 'Partial', bg: 'bg-amber-50', text: 'text-amber-700' }
            : { label: 'Unpaid', bg: 'bg-red-50', text: 'text-red-700' },
        onClick: () => onSelectInvoice(inv),
      });

      // Individual payments inside invoice
      for (const p of inv.payments || []) {
        list.push({
          id: `pay-${p.id}`,
          type: 'payment',
          timestamp: p.created_at || p.payment_date,
          title: `Payment ₹${Number(p.amount).toFixed(2)}`,
          description: `Paid via ${p.payment_method.toUpperCase()} for ${inv.invoice_number}`,
          amount: Number(p.amount),
          onClick: () => onSelectInvoice(inv),
        });
      }
    }

    // Returns
    for (const r of returns) {
      list.push({
        id: `ret-${r.id}`,
        type: 'return',
        timestamp: r.created_at,
        title: `Return Memo ${r.return_number}`,
        description: `${r.items?.length || 0} returned items (${r.status})`,
        amount: Number(r.total_amount),
        statusBadge:
          r.status === 'credited'
            ? { label: 'Credited', bg: 'bg-emerald-50', text: 'text-emerald-700' }
            : { label: 'Pending', bg: 'bg-amber-50', text: 'text-amber-700' },
        onClick: () => onSelectReturn(r),
      });
    }

    // Sort descending by timestamp, take top 8
    return list
      .sort(
        (a, b) =>
          new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      )
      .slice(0, 8);
  }, [orders, grns, invoices, returns, onSelectOrder, onSelectInvoice, onSelectReturn]);

  return (
    <div className="space-y-5">
      {/* ─── 1. Primary KPI Summary Cards ─── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {/* Total Purchases Volume */}
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs">
          <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 block">
            Total Purchases
          </span>
          <span className="text-xl font-bold text-[#1E293B] dark:text-white mt-1 block">
            ₹{totalPurchasesVolume.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </span>
          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
            Across {orders.length} total orders
          </span>
        </div>

        {/* Purchases This Month */}
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
              This Month
            </span>
            <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <span className="text-xl font-bold text-[#14532D] dark:text-emerald-400 mt-1 block">
            ₹{purchasesThisMonth.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </span>
          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
            Current calendar month
          </span>
        </div>

        {/* Pending Orders */}
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
              Pending Orders
            </span>
            <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          </div>
          <span className="text-xl font-bold text-[#1E293B] dark:text-white mt-1 block">
            {pendingOrdersCount}
          </span>
          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
            Submitted / partial deliveries
          </span>
        </div>

        {/* Outstanding Invoices */}
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
              Outstanding Dues
            </span>
            <Receipt
              className={`w-3.5 h-3.5 ${
                totalOutstanding > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400 dark:text-slate-500'
              }`}
            />
          </div>
          <span
            className={`text-xl font-bold mt-1 block ${
              totalOutstanding > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-[#1E293B] dark:text-white'
            }`}
          >
            ₹{totalOutstanding.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </span>
          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
            Unpaid vendor balances
          </span>
        </div>

        {/* Returns & Debit Notes */}
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
              Returns & Claims
            </span>
            <RotateCcw className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
          </div>
          <span className="text-xl font-bold text-[#1E293B] dark:text-white mt-1 block">
            ₹{totalReturnsValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </span>
          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
            {returns.length} return claims filed
          </span>
        </div>
      </div>

      {/* ─── 2. Top Suppliers & Quick Action Grid ─── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Top Suppliers Ledger Widget */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[#1E293B] dark:text-white">
                Key Supplier Accounts
              </h3>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                Primary distributors, order volume, and pending payments
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                triggerHaptic(10);
                onTabChange('suppliers');
              }}
              className="text-xs font-semibold text-[#14532D] dark:text-emerald-400 hover:underline flex items-center gap-1"
            >
              <span>All ({suppliers.length})</span>
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>

          {topSuppliers.length === 0 ? (
            <div className="p-6 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-lg">
              <Users className="w-6 h-6 text-slate-400 dark:text-slate-500 mx-auto mb-1" />
              <p className="text-xs text-[#64748B] dark:text-slate-400">No suppliers added yet.</p>
              <button
                type="button"
                onClick={onAddSupplier}
                className="mt-2 text-xs font-semibold text-[#14532D] dark:text-emerald-400 hover:underline"
              >
                + Register First Supplier
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-700">
              {topSuppliers.map((entry) => (
                <div
                  key={entry.supplier.id}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(10);
                      onSelectSupplier(entry.supplier);
                    }}
                    className="flex items-center gap-2.5 text-left min-w-0"
                  >
                    <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-[#14532D] dark:text-emerald-300 font-bold text-xs flex items-center justify-center shrink-0 border border-emerald-100 dark:border-emerald-800">
                      {entry.supplier.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="font-semibold text-[#1E293B] dark:text-white truncate">
                        {entry.supplier.name}
                      </div>
                      <div className="text-[10px] text-[#64748B] dark:text-slate-400 flex items-center gap-1 mt-0.5">
                        <span>{entry.orderCount} orders</span>
                        <span>·</span>
                        <span>
                          ₹{entry.totalOrderVolume.toLocaleString('en-IN', {
                            maximumFractionDigits: 0,
                          })} vol
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="text-right shrink-0">
                    <span className="text-[10px] text-[#64748B] dark:text-slate-400 block">
                      Outstanding Dues
                    </span>
                    <span
                      className={`text-xs font-bold ${
                        entry.dues > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      ₹{entry.dues.toLocaleString('en-IN', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Quick Kirana Workflows Card */}
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs space-y-2.5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#1E293B] dark:text-white mb-1">
              Counter Actions
            </h3>
            <p className="text-[11px] text-[#64748B] dark:text-slate-400 mb-3">
              Fast operations for deliveries and bills
            </p>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(10);
                  onAddPo();
                }}
                className="w-full h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center justify-between shadow-2xs transition-colors"
              >
                <div className="flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
                  <span>New Purchase Order</span>
                </div>
                <Plus className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic(10);
                  onAddInvoice();
                }}
                className="w-full h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center justify-between shadow-2xs transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Receipt className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
                  <span>Record Supplier Bill</span>
                </div>
                <Plus className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic(10);
                  onAddReturn();
                }}
                className="w-full h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center justify-between shadow-2xs transition-colors"
              >
                <div className="flex items-center gap-2">
                  <RotateCcw className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                  <span>Log Purchase Return</span>
                </div>
                <Plus className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic(10);
                  onAddSupplier();
                }}
                className="w-full h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center justify-between shadow-2xs transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Users className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
                  <span>Add Distributor / Vendor</span>
                </div>
                <Plus className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-700 flex items-center gap-2 text-[10px] text-slate-400 dark:text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Authenticated multi-tenant store isolation enabled</span>
          </div>
        </div>
      </div>

      {/* ─── 3. Unified Chronological Activity Feed ─── */}
      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#1E293B] dark:text-white">
              Recent Purchase Activity
            </h3>
            <p className="text-[11px] text-[#64748B] dark:text-slate-400">
              Orders, delivery receipts, billing invoices, payments and returns
            </p>
          </div>
        </div>

        {recentActivities.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#64748B] dark:text-slate-400">
            No purchase transactions recorded yet.
          </div>
        ) : (
          <div className="space-y-2">
            {recentActivities.map((act) => {
              const Icon =
                act.type === 'order'
                  ? FileText
                  : act.type === 'grn'
                  ? PackageCheck
                  : act.type === 'invoice'
                  ? Receipt
                  : act.type === 'payment'
                  ? CreditCard
                  : RotateCcw;

              const iconBg =
                act.type === 'order'
                  ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-100 dark:border-blue-900/50'
                  : act.type === 'grn'
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-[#14532D] dark:text-emerald-300 border-emerald-100 dark:border-emerald-900/50'
                  : act.type === 'invoice'
                  ? 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border-purple-100 dark:border-purple-900/50'
                  : act.type === 'payment'
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-100 dark:border-emerald-900/50'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-100 dark:border-amber-900/50';

              return (
                <div
                  key={act.id}
                  onClick={() => {
                    if (act.onClick) {
                      triggerHaptic(10);
                      act.onClick();
                    }
                  }}
                  className={`p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 text-xs transition-colors ${
                    act.onClick ? 'hover:bg-slate-50 dark:hover:bg-slate-700/60 cursor-pointer' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 border ${iconBg}`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#1E293B] dark:text-white truncate">
                          {act.title}
                        </span>
                        {act.statusBadge && (
                          <span
                            className={`text-[9px] font-semibold px-1.5 py-0.2 rounded-full border ${act.statusBadge.bg} ${act.statusBadge.text}`}
                          >
                            {act.statusBadge.label}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-[#64748B] dark:text-slate-400 block mt-0.5 truncate">
                        {act.description} ·{' '}
                        {new Date(act.timestamp).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  </div>

                  {act.amount !== undefined && (
                    <div className="font-mono font-bold text-xs text-[#1E293B] dark:text-white shrink-0">
                      ₹{act.amount.toLocaleString('en-IN', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
