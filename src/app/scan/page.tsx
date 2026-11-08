'use client';

import React from 'react';
import Link from 'next/link';
import { Camera, ArrowLeft, Sparkles, ShieldCheck, Info } from 'lucide-react';
import { CameraScanner } from '@/components/CameraScanner';
import { triggerHaptic } from '@/lib/utils';

export default function ScanPage() {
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
              <Camera className="w-4 h-4 text-emerald-600 inline" /> Camera OCR Scanner
            </h1>
            <p className="text-[11px] text-slate-500">
              पैकेट व बिल स्कैन करें (Auto Title, Qty &amp; Expiry)
            </p>
          </div>
        </div>

        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300 px-2 py-1 rounded-full flex items-center gap-1">
          <Sparkles className="w-3 h-3" />
          <span>AI Vision</span>
        </span>
      </div>

      <div className="px-3.5 space-y-4">
        {/* Helper Tip Card */}
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 rounded-2xl p-3 flex items-start gap-2.5">
          <Info className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div className="text-xs text-emerald-900 dark:text-emerald-200">
            <strong>Kirana Smart Scanner:</strong> Point your camera at any FMCG package label, batch stamp, or distributor tax invoice. The OCR service automatically extracts the item title, quantity, and expiry date.
          </div>
        </div>

        {/* Camera Scanner Component */}
        <CameraScanner />
      </div>
    </div>
  );
}
