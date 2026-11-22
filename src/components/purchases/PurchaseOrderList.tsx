'use client';

import React, { useState, useMemo } from 'react';
import {
  Search,
  Plus,
  FileText,
  Calendar,
  ChevronRight,
  Filter,
  Package,
  PackageCheck,
  Clock,
  CheckCircle2,
  AlertCircle,
  XCircle,
  MessageSquare,
} from 'lucide-react';
import { PurchaseOrder, PurchaseOrderStatus, Supplier } from '@/lib/types';
import { useAuth } from '@/context/AuthContext';
import { triggerHaptic } from '@/lib/utils';

interface PurchaseOrderListProps {
  orders: PurchaseOrder[];
  suppliers: Supplier[];
  loading: boolean;
  onAdd: () => void;
  onSelect: (order: PurchaseOrder) => void;
  onEdit: (order: PurchaseOrder) => void;
  onSendWhatsApp: (order: PurchaseOrder) => void;
  onReceiveGoods?: (order: PurchaseOrder) => void;
}

const STATUS_CONFIG: Record<
  PurchaseOrderStatus,
  { label: string; bg: string; text: string; border: string; icon: any }
> = {
  draft: {
    label: 'Draft',
    bg: 'bg-slate-50',
    text: 'text-slate-700',
    border: 'border-slate-200',
    icon: Clock,
  },
  submitted: {
    label: 'Submitted',
    bg: 'bg-blue-50',
    text: 'text-blue-700',
    border: 'border-blue-200',
    icon: Clock,
  },
  partially_received: {
    label: 'Partial',
    bg: 'bg-amber-50',
    text: 'text-amber-700',
    border: 'border-amber-200',
    icon: AlertCircle,
  },
  completed: {
    label: 'Completed',
    bg: 'bg-emerald-50',
    text: 'text-emerald-700',
    border: 'border-emerald-200',
    icon: CheckCircle2,
  },
  cancelled: {
    label: 'Cancelled',
    bg: 'bg-red-50',
    text: 'text-red-700',
    border: 'border-red-200',
    icon: XCircle,
  },
};

export function PurchaseOrderList({
  orders,
  suppliers,
  loading,
  onAdd,
  onSelect,
  onEdit,
  onSendWhatsApp,
  onReceiveGoods,
}: PurchaseOrderListProps) {
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [supplierFilter, setSupplierFilter] = useState<string>('all');

  const canManage =
    !user || user.role === 'owner' || user.role === 'manager';

  const supplierMap = useMemo(() => {
    const map = new Map<string, Supplier>();
    for (const s of suppliers) {
      map.set(s.id, s);
    }
    return map;
  }, [suppliers]);

  const filteredOrders = useMemo(() => {
    let result = orders;

    if (statusFilter !== 'all') {
      result = result.filter((o) => o.status === statusFilter);
    }

    if (supplierFilter !== 'all') {
      result = result.filter((o) => o.supplier_id === supplierFilter);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter((o) => {
        const sup = o.supplier || supplierMap.get(o.supplier_id);
        const matchPo = o.po_number?.toLowerCase().includes(q);
        const matchSupplier = sup?.name.toLowerCase().includes(q);
        const matchItem = o.items?.some((it) =>
          it.product_name.toLowerCase().includes(q)
        );
        return matchPo || matchSupplier || matchItem;
      });
    }

    return result;
  }, [orders, statusFilter, supplierFilter, searchQuery, supplierMap]);

  if (loading) {
    return (
      <div className="space-y-3">
        {[...Array(4)].map((_, i) => (
          <div
            key={i}
            className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 animate-pulse"
          >
            <div className="flex items-center justify-between">
              <div className="space-y-2 w-1/3">
                <div className="h-4 bg-slate-100 dark:bg-slate-700 rounded w-24" />
                <div className="h-3 bg-slate-100 dark:bg-slate-700 rounded w-40" />
              </div>
              <div className="h-6 bg-slate-100 dark:bg-slate-700 rounded w-20" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        {/* Search Input */}
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by PO#, supplier, or product name..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors"
          />
        </div>

        {/* Status Dropdown */}
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-[#1E293B] dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors"
          >
            <option value="all">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="submitted">Submitted</option>
            <option value="partially_received">Partially Received</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>

          {/* Supplier Dropdown */}
          {suppliers.length > 0 && (
            <select
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-[#1E293B] dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors max-w-[160px] truncate"
            >
              <option value="all">All Suppliers</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}

          {/* Add PO Button */}
          {canManage && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                onAdd();
              }}
              className="h-9 px-3.5 rounded-lg bg-[#14532D] hover:bg-[#166534] text-white font-semibold text-xs flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5px]" />
              <span>Create PO</span>
            </button>
          )}
        </div>
      </div>

      {/* Orders Count Banner */}
      <div className="flex items-center justify-between text-xs text-[#64748B] dark:text-slate-400">
        <span>
          Showing {filteredOrders.length} order{filteredOrders.length !== 1 ? 's' : ''}
          {statusFilter !== 'all' ? ` (${statusFilter})` : ''}
        </span>
      </div>

      {/* Orders List */}
      {filteredOrders.length === 0 ? (
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-8 text-center shadow-2xs">
          <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-700 flex items-center justify-center mx-auto mb-3">
            <FileText className="w-6 h-6 text-slate-400" />
          </div>
          <h3 className="text-sm font-semibold text-[#1E293B] dark:text-white mb-1">
            {searchQuery || statusFilter !== 'all' || supplierFilter !== 'all'
              ? 'No purchase orders match your filters'
              : 'No purchase orders yet'}
          </h3>
          <p className="text-xs text-[#64748B] dark:text-slate-400 mb-4 max-w-sm mx-auto">
            {searchQuery || statusFilter !== 'all' || supplierFilter !== 'all'
              ? 'Try adjusting your search criteria or resetting filters.'
              : 'Create purchase orders to restock inventory from your suppliers and track incoming shipments.'}
          </p>
          {canManage && !searchQuery && statusFilter === 'all' && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                onAdd();
              }}
              className="h-9 px-4 rounded-lg bg-[#14532D] hover:bg-[#166534] text-white font-semibold text-xs shadow-2xs active:scale-[0.98] transition-colors inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5px]" />
              <span>Create Your First Order</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredOrders.map((order) => {
            const supplier = order.supplier || supplierMap.get(order.supplier_id);
            const statusCfg = STATUS_CONFIG[order.status] || STATUS_CONFIG.draft;
            const StatusIcon = statusCfg.icon;
            const itemCount = order.items?.length || 0;

            return (
              <div
                key={order.id}
                className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 p-4 transition-colors shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 group"
              >
                {/* Main Info */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    onSelect(order);
                  }}
                  className="flex-1 min-w-0 text-left flex items-start sm:items-center gap-3 w-full sm:w-auto"
                >
                  <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-[#14532D] dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800 flex items-center justify-center shrink-0 mt-0.5 sm:mt-0 font-bold">
                    <FileText className="w-4 h-4" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-[#1E293B] dark:text-white">
                        {order.po_number}
                      </span>
                      <span
                        className={`text-[10px] font-medium px-2 py-0.5 rounded-full border flex items-center gap-1 ${statusCfg.bg} ${statusCfg.text} ${statusCfg.border}`}
                      >
                        <StatusIcon className="w-3 h-3" />
                        <span>{statusCfg.label}</span>
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5 mt-1 text-xs text-[#64748B] dark:text-slate-400 flex-wrap">
                      <span className="font-medium text-[#1E293B] dark:text-slate-200 truncate max-w-[200px]">
                        {supplier?.name || 'Direct Wholesale'}
                      </span>
                      <span>·</span>
                      <span>
                        {itemCount} item{itemCount !== 1 ? 's' : ''}
                      </span>
                      <span>·</span>
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-400" />
                        {new Date(order.created_at).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </span>
                    </div>
                  </div>
                </button>

                {/* Amount & Actions */}
                <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-700">
                  <div className="text-left sm:text-right">
                    <div className="text-xs text-[#64748B] dark:text-slate-400">Total Amount</div>
                    <div className="text-sm font-bold text-[#1E293B] dark:text-white">
                      ₹{Number(order.total_amount).toLocaleString('en-IN', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {order.status === 'submitted' && supplier?.phone && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic(10);
                          onSendWhatsApp(order);
                        }}
                        className="h-8 px-2.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900 text-xs font-semibold text-[#14532D] dark:text-emerald-300 flex items-center gap-1 shadow-2xs transition-colors"
                        title="Send via WhatsApp"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">WhatsApp</span>
                      </button>
                    )}

                    {(order.status === 'submitted' || order.status === 'partially_received') && onReceiveGoods && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic(10);
                          onReceiveGoods(order);
                        }}
                        className="h-8 px-2.5 rounded-lg bg-[#14532D] hover:bg-[#166534] text-xs font-semibold text-white flex items-center gap-1 shadow-2xs transition-colors"
                        title="Record Goods Delivery"
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Receive</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(15);
                        onSelect(order);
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
