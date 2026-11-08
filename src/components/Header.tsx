'use client';

import React, { useState, useEffect } from 'react';
import { Store as StoreIcon, Wifi, WifiOff, Plus, Database } from 'lucide-react';
import { isSupabaseConfigured } from '@/lib/supabase';
import { triggerHaptic } from '@/lib/utils';
import { Store } from '@/lib/types';

interface HeaderProps {
  store?: Store;
  onAddItemClick?: () => void;
}

export function Header({ store, onAddItemClick }: HeaderProps) {
  const [isOnline, setIsOnline] = useState<boolean>(true);

  useEffect(() => {
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b-2 border-slate-200 dark:border-slate-800 px-4 py-2.5">
      <div className="max-w-md mx-auto flex items-center justify-between gap-2">
        {/* Store Info */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-md">
            <StoreIcon className="w-5 h-5 stroke-[2.2px]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="text-base font-black text-slate-900 dark:text-white truncate tracking-tight">
                {store?.name || 'KiranaAssist'}
              </h1>
            </div>
            <div className="flex items-center gap-2 text-xs">
              {/* Online / Offline Status */}
              <span
                className={`inline-flex items-center gap-1 font-semibold text-[11px] ${
                  isOnline
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {isOnline ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping"></span>
                    <Wifi className="w-3 h-3 inline" /> Online
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3 h-3 inline" /> Offline Mode
                  </>
                )}
              </span>

              {/* Database indicator */}
              <span className="text-slate-400">•</span>
              <span
                className={`inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded ${
                  isSupabaseConfigured
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
                title={isSupabaseConfigured ? 'Connected to Supabase' : 'Offline Local Storage'}
              >
                <Database className="w-2.5 h-2.5" />
                {isSupabaseConfigured ? 'Supabase' : 'Local DB'}
              </span>
            </div>
          </div>
        </div>

        {/* Action Button - 48px touch target */}
        {onAddItemClick && (
          <button
            onClick={() => {
              triggerHaptic(25);
              onAddItemClick();
            }}
            type="button"
            className="min-h-[48px] px-3.5 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-bold rounded-xl shadow-md flex items-center justify-center gap-1.5 transition-transform active:scale-95 shrink-0"
            aria-label="Add New Item"
          >
            <Plus className="w-5 h-5 stroke-[2.5px]" />
            <span className="text-sm">+ Item</span>
          </button>
        )}
      </div>
    </header>
  );
}
