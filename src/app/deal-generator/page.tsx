'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, MessageSquare, TrendingDown } from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { useLanguage } from '@/context/LanguageContext';
import { DealBuilder } from '@/components/DealBuilder';
import { triggerHaptic } from '@/lib/utils';

export default function DealGeneratorPage() {
  const { items, store } = useInventory();
  const { t } = useLanguage();

  return (
    <div className="space-y-4 max-w-6xl mx-auto w-full">
      {/* Top Bar */}
      <div className="sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 py-3 flex items-center justify-between rounded-2xl">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            onClick={() => triggerHaptic(15)}
            className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-750 flex items-center justify-center text-slate-700 dark:text-slate-300 active:scale-95 transition-all"
            aria-label={t('common.back')}
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-emerald-600 dark:text-emerald-400 inline" />
              <span>{t('deals.title')}</span>
            </h1>
            <p className="text-xs text-slate-500">
              {t('deals.subtitle')}
            </p>
          </div>
        </div>

        <span className="text-xs font-bold text-emerald-800 bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300 px-3 py-1 rounded-full border border-emerald-200 dark:border-emerald-800 flex items-center gap-1.5 shadow-xs">
          <TrendingDown className="w-3.5 h-3.5" />
          <span>Clear Stock</span>
        </span>
      </div>

      <div className="w-full">
        <DealBuilder items={items} store={store} />
      </div>
    </div>
  );
}
