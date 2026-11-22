'use client';

import React, { useState } from 'react';
import {
  X,
  Printer,
  RotateCcw,
  Calendar,
  Phone,
  Building,
  CheckCircle2,
  Clock,
  AlertCircle,
  Trash2,
  Loader2,
  IndianRupee,
  Truck,
} from 'lucide-react';
import {
  PurchaseReturn,
  PurchaseReturnReason,
  PurchaseReturnStatus,
  Store,
  Supplier,
} from '@/lib/types';
import { useAuth } from '@/context/AuthContext';
import { triggerHaptic } from '@/lib/utils';
import { formatCurrency } from '@/lib/currency';

interface PurchaseReturnDetailModalProps {
  returnRecord: PurchaseReturn | null;
  supplier?: Supplier;
  store: Store;
  isOpen: boolean;
  onClose: () => void;
  onStatusChange: (id: string, status: PurchaseReturnStatus) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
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
    label: 'Dispatched to Vendor',
    bg: 'bg-blue-50 dark:bg-blue-950/40',
    text: 'text-blue-700 dark:text-blue-400',
    border: 'border-blue-200 dark:border-blue-800/60',
    icon: Truck,
  },
  credited: {
    label: 'Credited / Refunded',
    bg: 'bg-emerald-50 dark:bg-emerald-950/40',
    text: 'text-emerald-700 dark:text-emerald-400',
    border: 'border-emerald-200 dark:border-emerald-800/60',
    icon: CheckCircle2,
  },
};

const REASON_LABELS: Record<PurchaseReturnReason, string> = {
  damaged: 'Damaged / Broken',
  expired: 'Expired',
  wrong_item: 'Wrong Item',
  quality: 'Poor Quality',
  other: 'Other',
};

export function PurchaseReturnDetailModal({
  returnRecord,
  supplier,
  store,
  isOpen,
  onClose,
  onStatusChange,
  onDelete,
}: PurchaseReturnDetailModalProps) {
  const { user } = useAuth();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (!isOpen || !returnRecord) return null;

  const isOwner = !user || user.role === 'owner';
  const canManage = isOwner || user?.role === 'manager';
  const activeSupplier = returnRecord.supplier || supplier;

  const statusCfg = STATUS_CONFIG[returnRecord.status] || STATUS_CONFIG.pending;
  const StatusIcon = statusCfg.icon;

  const handleStatusTransition = async (newStatus: PurchaseReturnStatus) => {
    setUpdatingStatus(true);
    triggerHaptic(15);
    try {
      await onStatusChange(returnRecord.id, newStatus);
    } catch (err) {
      console.error('Failed to change return status:', err);
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    triggerHaptic(20);
    try {
      await onDelete(returnRecord.id);
      onClose();
    } catch (err) {
      console.error('Failed to delete return:', err);
    } finally {
      setDeleting(false);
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
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-[#14532D] dark:text-emerald-400 border border-emerald-100 dark:border-emerald-800/60 flex items-center justify-center font-bold">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-[#1E293B] dark:text-white font-mono">
                  {returnRecord.return_number}
                </h2>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border flex items-center gap-1 ${statusCfg.bg} ${statusCfg.text} ${statusCfg.border}`}
                >
                  <StatusIcon className="w-3 h-3" />
                  <span>{statusCfg.label}</span>
                </span>
              </div>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                {activeSupplier?.name || 'Supplier'} · Recorded{' '}
                {new Date(returnRecord.created_at).toLocaleDateString('en-IN', {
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
              title="Print Return Memo"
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
          {/* Supplier Info & Store Meta */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#F8FAF9] dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div>
              <span className="text-[10px] font-semibold text-[#64748B] dark:text-slate-400 uppercase tracking-wider block">
                Returned To
              </span>
              <p className="text-xs font-bold text-[#1E293B] dark:text-white mt-0.5">
                {activeSupplier?.name || 'Wholesale Supplier'}
              </p>
              {activeSupplier?.phone && (
                <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5 flex items-center gap-1">
                  <Phone className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                  <span>{activeSupplier.phone}</span>
                </p>
              )}
            </div>

            <div>
              <span className="text-[10px] font-semibold text-[#64748B] dark:text-slate-400 uppercase tracking-wider block">
                Origin Store
              </span>
              <p className="text-xs font-bold text-[#1E293B] dark:text-white mt-0.5">
                {store.name} ({store.branch_name || 'Main Counter'})
              </p>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
                {returnRecord.notes || 'No dispatch notes recorded'}
              </p>
            </div>
          </div>

          {/* Items Table */}
          <div className="space-y-2">
            <h3 className="text-[14px] font-semibold leading-[1.4] text-[#1E293B] dark:text-white">
              Returned Items ({returnRecord.items?.length || 0})
            </h3>

            <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden bg-white dark:bg-slate-800">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700 text-[#64748B] dark:text-slate-400 font-semibold">
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">Unit Rate</th>
                    <th className="py-2.5 px-3 text-right">Total</th>
                    <th className="py-2.5 px-3">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                  {(returnRecord.items || []).map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-700/30">
                      <td className="py-2.5 px-3 font-medium text-[#1E293B] dark:text-slate-200">
                        {item.product_name}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#1E293B] dark:text-slate-200">
                        {item.quantity}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#1E293B] dark:text-slate-200">
                        {formatCurrency(Number(item.unit_price))}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#1E293B] dark:text-white">
                        {formatCurrency(Number(item.quantity) * Number(item.unit_price))}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-750 text-[#64748B] dark:text-slate-300 border border-slate-200 dark:border-slate-600">
                          {item.reason ? REASON_LABELS[item.reason] : 'Damaged'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Grand Value Banner */}
          <div className="bg-[#F8FAF9] dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-between">
            <span className="text-xs font-bold text-[#1E293B] dark:text-white">
              Total Return Credit Claim
            </span>
            <span className="text-base font-bold text-[#14532D] dark:text-emerald-400">
              {formatCurrency(Number(returnRecord.total_amount))}
            </span>
          </div>

          {/* Delete Confirmation Warning */}
          {confirmDelete && (
            <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-lg space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-red-800 dark:text-red-300">
                    Delete this return memo permanently?
                  </p>
                  <p className="text-[11px] text-red-700 dark:text-red-400 mt-0.5">
                    This action cannot be undone. Note: if stock was decremented, consider a manual adjustment.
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
                className="h-8 px-2.5 rounded-lg border border-red-200 dark:border-red-800/60 bg-white dark:bg-slate-800 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-700 dark:text-red-400 text-xs font-semibold flex items-center gap-1 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {canManage && returnRecord.status === 'pending' && (
              <button
                type="button"
                onClick={() => handleStatusTransition('completed')}
                disabled={updatingStatus}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5 shadow-2xs transition-colors"
              >
                <Truck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Mark Dispatched</span>
              </button>
            )}

            {canManage && returnRecord.status !== 'credited' && (
              <button
                type="button"
                onClick={() => handleStatusTransition('credited')}
                disabled={updatingStatus}
                className="h-8 px-3.5 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-xs font-semibold text-white flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Mark Credited / Settled</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
