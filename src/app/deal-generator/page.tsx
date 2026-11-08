'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, MessageCircle, Sparkles, TrendingUp } from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { DealBuilder } from '@/components/DealBuilder';
import { triggerHaptic } from '@/lib/utils';

export default function DealGeneratorPage() {
  const { items, store } = useInventory();

  return (
    <div className="space-y-4">
      {/* Top Bar */}
      <div className="sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b-2 border-slate-200 dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Link
            href="/"
            onClick={() => triggerHaptic(15)}
            className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300 active:scale-95 transition-transform"
            aria-label="Back to Inventory"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-1.5">
              <MessageCircle className="w-4 h-4 text-[#25D366] inline" /> 1-Tap WhatsApp Deals
            </h1>
            <p className="text-[11px] text-slate-500">
              ऑफर बनाएं और ग्राहकों को व्हाट्सएप पर भेजें
            </p>
          </div>
        </div>

        <span className="text-[10px] font-bold text-white bg-[#25D366] px-2.5 py-1 rounded-full flex items-center gap-1 shadow-sm">
          <TrendingUp className="w-3 h-3 stroke-[2.8px]" />
          <span>Clear Stock</span>
        </span>
      </div>

      <div className="px-3.5 space-y-4">
        {/* Deal Builder Component */}
        <DealBuilder items={items} store={store} />
      </div>
    </div>
  );
}
