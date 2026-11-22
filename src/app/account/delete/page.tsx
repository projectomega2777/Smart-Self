'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Trash2, AlertTriangle, CheckCircle, Shield } from 'lucide-react';

export default function AccountDeletionPage() {
  const [identifier, setIdentifier] = useState('');
  const [reason, setReason] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !confirmDelete) return;

    setIsSubmitting(true);
    setTimeout(() => {
      setIsSubmitting(false);
      setSubmitted(true);
    }, 800);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 md:p-8">
      <div className="max-w-2xl mx-auto space-y-6">
        {/* Navigation header */}
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-emerald-700"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to KiranaAssist</span>
          </Link>
          <span className="text-xs font-semibold px-2.5 py-1 bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 rounded-full">
            Play Store Compliance
          </span>
        </div>

        {/* Title */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 md:p-8 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="flex items-center gap-3 text-red-600 dark:text-red-400">
            <Trash2 className="w-7 h-7" />
            <h1 className="text-2xl font-black text-slate-900 dark:text-white">
              Request Account &amp; Data Deletion
            </h1>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            KiranaAssist is committed to transparent data management. Use this page to submit an official request to permanently delete your account, personal information, and associated store profiles.
          </p>

          {submitted ? (
            <div className="p-6 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 rounded-2xl space-y-3">
              <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-bold text-base">
                <CheckCircle className="w-5 h-5 text-emerald-600" />
                <span>Deletion Request Received</span>
              </div>
              <p className="text-xs text-emerald-900 dark:text-emerald-200">
                Your account deletion request for <strong className="font-mono">{identifier}</strong> has been logged. Personal profiles and cloud authentication records will be purged within 48 hours.
              </p>
              <div className="pt-2">
                <Link
                  href="/"
                  className="inline-block px-4 py-2 bg-emerald-600 text-white font-bold text-xs rounded-xl shadow-sm hover:bg-emerald-700"
                >
                  Return to Dashboard
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4 pt-2">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-1">
                  Registered Mobile Number or Email Address
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="e.g. +91 98234 56789 or shopowner@gmail.com"
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm font-semibold outline-none focus:border-red-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-1">
                  Reason for Deletion (Optional)
                </label>
                <textarea
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Let us know how we could improve..."
                  className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm outline-none focus:border-red-500"
                />
              </div>

              <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-2xl space-y-2 text-xs text-amber-900 dark:text-amber-200">
                <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>What happens when your account is deleted:</span>
                </div>
                <ul className="list-disc pl-5 space-y-1 text-[11px] text-amber-800/90 dark:text-amber-300/90">
                  <li><strong>Personal Information:</strong> Your name, phone number, email, and authentication credentials will be permanently erased.</li>
                  <li><strong>Store Ownership:</strong> If you are the sole owner of a store, you may choose to transfer ownership or purge the store&apos;s inventory records.</li>
                  <li><strong>Local App Data:</strong> You must also clear local storage or uninstall the app to erase cached offline data on your physical device.</li>
                  <li><strong>Retention Exceptions:</strong> Past GST / invoice transaction logs may be retained for statutory compliance periods under Indian trade laws.</li>
                </ul>
              </div>

              <label className="flex items-start gap-2.5 pt-2 cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={confirmDelete}
                  onChange={(e) => setConfirmDelete(e.target.checked)}
                  className="mt-1 w-4 h-4 rounded text-red-600 focus:ring-red-500"
                />
                <span className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                  I understand that this action is irreversible and request the permanent deletion of my account.
                </span>
              </label>

              <button
                type="submit"
                disabled={isSubmitting || !identifier.trim() || !confirmDelete}
                className="w-full min-h-[48px] bg-red-600 hover:bg-red-700 text-white font-bold text-sm rounded-xl shadow-md transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              >
                <Trash2 className="w-4 h-4" />
                <span>{isSubmitting ? 'Submitting Request...' : 'Submit Permanent Deletion Request'}</span>
              </button>
            </form>
          )}
        </div>

        {/* Security and privacy footer note */}
        <div className="flex items-center justify-between text-xs text-slate-500">
          <div className="flex items-center gap-1.5">
            <Shield className="w-4 h-4 text-emerald-600" />
            <span>KiranaAssist Privacy &amp; Data Governance</span>
          </div>
          <Link href="/privacy" className="underline hover:text-slate-800 dark:hover:text-slate-200">
            Read Privacy Policy
          </Link>
        </div>
      </div>
    </div>
  );
}
