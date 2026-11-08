'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Smartphone,
  Laptop,
  Store,
  ChevronDown,
  Zap,
  UserCheck,
  LogIn,
  Check,
  Shield,
  Layers,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useInventory } from '@/context/InventoryContext';
import { triggerHaptic } from '@/lib/utils';

export function DualModeHeader() {
  const pathname = usePathname();
  const { user, currentStore, stores, switchStore } = useAuth();
  const { syncPulse, lastSyncTime } = useInventory();
  const [showStoreDropdown, setShowStoreDropdown] = useState(false);

  const isPortal = pathname.startsWith('/portal');

  return (
    <div className="bg-slate-900 text-white border-b border-slate-800 text-xs select-none">
      <div className="max-w-7xl mx-auto px-3 py-1.5 flex items-center justify-between gap-2">
        {/* Left: Dual Interface Switcher Tabs */}
        <div className="flex items-center gap-1 bg-slate-800/80 p-0.5 rounded-xl border border-slate-700/60">
          <Link
            href="/"
            onClick={() => triggerHaptic(15)}
            className={`px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
              !isPortal
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5 stroke-[2.4px]" />
            <span>Mobile PWA</span>
          </Link>

          <Link
            href="/portal"
            onClick={() => triggerHaptic(15)}
            className={`px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
              isPortal
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Laptop className="w-3.5 h-3.5 stroke-[2.4px]" />
            <span>Owner Portal</span>
          </Link>
        </div>

        {/* Center: Multi-Store Branch Selector */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowStoreDropdown(!showStoreDropdown)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-800 hover:bg-slate-750 border border-slate-700 text-slate-200 font-bold active:scale-95 transition-transform"
          >
            <Store className="w-3.5 h-3.5 text-amber-400" />
            <span className="truncate max-w-[130px] sm:max-w-[200px]">
              {currentStore.branch_name || currentStore.name}
            </span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>

          {showStoreDropdown && (
            <div className="absolute top-full mt-1 left-1/2 -translate-x-1/2 w-64 bg-slate-900 border-2 border-slate-700 rounded-2xl shadow-2xl p-1.5 z-50">
              <div className="px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Select Branch (शाखा चुनें)
              </div>
              {stores.map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    switchStore(s.id);
                    setShowStoreDropdown(false);
                    triggerHaptic(20);
                  }}
                  className={`w-full text-left p-2 rounded-xl text-xs font-bold flex items-center justify-between ${
                    s.id === currentStore.id
                      ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-600'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <div>
                    <div className="font-black text-white">{s.name}</div>
                    <div className="text-[10px] text-slate-400">{s.branch_name}</div>
                  </div>
                  {s.id === currentStore.id && <Check className="w-4 h-4 text-emerald-400" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Real-time Sync Indicator & Auth Profile */}
        <div className="flex items-center gap-2">
          {/* Real-time Sync Pulse Indicator */}
          <div
            className={`hidden sm:flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold border transition-all ${
              syncPulse
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400 scale-105'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
            title="Real-time synchronized across mobile and desktop"
          >
            <Zap className={`w-3 h-3 ${syncPulse ? 'text-emerald-400 animate-spin' : 'text-slate-500'}`} />
            <span>{syncPulse ? 'Synced Just Now!' : 'Live Sync'}</span>
          </div>

          {/* User Account / Auth Link */}
          <Link
            href="/auth"
            className="flex items-center gap-1.5 px-2 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
          >
            {user ? (
              <>
                <div className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold text-[10px]">
                  {user.name.charAt(0)}
                </div>
                <span className="hidden md:inline font-bold text-[11px] truncate max-w-[80px]">
                  {user.name.split(' ')[0]}
                </span>
              </>
            ) : (
              <>
                <LogIn className="w-3.5 h-3.5 text-slate-400" />
                <span className="text-[11px] font-bold">Login</span>
              </>
            )}
          </Link>
        </div>
      </div>
    </div>
  );
}
