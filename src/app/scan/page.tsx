'use client';

import React from 'react';
import Link from 'next/link';
import { Camera, ArrowLeft, QrCode, Info } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { CameraScanner } from '@/components/CameraScanner';
import { triggerHaptic } from '@/lib/utils';

export default function ScanPage() {
  const { t } = useLanguage();

  return (
    <div className="space-y-4 max-w-4xl mx-auto w-full">
      {/* Top Bar */}
      <div className="sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 py-3 flex items-center justify-between rounded-2xl">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            onClick={() => triggerHaptic(15)}
            className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-300 active:scale-95 transition-all"
            aria-label={t('common.back')}
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
              <QrCode className="w-5 h-5 text-emerald-600 dark:text-emerald-400 inline" />
              <span>QR &amp; Barcode Scanner</span>
            </h1>
            <p className="text-xs text-slate-500">
              Instant product barcode &amp; QR code scanner for Kirana stores
            </p>
          </div>
        </div>

        <span className="text-xs font-bold text-emerald-800 bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300 px-3 py-1 rounded-full border border-emerald-300 dark:border-emerald-800 flex items-center gap-1.5 shadow-xs">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span>Scanner Ready</span>
        </span>
      </div>

      <div className="space-y-4">
        {/* Helper Tip Card */}
        <div className="bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-2xl p-3.5 flex items-start gap-3">
          <Info className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-xs text-emerald-950 dark:text-emerald-200 space-y-0.5">
            <span className="font-bold">Point camera at any product barcode or QR code.</span>{' '}
            Items already in stock are updated automatically. New products can be added to your inventory with one tap.
          </div>
        </div>

        {/* Camera Scanner Component */}
        <CameraScanner />
      </div>
    </div>
  );
}
