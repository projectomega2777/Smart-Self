'use client';

import React from 'react';
import {
  X,
  PackageCheck,
  Calendar,
  AlertTriangle,
  FileText,
  Clock,
} from 'lucide-react';
import { GoodsReceivedNote, PurchaseOrder } from '@/lib/types';
import { formatQuantity, sumQuantities } from '@/lib/quantity';

interface GoodsReceivedListModalProps {
  order: PurchaseOrder | null;
  grns: GoodsReceivedNote[];
  isOpen: boolean;
  onClose: () => void;
}

export function GoodsReceivedListModal({
  order,
  grns,
  isOpen,
  onClose,
}: GoodsReceivedListModalProps) {
  if (!isOpen || !order) return null;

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
              <PackageCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#1E293B] dark:text-white">
                Shipment Receipt History
              </h2>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                Goods received notes for {order.po_number}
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

        {/* Scrollable Content */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {grns.length === 0 ? (
            <div className="text-center py-8 text-[#64748B] dark:text-slate-400">
              <PackageCheck className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
              <p className="text-xs font-semibold text-[#1E293B] dark:text-white">
                No goods received notes recorded yet.
              </p>
              <p className="text-[11px] mt-0.5">
                When shipments arrive, record received quantities to log stock receipts.
              </p>
            </div>
          ) : (
            grns.map((grn) => {
              const totalRecv = sumQuantities(
                (grn.items || []).map((it) => Number(it.received_qty) || 0)
              );
              const totalDamaged = sumQuantities(
                (grn.items || []).map((it) => Number(it.damaged_qty) || 0)
              );

              return (
                <div
                  key={grn.id}
                  className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 shadow-2xs space-y-2.5"
                >
                  <div className="flex items-start sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700 pb-2.5">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#1E293B] dark:text-white">
                          {grn.grn_number}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.2 rounded-full border ${
                            grn.status === 'completed'
                              ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              : 'bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {grn.status === 'completed' ? 'Full Delivery' : 'Partial Delivery'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#64748B] dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                        <Calendar className="w-3 h-3 text-slate-400" />
                        <span>
                          {new Date(grn.received_at).toLocaleString('en-IN', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>

                    <div className="text-right text-xs">
                      <div className="font-mono font-bold text-[#14532D] dark:text-emerald-400">
                        +{formatQuantity(totalRecv)} units
                      </div>
                      {totalDamaged > 0 && (
                        <div className="font-mono text-[10px] text-red-600 dark:text-red-400">
                          {formatQuantity(totalDamaged)} damaged
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Notes */}
                  {grn.notes && (
                    <div className="text-xs text-[#64748B] dark:text-slate-300 bg-slate-50 dark:bg-slate-700/60 p-2 rounded-lg border border-slate-100 dark:border-slate-700">
                      <strong>Delivery notes:</strong> {grn.notes}
                    </div>
                  )}

                  {/* Received Items */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="font-medium text-[13px] text-slate-400 border-b border-slate-100 dark:border-slate-700">
                          <th className="py-1 px-2">Item</th>
                          <th className="py-1 px-2 text-center w-24">Received</th>
                          <th className="py-1 px-2 text-center w-20 text-red-600 dark:text-red-400">Damaged</th>
                          <th className="py-1 px-2">Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                        {(grn.items || []).map((item) => {
                          const poItem = order.items?.find((pi) => pi.id === item.po_item_id);
                          return (
                            <tr key={item.id}>
                              <td className="py-1.5 px-2 font-medium text-[#1E293B] dark:text-slate-200">
                                {poItem?.product_name || 'Item'}
                              </td>
                              <td className="py-1.5 px-2 text-center font-mono font-semibold text-[#14532D] dark:text-emerald-400">
                                {formatQuantity(item.received_qty)} {poItem?.unit || 'pcs'}
                              </td>
                              <td className="py-1.5 px-2 text-center font-mono text-red-600 dark:text-red-400">
                                {Number(item.damaged_qty) > 0 ? formatQuantity(item.damaged_qty) : '—'}
                              </td>
                              <td className="py-1.5 px-2 text-slate-500 dark:text-slate-400 text-[11px]">
                                {item.notes || '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-5 py-3 flex justify-end rounded-b-xl shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-[#64748B] dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
