'use client';

import React, { useState } from 'react';
import {
  X,
  Edit2,
  Trash2,
  Phone,
  Mail,
  MapPin,
  Building,
  CreditCard,
  Package,
  Calendar,
  AlertTriangle,
  Loader2,
  MessageSquare,
} from 'lucide-react';
import { Supplier } from '@/lib/types';
import { useAuth } from '@/context/AuthContext';
import { triggerHaptic } from '@/lib/utils';
import { formatCurrency } from '@/lib/currency';

interface SupplierDetailModalProps {
  supplier: Supplier | null;
  outstandingBalance?: number;
  isOpen: boolean;
  onClose: () => void;
  onEdit: (supplier: Supplier) => void;
  onDelete: (id: string) => Promise<void>;
  onCreatePo?: (supplier: Supplier) => void;
  onCreateInvoice?: (supplier: Supplier) => void;
  onCreateReturn?: (supplier: Supplier) => void;
}

export function SupplierDetailModal({
  supplier,
  outstandingBalance,
  isOpen,
  onClose,
  onEdit,
  onDelete,
  onCreatePo,
  onCreateInvoice,
  onCreateReturn,
}: SupplierDetailModalProps) {
  const { user } = useAuth();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (!isOpen || !supplier) return null;

  const isOwner = !user || user.role === 'owner';
  const canManage = isOwner || user?.role === 'manager';

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await onDelete(supplier.id);
      onClose();
    } catch (err) {
      console.error('Failed to delete supplier:', err);
    } finally {
      setDeleting(false);
    }
  };

  const cleanPhone = supplier.phone?.replace(/[^0-9]/g, '');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-2xs"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal Container */}
      <div className="relative bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 w-full max-w-lg max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between rounded-t-xl z-10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                supplier.is_active
                  ? 'bg-emerald-50 dark:bg-emerald-950 text-[#14532D] dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700'
              }`}
            >
              {supplier.name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#1E293B] dark:text-white truncate">
                {supplier.name}
              </h2>
              <span
                className={`text-[10px] font-medium ${
                  supplier.is_active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {supplier.is_active ? 'Active Supplier' : 'Inactive'}
              </span>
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

        {/* Content */}
        <div className="p-5 space-y-4">
          {/* Quick Contact Bar */}
          <div className="flex items-center gap-2 flex-wrap">
            {supplier.phone && (
              <>
                <a
                  href={`tel:${supplier.phone}`}
                  onClick={() => triggerHaptic(10)}
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5 shadow-2xs transition-colors"
                >
                  <Phone className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Call {supplier.phone}</span>
                </a>
                {cleanPhone && (
                  <a
                    href={`https://wa.me/${cleanPhone}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => triggerHaptic(10)}
                    className="h-8 px-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900 text-xs font-medium text-[#14532D] dark:text-emerald-300 flex items-center gap-1.5 shadow-2xs transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </a>
                )}
              </>
            )}
            {supplier.email && (
              <a
                href={`mailto:${supplier.email}`}
                onClick={() => triggerHaptic(10)}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5 shadow-2xs transition-colors"
              >
                <Mail className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>Email</span>
              </a>
            )}
          </div>

          {/* Outstanding Balance Banner */}
          {outstandingBalance !== undefined && (
            <div className="bg-[#F8FAF9] dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-semibold text-[#64748B] dark:text-slate-400 uppercase tracking-wider block">
                  Outstanding Dues
                </span>
                <span
                  className={`text-base font-bold ${
                    outstandingBalance > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {formatCurrency(outstandingBalance)}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {onCreateReturn && canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(10);
                      onClose();
                      onCreateReturn(supplier);
                    }}
                    className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-semibold text-[#1E293B] dark:text-slate-200 shadow-2xs"
                  >
                    + Return
                  </button>
                )}
                {onCreateInvoice && canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(10);
                      onClose();
                      onCreateInvoice(supplier);
                    }}
                    className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-semibold text-[#1E293B] dark:text-slate-200 shadow-2xs"
                  >
                    + Record Bill
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Details Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 rounded-xl border border-slate-100 dark:border-slate-700/60 text-xs">
            {supplier.contact_person && (
              <div>
                <span className="text-[#64748B] dark:text-slate-400 block text-[11px]">
                  Contact Person
                </span>
                <span className="font-semibold text-[#1E293B] dark:text-white mt-0.5 block">
                  {supplier.contact_person}
                </span>
              </div>
            )}

            {supplier.gst_number && (
              <div>
                <span className="text-[#64748B] dark:text-slate-400 block text-[11px]">
                  GST Number
                </span>
                <span className="font-mono font-medium text-[#1E293B] dark:text-white mt-0.5 block">
                  {supplier.gst_number}
                </span>
              </div>
            )}

            {supplier.payment_terms && (
              <div>
                <span className="text-[#64748B] dark:text-slate-400 block text-[11px]">
                  Payment Terms
                </span>
                <span className="font-medium text-[#1E293B] dark:text-white mt-0.5 block">
                  {supplier.payment_terms}
                </span>
              </div>
            )}

            {supplier.created_at && (
              <div>
                <span className="text-[#64748B] dark:text-slate-400 block text-[11px]">
                  Added On
                </span>
                <span className="font-medium text-[#1E293B] dark:text-white mt-0.5 block">
                  {new Date(supplier.created_at).toLocaleDateString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>
              </div>
            )}
          </div>

          {/* Address */}
          {supplier.address && (
            <div className="text-xs">
              <span className="text-[#64748B] dark:text-slate-400 block text-[11px] mb-1 flex items-center gap-1">
                <MapPin className="w-3 h-3 text-slate-400" />
                Address
              </span>
              <p className="text-[#1E293B] dark:text-slate-200 bg-white dark:bg-slate-800 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                {supplier.address}
              </p>
            </div>
          )}

          {/* Categories */}
          {supplier.categories.length > 0 && (
            <div className="text-xs">
              <span className="text-[#64748B] dark:text-slate-400 block text-[11px] mb-1.5 flex items-center gap-1">
                <Package className="w-3 h-3 text-slate-400" />
                Supplied Categories ({supplier.categories.length})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {supplier.categories.map((cat) => (
                  <span
                    key={cat}
                    className="text-[11px] px-2.5 py-0.5 rounded-md bg-white dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-medium"
                  >
                    {cat}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Notes */}
          {supplier.notes && (
            <div className="text-xs">
              <span className="text-[#64748B] dark:text-slate-400 block text-[11px] mb-1">
                Notes
              </span>
              <p className="text-[#64748B] dark:text-slate-300 bg-slate-50 dark:bg-slate-800 p-2.5 rounded-lg border border-slate-100 dark:border-slate-700 whitespace-pre-wrap">
                {supplier.notes}
              </p>
            </div>
          )}

          {/* Delete Confirmation Box */}
          {confirmDelete && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <p className="font-semibold text-red-800 dark:text-red-200">
                    Delete &ldquo;{supplier.name}&rdquo;?
                  </p>
                  <p className="text-red-700 dark:text-red-300 mt-0.5">
                    This action will remove the supplier from your directory.
                    Historical purchase orders will be preserved.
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
                  disabled={deleting}
                  className="h-8 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition-colors"
                >
                  {deleting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  Confirm Delete
                </button>
              </div>
            </div>
          )}

          {/* Actions Footer */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800">
            <div>
              {isOwner && !confirmDelete && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    setConfirmDelete(true);
                  }}
                  className="h-8 px-3 rounded-lg text-xs font-medium text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Supplier</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    onEdit(supplier);
                  }}
                  className="h-8 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5 shadow-2xs transition-colors"
                >
                  <Edit2 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Edit Details</span>
                </button>
              )}

              {onCreatePo && canManage && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(20);
                    onCreatePo(supplier);
                  }}
                  className="h-8 px-3.5 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors"
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>Create Order</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
