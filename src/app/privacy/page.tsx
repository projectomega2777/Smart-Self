'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Shield, Lock, Eye, Trash2, Camera, Database, FileText } from 'lucide-react';

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 md:p-8">
      <div className="max-w-3xl mx-auto space-y-6">
        {/* Navigation header */}
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-emerald-700"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to KiranaAssist</span>
          </Link>
          <span className="text-xs font-semibold px-2.5 py-1 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-full">
            Effective: November 2026
          </span>
        </div>

        {/* Main Privacy Card */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 md:p-8 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
          <div className="flex items-center gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <span className="w-12 h-12 rounded-2xl bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <Shield className="w-6 h-6" />
            </span>
            <div>
              <h1 className="text-2xl font-black text-slate-900 dark:text-white">
                Privacy Policy &amp; Data Governance
              </h1>
              <p className="text-xs text-slate-500 font-medium">
                KiranaAssist Retail Management Ecosystem (`com.kiranaassist.app`)
              </p>
            </div>
          </div>

          {/* Section 1: Overview */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Eye className="w-4 h-4 text-emerald-600" />
              1. Information We Collect
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              KiranaAssist is designed as an <strong>offline-first retail tool</strong> for Indian Kirana and grocery store operators. We collect only the minimum information necessary to provide inventory tracking, expiry alerts, and receipt generation:
            </p>
            <ul className="list-disc pl-5 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <li><strong>Store &amp; Inventory Data:</strong> Product names, barcodes, purchase costs, selling prices (MRP), quantities, and expiration dates.</li>
              <li><strong>Merchant Contact:</strong> Store owner name, phone number, physical shop address, and business UPI ID (used to display payment QR codes on receipts).</li>
              <li><strong>Operational Logs:</strong> Stock adjustments and purchase order draft records stored locally.</li>
            </ul>
          </section>

          {/* Section 2: Camera Usage */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Camera className="w-4 h-4 text-emerald-600" />
              2. Camera &amp; Image Processing Disclosure
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              KiranaAssist requests camera access strictly for real-time 1D/2D barcode scanning (EAN-13, EAN-8, UPC-A, QR codes) and optional label OCR. Camera video frames are processed <strong>entirely on-device</strong> within the native camera pipeline. We do not continuously record, stream, or harvest ambient video or photos to external third-party advertising servers.
            </p>
          </section>

          {/* Section 3: Data Storage & Security */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-600" />
              3. Data Storage &amp; Backup Policy
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Inventory and store settings are stored in local device storage (IndexedDB / SQLite). When cloud sync is connected with Supabase, data is transmitted over encrypted HTTPS channels with Row Level Security (RLS) tenant isolation. In compliance with Android 14–16 backup rules, session credentials are strictly excluded from automated cloud backups.
            </p>
          </section>

          {/* Section 4: Account Deletion */}
          <section className="space-y-2 p-4 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-200 dark:border-slate-700">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-red-600" />
              4. Account &amp; Data Deletion Rights
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Users have the right to request full deletion of their account, personal profile, and associated store data at any time:
            </p>
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-2">
              <span className="text-xs text-slate-600 dark:text-slate-300">
                Submit an online deletion request via our public deletion portal:
              </span>
              <Link
                href="/account/delete"
                className="px-3.5 py-1.5 rounded-xl bg-red-600 text-white font-bold text-xs shadow-xs hover:bg-red-700 transition-all"
              >
                Request Account Deletion &rarr;
              </Link>
            </div>
            <p className="text-[11px] text-slate-500 pt-1">
              *Statutory retention exception: Past completed invoices or sales logs subject to statutory tax audits (GST / Indian commercial law) may be retained in anonymized format where required by applicable laws.
            </p>
          </section>

          {/* Section 5: Third-Party Services */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Lock className="w-4 h-4 text-emerald-600" />
              5. Third-Party Services &amp; Advertising
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              KiranaAssist does not sell merchant data, customer phone numbers, or inventory statistics to data brokers. The application does not contain advertising SDKs (such as AdMob, Meta Audience Network, or tracking cookies).
            </p>
          </section>

          {/* Contact */}
          <section className="pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 space-y-1">
            <p><strong>Data Protection Officer:</strong> KiranaAssist Compliance Team</p>
            <p><strong>Email:</strong> privacy@kiranaassist.app | compliance@kiranaassist.app</p>
            <p><strong>Physical Address:</strong> Plot 14, Station Road, Mumbai, Maharashtra 400001, India</p>
          </section>
        </div>
      </div>
    </div>
  );
}
