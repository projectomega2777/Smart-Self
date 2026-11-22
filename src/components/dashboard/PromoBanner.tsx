'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { ShieldAlert, ArrowRight, MessageSquare, CheckCircle2 } from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { triggerHaptic } from '@/lib/utils';

export function PromoBanner() {
  const router = useRouter();
  const { urgentExpiryCount } = useInventory();

  const nearExpiryCount = urgentExpiryCount;

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between min-h-[160px]">
      {/* Header */}
      <div>
        <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B] dark:text-white">
            {nearExpiryCount > 0 ? (
              <ShieldAlert className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 stroke-[1.5px]" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400 stroke-[1.5px]" />
            )}
            <span>Expiry & Clearance Radar</span>
          </div>
          <span className="text-[10px] font-mono text-[#64748B] dark:text-slate-400">
            WhatsApp Deals
          </span>
        </div>

        {/* Content */}
        <div className="mt-3">
          {nearExpiryCount > 0 ? (
            <>
              <div className="flex items-baseline gap-1.5">
                <span className="text-xl font-semibold font-mono tabular-nums text-rose-600 dark:text-rose-400">
                  {nearExpiryCount}
                </span>
                <span className="text-xs font-medium text-[#1E293B] dark:text-white">
                  batches expiring in &lt;7 days
                </span>
              </div>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-1 leading-relaxed">
                Clear stock before expiry margin is lost. Broadcast a discount offer to your customer WhatsApp group.
              </p>
            </>
          ) : (
            <>
              <div className="text-sm font-medium text-[#1E293B] dark:text-white">
                All batches in safe date range
              </div>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-1 leading-relaxed">
                Zero stock items expiring in the next 7 days. Your inventory freshness is well maintained.
              </p>
            </>
          )}
        </div>
      </div>

      {/* Action */}
      <div className="pt-3">
        <button
          type="button"
          onClick={() => {
            triggerHaptic(15);
            router.push('/deal-generator');
          }}
          className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-semibold shadow-2xs transition-colors active:scale-[0.98]"
        >
          <div className="flex items-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5 stroke-[1.5px]" />
            <span>Generate WhatsApp Clearance Deal</span>
          </div>
          <ArrowRight className="w-3.5 h-3.5 stroke-[1.5px]" />
        </button>
      </div>
    </div>
  );
}
