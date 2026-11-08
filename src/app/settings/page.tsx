'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Settings,
  Store as StoreIcon,
  Database,
  Cloud,
  Smartphone,
  RotateCcw,
  Check,
  Shield,
  FileCode,
  Wifi,
  ExternalLink,
} from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { isSupabaseConfigured } from '@/lib/supabase';
import { StorageService } from '@/lib/storage';
import { triggerHaptic } from '@/lib/utils';

export default function SettingsPage() {
  const { store, items, resetToDefault, refreshItems } = useInventory();

  const [storeName, setStoreName] = useState(store.name);
  const [ownerName, setOwnerName] = useState(store.owner_name);
  const [phone, setPhone] = useState(store.phone);
  const [address, setAddress] = useState(store.address || '');
  const [upiId, setUpiId] = useState(store.upi_id || '');
  const [savedSuccess, setSavedSuccess] = useState(false);

  const handleSaveStore = () => {
    triggerHaptic(30);
    const updated = {
      ...store,
      name: storeName.trim() || 'My Kirana Store',
      owner_name: ownerName.trim() || 'Store Manager',
      phone: phone.trim() || '+91 9876543210',
      address: address.trim(),
      upi_id: upiId.trim(),
    };
    StorageService.setLocalStore(updated);
    refreshItems();
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 2500);
  };

  const handleResetData = () => {
    triggerHaptic(40);
    if (confirm('Reset inventory back to 12 realistic Indian Kirana demo items?')) {
      resetToDefault();
      alert('Inventory reset successfully!');
    }
  };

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
              <Settings className="w-4 h-4 text-emerald-600 inline" /> Store Settings
            </h1>
            <p className="text-[11px] text-slate-500">
              दुकान की जानकारी और डेटाबेस सिंक
            </p>
          </div>
        </div>
      </div>

      <div className="px-3.5 space-y-4">
        {/* Store Profile Card */}
        <div className="bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 rounded-3xl p-4 shadow-sm space-y-3">
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
            <StoreIcon className="w-5 h-5 text-emerald-600" />
            <h2 className="text-sm font-black text-slate-900 dark:text-white uppercase tracking-wider">
              Kirana Store Profile (दुकान विवरण)
            </h2>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                Store Name (दुकान का नाम)
              </label>
              <input
                type="text"
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                className="w-full min-h-[48px] px-3.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-bold outline-none focus:border-emerald-600"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                  Owner Name (मालिक)
                </label>
                <input
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  className="w-full min-h-[48px] px-3.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-bold outline-none focus:border-emerald-600"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                  Phone (फ़ोन)
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full min-h-[48px] px-3.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-bold outline-none focus:border-emerald-600"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                Store Address (पता)
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="e.g. Shop #4, Gandhi Chowk, Station Road"
                className="w-full min-h-[48px] px-3.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-bold outline-none focus:border-emerald-600"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                UPI ID for WhatsApp Deals (UPI आईडी)
              </label>
              <input
                type="text"
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                placeholder="e.g. shreeganesh@oksbi"
                className="w-full min-h-[48px] px-3.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-bold outline-none focus:border-emerald-600"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleSaveStore}
            className="w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm flex items-center justify-center gap-2 active:scale-95 transition-transform"
          >
            {savedSuccess ? (
              <>
                <Check className="w-5 h-5 stroke-[3px]" />
                <span>Store Profile Saved!</span>
              </>
            ) : (
              <span>Save Profile Changes</span>
            )}
          </button>
        </div>

        {/* Database & Cloud Integration Status */}
        <div className="bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 rounded-3xl p-4 shadow-sm space-y-3">
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
            <Database className="w-5 h-5 text-emerald-600" />
            <h2 className="text-sm font-black text-slate-900 dark:text-white uppercase tracking-wider">
              Database &amp; Sync Status
            </h2>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <div className="flex items-center gap-2.5">
                <Cloud className="w-5 h-5 text-emerald-600" />
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Supabase Integration
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {isSupabaseConfigured
                      ? 'Connected with live remote cloud PostgreSQL'
                      : 'Not configured — Running in 100% Offline Local DB mode'}
                  </div>
                </div>
              </div>
              <span
                className={`text-[11px] font-black px-2.5 py-1 rounded-full ${
                  isSupabaseConfigured
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {isSupabaseConfigured ? 'Active' : 'Offline'}
              </span>
            </div>

            <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-5 h-5 text-blue-600" />
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Local Storage / Cache
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {items.length} items cached locally for zero-latency instant access
                  </div>
                </div>
              </div>
              <span className="text-[11px] font-black px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800">
                Healthy
              </span>
            </div>

            {/* Supabase Schema Reference */}
            <div className="p-3 rounded-2xl bg-slate-100 dark:bg-slate-800 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <div className="font-bold flex items-center gap-1.5 text-slate-900 dark:text-white">
                <FileCode className="w-4 h-4 text-emerald-600" />
                <span>Supabase SQL Migration Ready:</span>
              </div>
              <p className="text-[11px]">
                The complete SQL schema for <code className="bg-slate-200 dark:bg-slate-700 px-1 py-0.5 rounded">stores</code> and <code className="bg-slate-200 dark:bg-slate-700 px-1 py-0.5 rounded">inventory_items</code> is provided in <code className="font-mono text-emerald-700 dark:text-emerald-400">supabase/schema.sql</code>.
              </p>
            </div>
          </div>
        </div>

        {/* Reset Data Action */}
        <div className="bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 rounded-3xl p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Reset Demo Inventory
              </h3>
              <p className="text-xs text-slate-500">
                Restore sample Indian Kirana items (Amul Milk, Bread, Curd, Atta, etc.)
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetData}
              className="min-h-[48px] px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-white font-bold text-xs flex items-center gap-1.5 border border-slate-300 dark:border-slate-700 active:scale-95 transition-transform"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reset Data</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
