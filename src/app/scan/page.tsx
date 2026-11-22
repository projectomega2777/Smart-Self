'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, QrCode } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { CameraScanner } from '@/components/CameraScanner';
import { triggerHaptic } from '@/lib/utils';

export default function ScanPage() {
  const { t } = useLanguage();

  return (
    <div className="space-y-4 max-w-4xl mx-auto w-full p-2 sm:p-4">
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
                <QrCode className="w-3.5 h-3.5" />
              </span>
              <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Barcode &amp; QR Scanner
              </h1>
              <span className="text-[10px] font-mono font-medium px-2 py-0.2 rounded bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                Ready
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Scan product barcodes to lookup stock, adjust quantities, or add new items
            </p>
          </div>
        </div>
      </div>

      {/* Camera Scanner Component */}
      <CameraScanner />
    </div>
  );
}
