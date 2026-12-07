'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Receipt,
  ScanBarcode,
  Plus,
  Layers,
  Truck,
  Share2,
  AlertTriangle,
  Clock,
  ChevronRight,
  PackageCheck,
  PackageSearch,
  TrendingUp,
  Store as StoreIcon,
  RefreshCw,
  Search,
  Mic,
  Minus,
  WifiOff,
  X,
  Users,
  PackagePlus,
} from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { StorageService } from '@/lib/storage';
import { formatQuantity, sumQuantities } from '@/lib/quantity';
import { triggerHaptic } from '@/lib/utils';
import { PosPortalSwitcher } from '@/components/PosPortalSwitcher';
import { isStoreOwner } from '@/lib/member-permissions';

interface MobileHomeCockpitProps {
  loading: boolean;
  onOpenBilling: () => void;
  onOpenAddItem: () => void;
  onOpenScanner: () => void;
  onOpenInventory: (filter?: 'all' | 'expiring' | 'low-stock', search?: string) => void;
}

export function MobileHomeCockpit({
  loading,
  onOpenBilling,
  onOpenAddItem,
  onOpenScanner,
  onOpenInventory,
}: MobileHomeCockpitProps) {
  const router = useRouter();
  const { t, formatCurrency } = useLanguage();
  const { currentStore, user } = useAuth();
  const toast = useToast();
  const {
    items,
    urgentExpiryCount,
    lowStockCount,
    adjustStock,
    isSyncing,
    syncStatus,
    syncNow,
    lastSyncTime,
  } = useInventory();

  const [quickSearch, setQuickSearch] = useState('');

  // Same primary-owner rule the `/members`, `/purchases` and `/portal` routes
  // and the RLS policies enforce: role must be 'owner' AND the user must own
  // the active store. Managers are denied there, so they must not be offered
  // these cards here.
  const isOwner = isStoreOwner(user, currentStore);

  const { todaySales, todayBills, recentSales, totalUnits } = useMemo(() => {
    const sales = StorageService.getSalesTransactions();
    const now = new Date();
    const todayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    ).getTime();

    const todays = sales.filter((s) => s.created_at >= todayStart);
    const revenue = todays.reduce(
      (sum, s) => sum + (Number(s.total_amount) || 0),
      0
    );
    const units = sumQuantities(
      items.map((item) => Math.max(0, Number(item.current_stock) || 0))
    );

    return {
      todaySales: revenue,
      todayBills: todays.length,
      recentSales: sales.slice(0, 4),
      totalUnits: units,
    };
  }, [items]);

  const quickSearchMatches = useMemo(() => {
    const q = quickSearch.trim().toLowerCase();
    if (!q) return [];
    return items
      .filter(
        (it) =>
          it.name.toLowerCase().includes(q) ||
          it.category.toLowerCase().includes(q) ||
          it.barcode?.toLowerCase().includes(q)
      )
      .slice(0, 4);
  }, [items, quickSearch]);

  const handleManualSync = async () => {
    triggerHaptic(20);
    await syncNow();
    toast.success('nav.syncedJustNow');
  };

  const storeName = currentStore.name || t('dashboard.myStore');
  const branchName =
    currentStore.branch_name ||
    currentStore.branch_code ||
    t('dashboard.mainBranch');

  const lastSyncedLabel = useMemo(() => {
    return new Date(lastSyncTime).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [lastSyncTime]);

  return (
    <div className="space-y-4 pb-4">
      {/* ── POS ⇄ Owner Portal Switcher (primary owners only) ───────────────── */}
      <PosPortalSwitcher variant="light" className="w-full" />

      {/* ── Hero Store Summary Card ─────────────────────────────────────────── */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#14532D] via-emerald-800 to-emerald-700 text-white p-4 shadow-lg shadow-emerald-950/15">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-white/10 blur-xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-12 -left-8 h-32 w-32 rounded-full bg-emerald-400/15 blur-xl"
        />

        {/* Top Store & Interactive Sync Row */}
        <div className="relative flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/15 backdrop-blur-sm flex items-center justify-center shrink-0 border border-white/20">
              <StoreIcon className="w-4 h-4 text-emerald-100" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate leading-tight">
                {storeName}
              </h2>
              <p className="text-[11px] text-emerald-100/90 truncate">
                {branchName}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleManualSync}
            disabled={isSyncing}
            aria-label={t('mobile.syncNow')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm border border-white/20 text-[11px] font-medium text-emerald-50 shrink-0 active:scale-95 transition-all"
          >
            {isSyncing ? (
              <>
                <RefreshCw className="w-3 h-3 animate-spin" />
                <span>{t('mobile.syncing')}</span>
              </>
            ) : !syncStatus.isOnline ? (
              <>
                <WifiOff className="w-3 h-3 text-amber-300" />
                <span>{t('header.offline')}</span>
              </>
            ) : syncStatus.pendingCount > 0 ? (
              <>
                <RefreshCw className="w-3 h-3 text-amber-300" />
                <span>
                  {syncStatus.pendingCount} {t('mobile.pendingSync')}
                </span>
              </>
            ) : (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
                <span>{t('nav.liveSync')}</span>
              </>
            )}
          </button>
        </div>

        {/* Today's Revenue & Bills */}
        <div className="relative mt-4 grid grid-cols-2 gap-3 items-end">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-emerald-100/80 font-medium">
              {t('mobile.todaySales')}
            </p>
            {loading ? (
              <div className="h-8 w-28 bg-white/20 rounded-lg animate-pulse mt-1" />
            ) : (
              <p className="text-2xl font-extrabold font-mono tabular-nums tracking-tight mt-0.5">
                {formatCurrency(todaySales)}
              </p>
            )}
          </div>
          <div className="text-right">
            <p className="text-[11px] uppercase tracking-wider text-emerald-100/80 font-medium">
              {t('mobile.billsToday')}
            </p>
            {loading ? (
              <div className="h-7 w-14 bg-white/20 rounded-lg animate-pulse mt-1 ml-auto" />
            ) : (
              <p className="text-xl font-bold font-mono tabular-nums mt-0.5">
                {todayBills}
              </p>
            )}
          </div>
        </div>

        {/* Primary Thumb-Friendly POS, Voice & Scan Actions */}
        <div className="relative mt-4 grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(20);
              onOpenBilling();
            }}
            className="min-h-[48px] rounded-xl bg-white text-emerald-800 font-bold text-xs px-2.5 flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.97] transition-transform"
          >
            <Receipt className="w-4 h-4 stroke-[2.2px] shrink-0" />
            <span className="truncate">{t('mobile.quickBill')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(20);
              onOpenBilling();
            }}
            className="min-h-[48px] rounded-xl bg-emerald-950/40 hover:bg-emerald-950/55 border border-white/25 text-white font-semibold text-xs px-2.5 flex items-center justify-center gap-1.5 active:scale-[0.97] transition-transform"
          >
            <Mic className="w-4 h-4 stroke-[2px] shrink-0" />
            <span className="truncate">{t('mobile.voiceBill')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(20);
              onOpenScanner();
            }}
            className="min-h-[48px] rounded-xl bg-emerald-950/40 hover:bg-emerald-950/55 border border-white/25 text-white font-semibold text-xs px-2.5 flex items-center justify-center gap-1.5 active:scale-[0.97] transition-transform"
          >
            <ScanBarcode className="w-4 h-4 stroke-[2px] shrink-0" />
            <span className="truncate">{t('nav.scanSub')}</span>
          </button>
        </div>

        <div className={`relative mt-2 grid gap-2 ${isOwner ? 'grid-cols-2' : 'grid-cols-1'}`}>
          <button
            type="button"
            onClick={() => {
              triggerHaptic(20);
              router.push('/counter');
            }}
            className="min-h-[42px] rounded-xl bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-300/40 text-white font-semibold text-xs px-3 flex items-center justify-between active:scale-[0.98] transition-transform"
          >
            <span className="flex items-center gap-1.5 truncate">
              <Users className="w-4 h-4 stroke-[2px] shrink-0" />
              <span className="truncate">{t('counter.navLabel') || 'Live Counter'}</span>
            </span>
            <ChevronRight className="w-4 h-4 opacity-80 shrink-0" />
          </button>

          {isOwner && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                router.push('/add-stock');
              }}
              className="min-h-[42px] rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white font-semibold text-xs px-3 flex items-center justify-between active:scale-[0.98] transition-transform"
            >
              <span className="flex items-center gap-1.5 truncate">
                <PackagePlus className="w-4 h-4 stroke-[2px] shrink-0" />
                <span className="truncate">{t('addStock.navLabel') || 'Add Stock'}</span>
              </span>
              <ChevronRight className="w-4 h-4 opacity-80 shrink-0" />
            </button>
          )}
        </div>
      </section>

      {/* ── Offline Banner (pending count already shows in the hero pill) ───── */}
      {!syncStatus.isOnline && (
        <section className="rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 p-3 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
            <WifiOff className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-amber-800 dark:text-amber-300 truncate">
              {t('mobile.offlineModeTitle')}
            </p>
            <p className="text-[11px] text-amber-700/90 dark:text-amber-400/90 leading-snug">
              {t('mobile.offlineModeBody', { count: syncStatus.pendingCount })}
            </p>
          </div>
          <button
            type="button"
            onClick={handleManualSync}
            disabled={isSyncing}
            className="shrink-0 min-h-[36px] px-3 rounded-lg bg-amber-600 dark:bg-amber-500 text-white text-[11px] font-semibold active:scale-95 transition-transform disabled:opacity-50"
          >
            {t('mobile.retrySync')}
          </button>
        </section>
      )}

      {/* ── Instant Stock Search & 1-Tap Adjust ─────────────────────────────── */}
      <section className="space-y-2">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={quickSearch}
            onChange={(e) => setQuickSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && quickSearch.trim()) {
                onOpenInventory('all', quickSearch.trim());
              }
            }}
            placeholder={t('dashboard.topSearchPlaceholder')}
            className="w-full h-11 pl-10 pr-9 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:border-emerald-700 dark:focus:border-emerald-500 shadow-sm"
          />
          {quickSearch && (
            <button
              type="button"
              onClick={() => setQuickSearch('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
              aria-label={t('common.clear')}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {quickSearchMatches.length > 0 && (
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 shadow-sm">
            {quickSearchMatches.map((item) => (
              <div
                key={item.id}
                className="p-2.5 flex items-center justify-between gap-2"
              >
                <button
                  type="button"
                  onClick={() => onOpenInventory('all', item.name)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {item.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {formatCurrency(item.selling_price)} ·{' '}
                    <span className="font-mono font-semibold text-emerald-800 dark:text-emerald-400">
                      {formatQuantity(item.current_stock)} {item.unit}
                    </span>
                  </p>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={item.current_stock <= 0}
                    onClick={() => {
                      triggerHaptic(20);
                      void adjustStock(item.id, -1);
                    }}
                    className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center active:scale-90 disabled:opacity-30"
                    aria-label={`${t('itemCard.decreaseStock')}: ${item.name}`}
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(20);
                      void adjustStock(item.id, 1);
                    }}
                    className="w-9 h-9 rounded-lg bg-emerald-800 text-white flex items-center justify-center active:scale-90"
                    aria-label={`${t('itemCard.increaseStock')}: ${item.name}`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ── Urgent Alerts Strip (Expiring & Low Stock) ──────────────────────── */}
      {(urgentExpiryCount > 0 || lowStockCount > 0) && (
        <section className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              onOpenInventory('expiring');
            }}
            className={`rounded-xl p-3 border text-left transition-all active:scale-[0.98] flex items-center justify-between ${
              urgentExpiryCount > 0
                ? 'bg-red-50/80 dark:bg-red-950/30 border-red-200 dark:border-red-900/60'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-red-700 dark:text-red-400">
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t('dashboard.statExpiring')}</span>
              </div>
              <p className="text-lg font-extrabold font-mono text-slate-900 dark:text-white mt-0.5">
                {urgentExpiryCount}
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              onOpenInventory('low-stock');
            }}
            className={`rounded-xl p-3 border text-left transition-all active:scale-[0.98] flex items-center justify-between ${
              lowStockCount > 0
                ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t('dashboard.statLow')}</span>
              </div>
              <p className="text-lg font-extrabold font-mono text-slate-900 dark:text-white mt-0.5">
                {lowStockCount}
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
        </section>
      )}

      {/* ── Quick Actions 2x2 Grid ──────────────────────────────────────────── */}
      <section>
        <div className="flex items-center justify-between mb-2 px-0.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {t('mobile.quickActions')}
          </h3>
          <span className="text-[10px] text-slate-400 font-mono">
            {t('mobile.cloudSyncMeta', { time: lastSyncedLabel })}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              onOpenAddItem();
            }}
            className="min-h-[68px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex items-center gap-3 text-left shadow-xs active:scale-[0.98] transition-transform"
          >
            <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Plus className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                {t('header.addItem')}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {t('mobile.addItemSub')}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              onOpenInventory('all');
            }}
            className="min-h-[68px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex items-center gap-3 text-left shadow-xs active:scale-[0.98] transition-transform"
          >
            <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                {t('dashboard.inventoryLedger')}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {items.length} {t('common.items')}
              </div>
            </div>
          </button>

          {isOwner && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                router.push('/purchases');
              }}
              className="min-h-[68px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex items-center gap-3 text-left shadow-xs active:scale-[0.98] transition-transform"
            >
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Truck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {t('nav.purchases')}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {t('nav.purchasesSub')}
                </div>
              </div>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              router.push('/deal-generator');
            }}
            className="min-h-[68px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex items-center gap-3 text-left shadow-xs active:scale-[0.98] transition-transform"
          >
            <div className="w-10 h-10 rounded-xl bg-orange-50 dark:bg-orange-950/50 text-orange-600 dark:text-orange-400 flex items-center justify-center shrink-0">
              <Share2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                {t('nav.deals')}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {t('nav.dealsSub')}
              </div>
            </div>
          </button>

          {isOwner && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                router.push('/members');
              }}
              className="col-span-2 min-h-[60px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-3 text-left shadow-xs active:scale-[0.98] transition-transform"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {t('members.title')}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {t('mobile.membersSub')}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              window.dispatchEvent(new CustomEvent('smartself-open-stock-check'));
            }}
            className="col-span-2 min-h-[60px] rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 p-3 flex items-center justify-between gap-3 text-left shadow-xs active:scale-[0.98] transition-transform"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-emerald-800 dark:bg-emerald-700 text-white flex items-center justify-center shrink-0">
                <PackageSearch className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300 truncate">
                  {t('voice.stockCheckShort') || 'Stock Check'}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                  {t('voice.stockCheckSubtitle') ||
                    'Check availability & closest pack for any customer demand'}
                </div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
          </button>
        </div>
      </section>

      {/* ── Store Stock Summary Strip ───────────────────────────────────────── */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-400 flex items-center justify-center">
            <PackageCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-bold text-slate-900 dark:text-white">
              {t('dashboard.statTotal')}: {items.length}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {formatQuantity(totalUnits)} {t('mobile.unitsInStock')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            triggerHaptic(15);
            onOpenInventory('all');
          }}
          className="text-xs font-semibold text-emerald-800 dark:text-emerald-400 flex items-center gap-0.5 px-2 py-1 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
        >
          <span>{t('common.view')}</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </section>

      {/* ── Recent Bills Preview ────────────────────────────────────────────── */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
            <TrendingUp className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            <span>{t('mobile.recentBills')}</span>
          </div>
          {isOwner && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                router.push('/portal');
              }}
              className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-400"
            >
              {t('nav.portal')}
            </button>
          )}
        </div>

        {recentSales.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">
            {t('mobile.noBillsYet')}
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {recentSales.map((sale) => (
              <div
                key={sale.id}
                className="py-2 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {sale.items?.length || 0} {t('common.items')} ·{' '}
                    <span className="uppercase text-[10px] text-slate-500 dark:text-slate-400">
                      {sale.payment_method || 'cash'}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {new Date(sale.created_at).toLocaleTimeString('en-IN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                </div>
                <span className="font-mono font-bold text-emerald-800 dark:text-emerald-400 shrink-0">
                  {formatCurrency(sale.total_amount)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
