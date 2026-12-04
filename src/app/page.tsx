'use client';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  Plus,
  PackageOpen,
  RefreshCw,
  Receipt,
  LayoutDashboard,
  Package,
  Layers,
  Zap,
} from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { UrgentAlertsBanner } from '@/components/UrgentAlertsBanner';
import { ItemCard } from '@/components/ItemCard';
import { AddItemModal } from '@/components/AddItemModal';
import { QuickAddStockModal } from '@/components/inventory/QuickAddStockModal';
import { CATEGORIES, categoryTranslationKey } from '@/lib/categories';
import { InventoryItem } from '@/lib/types';
import { calculateDaysUntilExpiry, triggerHaptic } from '@/lib/utils';

import {
  Sidebar,
  TopNav,
  KpiCards,
  SalesChart,
  RecentActivity,
  StockAlerts,
  QuickActions,
  PromoBanner,
  BillingModal,
} from '@/components/dashboard';
import { MobileHomeCockpit } from '@/components/mobile/MobileHomeCockpit';
import { PosPortalSwitcher } from '@/components/PosPortalSwitcher';

export default function DashboardPage() {
  const router = useRouter();
  const { t } = useLanguage();
  const { user, currentStore } = useAuth();
  const {
    store,
    items,
    loading,
    adjustStock,
    addItem,
    updateItem,
    deleteItem,
    urgentExpiryCount,
    lowStockCount,
    isSyncing,
    syncStatus,
    syncNow,
  } = useInventory();

  // ─── View mode: 'dashboard' (cockpit) vs 'inventory' (full ledger) ───────
  const [activeTab, setActiveTab] = useState<'dashboard' | 'inventory'>('dashboard');

  // ─── Sidebar (mobile) ─────────────────────────────────────────────────────
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  // ─── Modals ───────────────────────────────────────────────────────────────
  const [isBillingOpen, setIsBillingOpen] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);

  // ─── Inventory Tab Search / Filters ───────────────────────────────────────
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [alertFilter, setAlertFilter] = useState<'all' | 'expiring' | 'low-stock'>('all');

  // Filtered Items (for inventory view)
  const displayedItems = useMemo(() => {
    return items.filter((item) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesName = item.name.toLowerCase().includes(q);
        const matchesCategory = item.category.toLowerCase().includes(q);
        const matchesBatch = item.batch_number?.toLowerCase().includes(q);
        const matchesBarcode = item.barcode?.toLowerCase().includes(q);
        if (!matchesName && !matchesCategory && !matchesBatch && !matchesBarcode)
          return false;
      }
      if (selectedCategory !== 'All' && item.category !== selectedCategory) {
        return false;
      }
      if (alertFilter === 'expiring') {
        const days = calculateDaysUntilExpiry(item.expiry_date);
        return days < 7;
      }
      if (alertFilter === 'low-stock') {
        return item.current_stock <= item.min_stock_threshold;
      }
      return true;
    });
  }, [items, searchQuery, selectedCategory, alertFilter]);

  // ─── Callbacks ────────────────────────────────────────────────────────────
  const handleOpenAddModal = useCallback(() => {
    setEditingItem(null);
    setIsAddModalOpen(true);
  }, []);

  const handleOpenEditModal = useCallback((item: InventoryItem) => {
    setEditingItem(item);
    setIsAddModalOpen(true);
  }, []);

  const handleSaveItem = useCallback(
    async (itemData: Partial<InventoryItem>) => {
      if (editingItem) {
        await updateItem({ ...editingItem, ...itemData } as InventoryItem);
      } else {
        await addItem({
          ...itemData,
          store_id: store.id,
        } as Omit<InventoryItem, 'id'>);
      }
    },
    [editingItem, updateItem, addItem, store.id]
  );

  const handleDealRedirect = useCallback(
    (item: InventoryItem) => {
      router.push(`/deal-generator?preselect=${item.id}`);
    },
    [router]
  );

  const handleOpenScanner = useCallback(() => {
    router.push('/scan');
  }, [router]);

  // F1 keyboard shortcut & Desktop IPC trigger for POS billing
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'F1') {
        e.preventDefault();
        setIsBillingOpen(true);
      }
    }
    function handleOpenBillingEvent() {
      setIsBillingOpen(true);
    }
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('smartself-open-billing', handleOpenBillingEvent);
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('bill') === '1') {
      setIsBillingOpen(true);
    }
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('smartself-open-billing', handleOpenBillingEvent);
    };
  }, []);

  const storeHeading = currentStore.name || 'Store';
  const branchLabel = currentStore.branch_name || currentStore.branch_code || 'Main Counter';
  const todayFormatted = new Date().toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-[#1E293B] dark:text-slate-100">
      {/* ── Sidebar (desktop persistent / mobile drawer) ───────── */}
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenBilling={() => setIsBillingOpen(true)}
        onOpenHelp={() => router.push('/settings')}
        isOpenMobile={isSidebarOpen}
        onCloseMobile={() => setIsSidebarOpen(false)}
      />

      {/* ── Main Canvas ─────────────────────────────────────────── */}
      <div className="flex-1 min-w-0 lg:ml-64 flex flex-col min-h-screen">
        {/* Top Header */}
        <TopNav
          onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
          onSearchSubmit={(q) => {
            setSearchQuery(q);
            setActiveTab('inventory');
          }}
          onOpenScanner={handleOpenScanner}
        />

        {/* Content Body */}
        <main className="flex-1 p-3 sm:p-5 lg:p-6 pb-24 lg:pb-8 overflow-y-auto">
          {/* Store Cockpit Bar (Desktop & Inventory Switcher) */}
          <div className="max-w-7xl mx-auto mb-4 hidden md:flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold text-[#1E293B] dark:text-white tracking-tight">
                  {storeHeading}
                </h1>
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#64748B] dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                  {branchLabel}
                </span>
              </div>
              <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5 flex items-center gap-2">
                <span>{todayFormatted}</span>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    void syncNow();
                  }}
                  disabled={isSyncing}
                  title="Sync across Mobile, PC & Web"
                  className="inline-flex items-center gap-1.5 text-emerald-800 dark:text-emerald-400 hover:underline disabled:opacity-60"
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isSyncing
                        ? 'bg-amber-500 animate-ping'
                        : !syncStatus.isOnline
                        ? 'bg-amber-500'
                        : 'bg-emerald-800 dark:bg-emerald-400'
                    }`}
                  />
                  {isSyncing
                    ? t('mobile.syncing')
                    : syncStatus.pendingCount > 0
                    ? `${syncStatus.pendingCount} ${t('mobile.pendingSync')}`
                    : t('nav.liveSync')}
                </button>
              </p>
            </div>

            {/* View Switcher & Quick Bill Trigger */}
            <div className="flex flex-wrap items-center gap-2">
              <PosPortalSwitcher variant="light" className="lg:hidden" />
              <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    setActiveTab('dashboard');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    activeTab === 'dashboard'
                      ? 'bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-400 shadow-2xs font-semibold'
                      : 'text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white'
                  }`}
                >
                  <LayoutDashboard className="w-3.5 h-3.5 stroke-[1.5px]" />
                  <span>Overview</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15);
                    setActiveTab('inventory');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    activeTab === 'inventory'
                      ? 'bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-400 shadow-2xs font-semibold'
                      : 'text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 stroke-[1.5px]" />
                  <span>Stock Ledger</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic(15);
                  setIsBillingOpen(true);
                }}
                className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-800 hover:bg-emerald-700 dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-semibold shadow-2xs transition-colors active:scale-[0.98]"
              >
                <Receipt className="w-3.5 h-3.5 stroke-[1.5px]" />
                <span>New Bill</span>
                <kbd className="hidden sm:inline-block ml-1 px-1 py-0.2 text-[9px] font-mono bg-emerald-700 dark:bg-emerald-800 text-white rounded border border-white/20">
                  F1
                </kbd>
              </button>
            </div>
          </div>

          {activeTab === 'dashboard' ? (
            <>
              {/* ═══════ MOBILE SHOPKEEPER COCKPIT (< md) ═══════ */}
              <div className="md:hidden">
                <MobileHomeCockpit
                  loading={loading}
                  onOpenBilling={() => setIsBillingOpen(true)}
                  onOpenAddItem={handleOpenAddModal}
                  onOpenScanner={handleOpenScanner}
                  onOpenInventory={(filter, search) => {
                    if (filter) setAlertFilter(filter);
                    if (search !== undefined) setSearchQuery(search);
                    setActiveTab('inventory');
                  }}
                />
              </div>

              {/* ═══════ DESKTOP STORE COCKPIT OVERVIEW (md+) ═══════ */}
              <div className="hidden md:block max-w-7xl mx-auto space-y-4">
                {/* Row 1: KPI Cards */}
                <KpiCards
                  loading={loading}
                  onClickLowStock={() => {
                    setAlertFilter('low-stock');
                    setActiveTab('inventory');
                  }}
                />

                {/* Row 2: Sales Ledger Trend (2 cols) + Recent Activity Log (1 col) */}
                <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                  <div className="xl:col-span-2">
                    <SalesChart loading={loading} />
                  </div>
                  <div className="xl:col-span-1">
                    <RecentActivity loading={loading} />
                  </div>
                </div>

                {/* Row 3: Stock Alerts + Quick Actions + Expiry Clearance Radar */}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  <StockAlerts
                    loading={loading}
                    onViewAll={() => {
                      setAlertFilter('low-stock');
                      setActiveTab('inventory');
                    }}
                  />
                  <QuickActions
                    onOpenBilling={() => setIsBillingOpen(true)}
                    onOpenAddItem={handleOpenAddModal}
                    onOpenScanner={handleOpenScanner}
                  />
                  <PromoBanner />
                </div>
              </div>
            </>
          ) : (
            /* ═══════ FULL INVENTORY STOCK LEDGER ═══════ */
            <div className="max-w-7xl mx-auto space-y-3.5">
              {/* Ledger Summary Bar with Add Item Action */}
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-sm">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Package className="w-5 h-5 text-blue-600" />
                    {store?.name || t('nav.inventory')}
                    {store?.branch_code && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-mono">
                        {store.branch_code}
                      </span>
                    )}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {items.length} {t('inventory.totalItems')} • {urgentExpiryCount + lowStockCount} {t('dashboard.actionRequired')}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(15);
                      setActiveTab('dashboard');
                    }}
                    className="md:hidden inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold transition-colors"
                  >
                    <LayoutDashboard className="w-4 h-4" />
                    {t('nav.home')}
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenAddModal}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#1E3A8A] hover:bg-blue-800 text-white rounded-lg text-xs font-semibold shadow-sm transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    {t('header.addItem')}
                  </button>
                </div>
              </div>

              {/* Urgent Alerts Banner */}
              <UrgentAlertsBanner
                expiringCount={urgentExpiryCount}
                lowStockCount={lowStockCount}
                activeFilter={alertFilter}
                onFilterChange={(filter) => setAlertFilter(filter)}
              />

              {/* Search + Primary Quick Add Stock Action */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Search className="w-4 h-4 stroke-[1.5px]" />
                  </div>
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t('dashboard.searchPlaceholder') || 'Search items by name, category, batch…'}
                    className="w-full h-10 pl-9 pr-12 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#1E293B] dark:text-white text-xs placeholder:text-[#64748B] dark:placeholder:text-slate-500 outline-none focus:border-[#1E3A8A] dark:focus:border-blue-500 transition-colors"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-xs font-mono text-slate-400 hover:text-[#1E293B] dark:hover:text-white"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(20);
                    setIsQuickAddOpen(true);
                  }}
                  className="h-10 w-full sm:w-auto px-4 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white font-semibold text-xs flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors shrink-0"
                  aria-label="Open Quick Add Stock"
                >
                  <Zap className="w-3.5 h-3.5 fill-white stroke-none" />
                  <span>Quick Add Stock</span>
                </button>
              </div>

              {/* Category Pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {CATEGORIES.map((cat) => {
                  const isSelected = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        triggerHaptic(15);
                        setSelectedCategory(cat);
                      }}
                      className={`h-7 px-3 rounded-md text-xs font-medium whitespace-nowrap transition-colors border shrink-0 ${
                        isSelected
                          ? 'bg-[#1E3A8A] text-white border-[#1E3A8A] dark:bg-blue-700 dark:border-blue-700 shadow-2xs'
                          : 'bg-white dark:bg-slate-850 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      {cat === 'All' ? t('common.all') : t(categoryTranslationKey(cat))}
                    </button>
                  );
                })}
              </div>

              {/* Filter Count & Reset */}
              {(selectedCategory !== 'All' || alertFilter !== 'all' || searchQuery) && (
                <div className="flex items-center justify-between text-xs text-[#64748B] dark:text-slate-400 font-mono px-1">
                  <span>
                    Showing {displayedItems.length} of {items.length} items
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(15);
                      setSelectedCategory('All');
                      setAlertFilter('all');
                      setSearchQuery('');
                    }}
                    className="text-[#1E3A8A] dark:text-blue-400 font-medium hover:underline"
                  >
                    Reset filters
                  </button>
                </div>
              )}

              {/* Item Cards List */}
              {loading ? (
                <div className="py-12 text-center space-y-2">
                  <RefreshCw className="w-6 h-6 text-slate-400 animate-spin mx-auto stroke-[1.5px]" />
                  <p className="text-xs text-slate-500 font-mono">
                    {t('dashboard.loadingInventory')}
                  </p>
                </div>
              ) : displayedItems.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
                  <PackageOpen className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto stroke-[1.5px]" />
                  <div>
                    <h3 className="text-xs font-semibold text-[#1E293B] dark:text-white">
                      {t('dashboard.noItemsFound')}
                    </h3>
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
                      {t('dashboard.noItemsFoundDesc')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleOpenAddModal}
                    className="h-8 px-3 bg-[#1E3A8A] hover:bg-[#1D4ED8] dark:bg-blue-700 dark:hover:bg-blue-600 text-white text-xs font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors active:scale-[0.98] shadow-2xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('dashboard.addNewItem')}</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {displayedItems.map((item) => (
                    <ItemCard
                      key={item.id}
                      item={item}
                      onAdjustStock={adjustStock}
                      onEdit={handleOpenEditModal}
                      onSelectForDeal={handleDealRedirect}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </main>

        {/* ── Mobile Bottom Navigation ─────────────────────────── */}
        <div className="lg:hidden">
          <MobileBottomNav
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            urgentCount={urgentExpiryCount + lowStockCount}
          />
        </div>
      </div>

      {/* ── Modals ──────────────────────────────────────────────── */}
      <BillingModal
        isOpen={isBillingOpen}
        onClose={() => setIsBillingOpen(false)}
      />

      <AddItemModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSave={handleSaveItem}
        onDelete={deleteItem}
        initialItem={editingItem}
      />

      <QuickAddStockModal
        isOpen={isQuickAddOpen}
        onClose={() => setIsQuickAddOpen(false)}
        items={items}
        store={store}
        currentUser={user}
        onUpdateItem={updateItem}
        onAddItem={addItem}
      />
    </div>
  );
}

// ─── Mobile Bottom Navigation ─────────────────────────────────────────────
function MobileBottomNav({
  activeTab,
  onSelectTab,
  urgentCount,
}: {
  activeTab: 'dashboard' | 'inventory';
  onSelectTab: (tab: 'dashboard' | 'inventory') => void;
  urgentCount: number;
}) {
  const router = useRouter();
  const { t } = useLanguage();

  const navItems = [
    {
      id: 'dashboard' as const,
      label: t('nav.inventory') || 'Overview',
      icon: LayoutDashboard,
      action: () => onSelectTab('dashboard'),
      isActive: activeTab === 'dashboard',
      badge: null as number | null,
    },
    {
      id: 'inventory' as const,
      label: t('dashboard.inventoryLedger') || 'Ledger',
      icon: Package,
      action: () => onSelectTab('inventory'),
      isActive: activeTab === 'inventory',
      badge: urgentCount > 0 ? urgentCount : null,
    },
    {
      id: 'scan' as const,
      label: t('nav.scan') || 'Scan',
      icon: Search,
      action: () => router.push('/scan'),
      isActive: false,
      badge: null,
    },
    {
      id: 'settings' as const,
      label: t('nav.settings') || 'Settings',
      icon: Layers,
      action: () => router.push('/settings'),
      isActive: false,
      badge: null,
    },
  ];

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-50 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-[env(safe-area-inset-bottom)]"
      role="navigation"
      aria-label="Bottom Navigation"
    >
      <div className="max-w-md mx-auto grid grid-cols-4 px-2 py-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                triggerHaptic(15);
                item.action();
              }}
              className={`flex flex-col items-center justify-center min-h-[48px] rounded-lg transition-colors relative select-none ${
                item.isActive
                  ? 'text-[#1E3A8A] dark:text-blue-400 font-semibold'
                  : 'text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300'
              }`}
            >
              <div className="relative">
                <Icon className="w-4 h-4 stroke-[1.5px]" />
                {item.badge && (
                  <span className="absolute -top-1 -right-2 min-w-[14px] h-[14px] bg-rose-600 text-white text-[9px] font-mono rounded-full flex items-center justify-center px-0.5">
                    {item.badge}
                  </span>
                )}
              </div>
              <span className="text-[10px] mt-1 truncate">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
