'use client';

import React, { useState, useMemo } from 'react';
import {
  Search,
  Plus,
  RotateCcw,
  Calendar,
  ChevronRight,
  Filter,
  Clock,
  CheckCircle2,
  AlertCircle,
  Truck,
  Building,
} from 'lucide-react';
import {
  PurchaseReturn,
  PurchaseReturnStatus,
  Supplier,
} from '@/lib/types';
import { useAuth } from '@/context/AuthContext';
import { triggerHaptic } from '@/lib/utils';

interface PurchaseReturnListProps {
  returns: PurchaseReturn[];
  suppliers: Supplier[];
  loading: boolean;
  onAdd: () => void;
  onSelect: (returnRecord: PurchaseReturn) => void;
}

const STATUS_CONFIG: Record<
  PurchaseReturnStatus,
  { label: string; bg: string; text: string; border: string; icon: any }
> = {
  pending: {
    label: 'Pending Dispatch',
    bg: 'bg-amber-50 dark:bg-amber-950/40',
    text: 'text-amber-700 dark:text-amber-400',
    border: 'border-amber-200 dark:border-amber-800/60',
    icon: Clock,
  },
  completed: {
    label: 'Dispatched',
    bg: 'bg-blue-50 dark:bg-blue-950/40',
    text: 'text-blue-700 dark:text-blue-400',
    border: 'border-blue-200 dark:border-blue-800/60',
    icon: Truck,
  },
  credited: {
    label: 'Credited',
    bg: 'bg-emerald-50 dark:bg-emerald-950/40',
    text: 'text-emerald-700 dark:text-emerald-400',
    border: 'border-emerald-200 dark:border-emerald-800/60',
    icon: CheckCircle2,
  },
};

export function PurchaseReturnList({
  returns,
  suppliers,
  loading,
  onAdd,
  onSelect,
}: PurchaseReturnListProps) {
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

  const filteredReturns = useMemo(() => {
    let result = returns;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter((r) => {
        const supplierName =
          r.supplier?.name || supplierMap.get(r.supplier_id)?.name || '';
        const itemMatches = (r.items || []).some((item) =>
          item.product_name.toLowerCase().includes(q)
        );
        return (
          r.return_number.toLowerCase().includes(q) ||
          supplierName.toLowerCase().includes(q) ||
          itemMatches ||
          (r.notes && r.notes.toLowerCase().includes(q))
        );
      });
    }

    if (statusFilter !== 'all') {
      result = result.filter((r) => r.status === statusFilter);
    }

    if (supplierFilter !== 'all') {
      result = result.filter((r) => r.supplier_id === supplierFilter);
    }

    return result;
  }, [returns, searchQuery, statusFilter, supplierFilter, supplierMap]);

  // Financial summary
  const { totalValue, pendingCount, creditedValue } = useMemo(() => {
    let total = 0;
    let pending = 0;
    let credited = 0;

    for (const r of returns) {
      const amt = Number(r.total_amount) || 0;
      total += amt;
      if (r.status === 'pending') {
        pending++;
      } else if (r.status === 'credited') {
        credited += amt;
      }
    }

    return {
      totalValue: total,
      pendingCount: pending,
      creditedValue: credited,
    };
  }, [returns]);

  return (
    <div className="space-y-4">
      {/* Financial Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs">
          <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 block">
            Total Return Claims
          </span>
          <span className="text-xl font-bold text-[#1E293B] dark:text-white mt-1 block">
            ₹{totalValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </span>
          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
            Across {returns.length} return memos
          </span>
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs">
          <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 block">
            Pending Dispatch
          </span>
          <span
            className={`text-xl font-bold mt-1 block ${
              pendingCount > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-[#1E293B] dark:text-white'
            }`}
          >
            {pendingCount}
          </span>
          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
            Awaiting vendor collection
          </span>
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs">
          <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 block">
            Credited / Settled
          </span>
          <span className="text-xl font-bold text-emerald-700 dark:text-emerald-400 mt-1 block">
            ₹{creditedValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </span>
          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
            Credit notes received
          </span>
        </div>
      </div>

      {/* Control Bar: Search & Filters */}
      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-3 shadow-2xs space-y-3 sm:space-y-0 sm:flex sm:items-center sm:justify-between sm:gap-3">
        {/* Search */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by return #, product, vendor..."
            className="w-full h-9 pl-9 pr-3 bg-[#F8FAF9] dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600 focus:border-[#14532D] dark:focus:border-emerald-600 transition-colors"
          />
        </div>

        {/* Filters & Add Button */}
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600"
          >
            <option value="all">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="completed">Dispatched</option>
            <option value="credited">Credited</option>
          </select>

          <select
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            className="h-9 px-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-[#1E293B] dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#14532D] dark:focus:ring-emerald-600 max-w-[150px] truncate"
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
              className="h-9 px-3 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record Return</span>
            </button>
          )}
        </div>
      </div>

      {/* Return List Content */}
      {loading ? (
        <div className="p-8 text-center bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs">
          <div className="w-6 h-6 border-2 border-[#14532D] dark:border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          <p className="text-xs text-[#64748B] dark:text-slate-400">Loading returns...</p>
        </div>
      ) : filteredReturns.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs">
          <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-400 dark:text-slate-300 flex items-center justify-center mx-auto mb-3">
            <RotateCcw className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-semibold text-[#1E293B] dark:text-white mb-1">
            {searchQuery || statusFilter !== 'all' || supplierFilter !== 'all'
              ? 'No matching returns found'
              : 'No purchase returns recorded yet'}
          </h3>
          <p className="text-xs text-[#64748B] dark:text-slate-400 max-w-sm mx-auto mb-4">
            Track damaged, leaking or expired stock returned to distributors and manage vendor credit claims.
          </p>
          {canManage && (
            <button
              type="button"
              onClick={onAdd}
              className="h-8 px-3.5 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record First Return</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredReturns.map((r) => {
            const supplier = r.supplier || supplierMap.get(r.supplier_id);
            const statusCfg = STATUS_CONFIG[r.status] || STATUS_CONFIG.pending;
            const StatusIcon = statusCfg.icon;
            const itemCount = r.items?.length || 0;

            return (
              <div
                key={r.id}
                className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 sm:p-4 shadow-2xs hover:border-slate-300 dark:hover:border-slate-600 transition-colors flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
              >
                {/* Main Info */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    onSelect(r);
                  }}
                  className="flex items-start gap-3 text-left min-w-0 flex-1 w-full sm:w-auto"
                >
                  <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-[#14532D] dark:text-emerald-400 border border-emerald-100 dark:border-emerald-800/60 flex items-center justify-center shrink-0 mt-0.5 sm:mt-0 font-bold">
                    <RotateCcw className="w-4 h-4" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-[#1E293B] dark:text-white">
                        {r.return_number}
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
                      <span>
                        {itemCount} item{itemCount !== 1 ? 's' : ''}
                      </span>
                      <span>·</span>
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                        {new Date(r.created_at).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </span>
                    </div>

                    {/* First 2 items preview */}
                    {r.items && r.items.length > 0 && (
                      <div className="mt-1.5 text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                        {r.items
                          .slice(0, 2)
                          .map((i) => `${i.product_name} (${i.quantity})`)
                          .join(', ')}
                        {r.items.length > 2 ? ` +${r.items.length - 2} more` : ''}
                      </div>
                    )}
                  </div>
                </button>

                {/* Amount & Actions */}
                <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-700/60">
                  <div className="text-left sm:text-right">
                    <div className="text-xs text-[#64748B] dark:text-slate-400">Claim Value</div>
                    <div className="text-sm font-bold text-[#14532D] dark:text-emerald-400">
                      ₹{Number(r.total_amount).toLocaleString('en-IN', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(15);
                      onSelect(r);
                    }}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center gap-1 shadow-2xs transition-colors"
                  >
                    <span>View</span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
