'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  Bell,
  Languages,
  Menu,
  ScanBarcode,
  Check,
  AlertCircle,
  PackageSearch,
} from 'lucide-react';
import { useLanguage, LanguageCode } from '@/context/LanguageContext';
import { useInventory } from '@/context/InventoryContext';
import { triggerHaptic } from '@/lib/utils';
import { isDesktopApp } from '@/lib/desktop-bridge';

interface TopNavProps {
  onToggleSidebar: () => void;
  onSearchSubmit?: (query: string) => void;
  onOpenScanner?: () => void;
}

export function TopNav({
  onToggleSidebar,
  onSearchSubmit,
  onOpenScanner,
}: TopNavProps) {
  const { t, language, setLanguage } = useLanguage();
  const { urgentExpiryCount, lowStockCount } = useInventory();
  const totalAlerts = urgentExpiryCount + lowStockCount;

  const [searchQuery, setSearchQuery] = useState('');
  const [showLangDropdown, setShowLangDropdown] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [desktopMode, setDesktopMode] = useState(false);
  const langDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDesktopMode(isDesktopApp());
  }, []);
  const notifDropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (langDropdownRef.current && !langDropdownRef.current.contains(e.target as Node)) {
        setShowLangDropdown(false);
      }
      if (notifDropdownRef.current && !notifDropdownRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // Keyboard shortcut Ctrl+K for search focus
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        const searchInput = document.getElementById('dashboard-search');
        if (searchInput) searchInput.focus();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && searchQuery.trim() && onSearchSubmit) {
      onSearchSubmit(searchQuery.trim());
    }
  };

  return (
    <header
      className={`h-14 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between px-4 sm:px-6 gap-3 sticky z-30 shadow-2xs ${
        desktopMode ? 'top-[34px]' : 'top-0'
      }`}
    >
      {/* Hamburger (mobile only) */}
      <button
        type="button"
        onClick={() => {
          triggerHaptic(15);
          onToggleSidebar();
        }}
        className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        aria-label="Open menu"
      >
        <Menu className="w-4 h-4" />
      </button>

      {/* Search Bar */}
      <div className="flex-1 max-w-lg">
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
            <Search className="w-4 h-4 stroke-[1.5px]" />
          </div>
          <input
            id="dashboard-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder={t('dashboard.topSearchPlaceholder') || 'Search items or barcode…'}
            className="w-full h-9 pl-9 pr-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-[#1E293B] dark:text-white placeholder:text-[#64748B] dark:placeholder:text-slate-400 outline-none focus:border-emerald-800 dark:focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-800 transition-colors"
          />
          <div className="absolute inset-y-0 right-0 pr-2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                if (onOpenScanner) onOpenScanner();
              }}
              className="p-1 text-slate-400 hover:text-emerald-800 dark:hover:text-emerald-400 transition-colors"
              title={t('nav.scan') || 'Scan Barcode'}
              aria-label="Scan barcode"
            >
              <ScanBarcode className="w-3.5 h-3.5 stroke-[1.5px]" />
            </button>
            <kbd className="hidden sm:inline-block px-1 py-0.5 text-[9px] font-mono text-slate-400 dark:text-slate-500 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded">
              ⌘K
            </kbd>
          </div>
        </div>
      </div>

      {/* Right Actions */}
      <div className="flex items-center gap-1.5">
        {/* Quick Stock Check Trigger */}
        <button
          type="button"
          onClick={() => {
            triggerHaptic(15);
            window.dispatchEvent(new CustomEvent('smartself-open-stock-check'));
          }}
          className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors"
          title={t('voice.stockCheckTitle') || 'Quick Stock Check (F2)'}
        >
          <PackageSearch className="w-3.5 h-3.5 stroke-[1.75px]" />
          <span className="hidden sm:inline">
            {t('voice.stockCheckShort') || 'Stock Check'}
          </span>
        </button>

        {/* Language Selector */}
        <div className="relative" ref={langDropdownRef}>
          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              setShowLangDropdown(!showLangDropdown);
            }}
            className="flex items-center gap-1.5 h-8 px-2 rounded-lg text-xs font-medium text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition-colors"
            aria-label="Language selector"
          >
            <Languages className="w-3.5 h-3.5 stroke-[1.5px] text-slate-500" />
            <span>{language === 'en' ? 'EN' : 'हिन्दी'}</span>
          </button>

          {showLangDropdown && (
            <div className="absolute right-0 mt-1.5 w-36 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg p-1 z-50 text-xs">
              {([
                { code: 'en' as LanguageCode, label: 'English' },
                { code: 'hi' as LanguageCode, label: 'हिन्दी' },
              ]).map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    setLanguage(lang.code);
                    setShowLangDropdown(false);
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-left transition-colors ${
                    language === lang.code
                      ? 'bg-emerald-800/10 text-emerald-800 dark:text-emerald-400 font-medium'
                      : 'text-[#64748B] dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700 hover:text-[#1E293B] dark:hover:text-white'
                  }`}
                >
                  <span>{lang.label}</span>
                  {language === lang.code && <Check className="w-3 h-3 text-emerald-800 dark:text-emerald-400" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Notifications Bell */}
        <div className="relative" ref={notifDropdownRef}>
          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              setShowNotifications(!showNotifications);
            }}
            className="relative p-1.5 rounded-lg text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800 border border-transparent hover:border-slate-200 dark:hover:border-slate-700 transition-colors"
            aria-label="Notifications"
          >
            <Bell className="w-4 h-4 stroke-[1.5px]" />
            {totalAlerts > 0 && (
              <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-amber-600" />
            )}
          </button>

          {showNotifications && (
            <div className="absolute right-0 mt-1.5 w-72 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl p-3 z-50">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-700">
                <span className="text-xs font-semibold text-[#1E293B] dark:text-white">
                  {t('alerts.title') || 'Store Alerts'}
                </span>
                <span className="text-[10px] font-mono text-[#64748B] dark:text-slate-400">
                  {totalAlerts} active
                </span>
              </div>
              <div className="mt-2 space-y-1.5">
                {totalAlerts === 0 ? (
                  <p className="text-xs text-[#64748B] dark:text-slate-400 py-3 text-center">
                    {t('alerts.allGoodDesc') || 'No critical stock or expiry alerts.'}
                  </p>
                ) : (
                  <>
                    {urgentExpiryCount > 0 && (
                      <div className="flex items-start gap-2 p-2 rounded-md bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-medium">{urgentExpiryCount} items expiring &lt;7 days</div>
                          <div className="text-[10px] text-amber-700 dark:text-amber-300">Check Expiry Radar to clear stock</div>
                        </div>
                      </div>
                    )}
                    {lowStockCount > 0 && (
                      <div className="flex items-start gap-2 p-2 rounded-md bg-slate-50 dark:bg-slate-850 text-xs text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                        <AlertCircle className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-medium">{lowStockCount} items below min threshold</div>
                          <div className="text-[10px] text-[#64748B] dark:text-slate-400">Restock needed soon</div>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
