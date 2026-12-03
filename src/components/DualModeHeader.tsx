'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Store,
  ChevronDown,
  Zap,
  LogIn,
  Check,
  Languages,
  PackageSearch,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useInventory } from '@/context/InventoryContext';
import { useLanguage, LanguageCode } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { triggerHaptic } from '@/lib/utils';
import { isNativePlatform } from '@/lib/capacitor-bridge';
import { isDesktopApp } from '@/lib/desktop-bridge';

export function DualModeHeader() {
  const pathname = usePathname();
  const { user, currentStore, stores, switchStore } = useAuth();
  const { syncPulse } = useInventory();
  const { t, language, setLanguage } = useLanguage();
  const toast = useToast();
  const [showStoreDropdown, setShowStoreDropdown] = useState(false);

  const isPortal =
    pathname.startsWith('/portal') || pathname.startsWith('/members');

  // Only show the Mobile App / Owner Portal switcher on native mobile (Capacitor)
  // Hide it on Website (web) and PC Software (Electron desktop)
  const showInterfaceSwitcher = isNativePlatform() && !isDesktopApp();

  const handleLanguageChange = (next: LanguageCode) => {
    if (next === language) return;
    triggerHaptic(15);
    setLanguage(next);
    toast.success('messages.languageChanged');
  };

  return (
    <div className="bg-slate-900 text-white border-b border-slate-800 text-xs select-none relative z-50">
      <div className="max-w-7xl mx-auto px-3 py-1.5 flex items-center justify-between gap-2">
        {/* Left: Dual Interface Switcher Tabs - Only on native mobile (Capacitor) */}
        {showInterfaceSwitcher && (
          <div className="flex items-center gap-1 bg-slate-800/90 p-0.5 rounded-xl border border-slate-700/60">
            <Link
              href="/"
              onClick={() => triggerHaptic(15)}
              className={`min-h-[36px] px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 transition-all active:scale-95 ${
                !isPortal
                  ? 'bg-[#1D4ED8] text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <svg className="w-3.5 h-3.5 stroke-[2.4px]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
              </svg>
              <span className="hidden xs:inline sm:inline">{t('nav.mobileApp')}</span>
            </Link>

            <Link
              href="/portal"
              onClick={() => triggerHaptic(15)}
              className={`min-h-[36px] px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 transition-all active:scale-95 ${
                isPortal
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <svg className="w-3.5 h-3.5 stroke-[2.4px]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" />
              </svg>
              <span>{t('nav.portal')}</span>
            </Link>
          </div>
        )}

        {/* Center: Multi-Store Branch Selector */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowStoreDropdown(!showStoreDropdown)}
            className="min-h-[38px] flex items-center gap-1.5 px-3 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold active:scale-95 transition-all"
            aria-expanded={showStoreDropdown}
            aria-haspopup="listbox"
            aria-label={t('header.switchBranch')}
          >
            <Store className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="truncate max-w-[110px] sm:max-w-[200px]">
              {currentStore.branch_name || currentStore.name}
            </span>
            <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
          </button>

          {showStoreDropdown && (
            <div
              className="animate-dropdown absolute top-full mt-1.5 left-1/2 -translate-x-1/2 w-72 bg-slate-900 border-2 border-slate-700 rounded-2xl shadow-2xl p-1.5 z-50"
              role="listbox"
              aria-label={t('header.switchBranch')}
            >
              <div className="px-2.5 py-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                {t('auth.switchBranch')}
              </div>
              {stores.map((s) => (
                <button
                  key={s.id}
                  role="option"
                  aria-selected={s.id === currentStore.id}
                  onClick={() => {
                    switchStore(s.id);
                    setShowStoreDropdown(false);
                    triggerHaptic(20);
                  }}
                  className={`w-full text-left p-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors min-h-[44px] ${
                    s.id === currentStore.id
                      ? 'bg-blue-950/90 text-blue-300 border border-blue-600'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <div className="font-black text-white truncate">{s.name}</div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {s.branch_name}
                    </div>
                  </div>
                  {s.id === currentStore.id && (
                    <Check className="w-4 h-4 text-blue-400 shrink-0" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Stock Check, Language, Real-time Sync Indicator & Auth Profile */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              window.dispatchEvent(new CustomEvent('smartself-open-stock-check'));
            }}
            className="min-h-[34px] flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-blue-700 hover:bg-blue-600 text-white font-bold text-[11px] transition-colors active:scale-95"
            title={t('voice.stockCheckTitle') || 'Quick Stock Check (F2)'}
          >
            <PackageSearch className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">
              {t('voice.stockCheckShort') || 'Stock Check'}
            </span>
          </button>

          {/* Language selector — persisted by LanguageContext */}
          <div
            className="hidden items-center gap-0.5 rounded-xl border border-slate-700 bg-slate-800 p-0.5 sm:flex"
            role="group"
            aria-label={t('header.language')}
          >
            <Languages
              className="ml-1 mr-0.5 hidden h-3.5 w-3.5 text-slate-400 sm:block"
              aria-hidden="true"
            />
            <button
              type="button"
              onClick={() => handleLanguageChange('en')}
              aria-pressed={language === 'en'}
              className={`min-h-[32px] rounded-lg px-2 text-[11px] font-black transition-colors ${
                language === 'en'
                  ? 'bg-white text-slate-900'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => handleLanguageChange('hi')}
              aria-pressed={language === 'hi'}
              className={`min-h-[32px] rounded-lg px-2 text-[11px] font-black transition-colors ${
                language === 'hi'
                  ? 'bg-white text-slate-900'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              हिं
            </button>
          </div>

          {/* Real-time Sync Pulse Indicator */}
          <div
            className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border transition-all ${
              syncPulse
                ? 'bg-blue-500/20 text-blue-300 border-blue-400'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
            title={t('header.syncTitle')}
          >
            <Zap
              className={`w-3 h-3 ${
                syncPulse ? 'text-blue-400' : 'text-slate-500'
              }`}
            />
            <span>
              {syncPulse ? t('nav.syncedJustNow') : t('nav.liveSync')}
            </span>
          </div>

          {/* User Account / Auth Link */}
          <Link
            href="/auth"
            className="min-h-[38px] flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 transition-colors"
          >
            {user ? (
              <>
                <div className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center font-bold text-[10px]">
                  {user.name.charAt(0)}
                </div>
                <span className="hidden md:inline font-bold text-[11px] truncate max-w-[80px]">
                  {user.name.split(' ')[0]}
                </span>
              </>
            ) : (
              <>
                <LogIn className="w-3.5 h-3.5 text-slate-400" />
                <span className="text-[11px] font-bold">
                  {t('auth.signInShort')}
                </span>
              </>
            )}
          </Link>
        </div>
      </div>
    </div>
  );
}
