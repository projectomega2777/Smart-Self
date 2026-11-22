'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, MessageSquare, Tag } from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { useLanguage } from '@/context/LanguageContext';
import { DealBuilder } from '@/components/DealBuilder';
import { triggerHaptic } from '@/lib/utils';

export default function DealGeneratorPage() {
  const { items, store } = useInventory();
  const { t } = useLanguage();

  return (
    <div className="space-y-4 max-w-6xl mx-auto w-full p-2 sm:p-4">
      {/* Top Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3 flex items-center justify-between rounded-xl shadow-2xs">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            onClick={() => triggerHaptic(15)}
            className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 transition-colors shadow-2xs"
            aria-label={t('common.back')}
          >
            <ArrowLeft className="w-4 h-4 stroke-[2px]" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-400 flex items-center justify-center">
                <MessageSquare className="w-3.5 h-3.5" />
              </span>
              <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                {t('deals.title')}
              </h1>
              <span className="text-[10px] font-mono font-medium px-2 py-0.2 rounded bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                WhatsApp Ready
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('deals.subtitle')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/80 px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800">
          <Tag className="w-3.5 h-3.5" />
          <span>Clearance Builder</span>
        </div>
      </div>

      <div className="w-full">
        <DealBuilder items={items} store={store} />
      </div>
    </div>
  );
}
