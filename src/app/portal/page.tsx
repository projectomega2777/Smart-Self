'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Package,
  Plus,
  FileText,
  ArrowRight,
  ArrowLeft,
  Building2,
  Truck,
  Users,
  Zap,
} from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { isStoreOwner } from '@/lib/member-permissions';
import { ExecutiveMetricsRow } from '@/components/portal/ExecutiveMetricsRow';
import { MasterInventoryGrid } from '@/components/portal/MasterInventoryGrid';
import { SupplierPoGeneratorModal } from '@/components/portal/SupplierPoGeneratorModal';
import { AddItemModal } from '@/components/AddItemModal';
import { QuickAddStockModal } from '@/components/inventory/QuickAddStockModal';
import { InventoryItem } from '@/lib/types';
import { triggerHaptic } from '@/lib/utils';

export default function OwnerPortalPage() {
  const { currentStore, user } = useAuth();
  const { t } = useLanguage();
  const canManageMembers = isStoreOwner(user, currentStore);
  const {
    items,
    allItems,
    loading,
    adjustStock,
    addItem,
    updateItem,
    deleteItem,
    syncPulse,
  } = useInventory();

  const [isPoModalOpen, setIsPoModalOpen] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [viewScope, setViewScope] = useState<'branch' | 'all'>('branch');

  const displayedItems = viewScope === 'branch' ? items : allItems;

  const handleOpenAdd = () => {
    setEditingItem(null);
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (item: InventoryItem) => {
    setEditingItem(item);
    setIsAddModalOpen(true);
  };

  const handleSaveItem = async (itemData: Partial<InventoryItem>) => {
    if (editingItem) {
      await updateItem({ ...editingItem, ...itemData } as InventoryItem);
    } else {
      await addItem({
        ...itemData,
        store_id: currentStore.id,
      } as Omit<InventoryItem, 'id'>);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAF9] dark:bg-slate-900 text-[#1E293B] dark:text-white pb-20">
      {/* Top Main Navigation Bar */}
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3.5 sticky top-0 z-30 shadow-2xs">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              onClick={() => triggerHaptic(15)}
              className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-center text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white transition-colors shadow-2xs"
              title="Back to Dashboard"
            >
              <ArrowLeft className="w-4 h-4 stroke-[2px]" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-emerald-50 border border-emerald-100 text-[#14532D] flex items-center justify-center font-bold">
                  <Package className="w-4 h-4" />
                </span>
                <h1 className="text-base sm:text-lg font-bold text-[#1E293B] dark:text-white tracking-tight">
                  Inventory Management
                </h1>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#64748B] dark:text-slate-400 border border-slate-200 dark:border-slate-700 hidden sm:inline">
                  {currentStore.branch_name || currentStore.branch_code || 'Main Counter'}
                </span>
              </div>
              <p className="text-xs text-[#64748B] mt-0.5">
                Master stock ledger, pricing, margins and purchase orders
              </p>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* View Scope Switcher: Active Branch vs All Branches */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(15);
                  setViewScope('branch');
                }}
                className={`h-8 px-3 rounded-md text-xs font-medium transition-colors ${
                  viewScope === 'branch'
                    ? 'bg-white dark:bg-slate-700 text-[#14532D] dark:text-emerald-400 font-semibold shadow-2xs'
                    : 'text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white'
                }`}
              >
                {currentStore.branch_name || 'Active Branch'}
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(15);
                  setViewScope('all');
                }}
                className={`h-8 px-3 rounded-md text-xs font-medium transition-colors ${
                  viewScope === 'all'
                    ? 'bg-white dark:bg-slate-700 text-[#14532D] dark:text-emerald-400 font-semibold shadow-2xs'
                    : 'text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white'
                }`}
              >
                All Branches ({allItems.length})
              </button>
            </div>

            {/* Member Management Link (primary store owner only) */}
            {canManageMembers && (
              <Link
                href="/members"
                onClick={() => triggerHaptic(15)}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#1E293B] dark:text-slate-200 font-semibold text-xs flex items-center gap-1.5 shadow-2xs transition-colors"
              >
                <Users className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
                <span className="hidden md:inline">{t('members.title')}</span>
                <span className="md:hidden">{t('dashboard.navMembers')}</span>
              </Link>
            )}

            {/* Purchases & Suppliers Link */}
            <Link
              href="/purchases"
              onClick={() => triggerHaptic(15)}
              className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#1E293B] dark:text-slate-200 font-semibold text-xs flex items-center gap-1.5 shadow-2xs transition-colors"
            >
              <Truck className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
              <span>Purchases & Suppliers</span>
            </Link>

            {/* PO Generator Trigger Button */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                setIsPoModalOpen(true);
              }}
              className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#1E293B] dark:text-slate-200 font-semibold text-xs flex items-center gap-1.5 shadow-2xs transition-colors"
            >
              <FileText className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
              <span>Purchase Order</span>
            </button>

            {/* Quick Add Stock Trigger */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                setIsQuickAddOpen(true);
              }}
              className="h-8 px-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-[#14532D] dark:text-emerald-300 font-semibold text-xs flex items-center gap-1.5 shadow-2xs transition-colors"
            >
              <Zap className="w-3.5 h-3.5 fill-emerald-600 dark:fill-emerald-400 stroke-none" />
              <span>Quick Add Stock</span>
            </button>

            {/* + Add Item Button */}
            <button
              type="button"
              onClick={handleOpenAdd}
              className="h-8 px-3.5 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white font-semibold text-xs flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5px]" />
              <span>Add Stock Item</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="max-w-7xl mx-auto p-4 sm:p-6 space-y-4">
        {/* Real-time Sync Status Notification Banner */}
        <div
          className={`rounded-xl p-3 border flex items-center justify-between text-xs transition-all ${
            syncPulse
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-[#64748B] dark:text-slate-400'
          }`}
        >
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
            <span className="font-medium text-[#1E293B] dark:text-slate-200">
              {syncPulse ? (
                <strong className="text-emerald-800 dark:text-emerald-300">
                  ⚡ Stock updated and synchronized across devices!
                </strong>
              ) : (
                <span>
                  Real-time synchronization active for{' '}
                  <strong className="text-[#1E293B] dark:text-white">
                    {currentStore.name || 'Store'}
                  </strong>
                  .
                </span>
              )}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="text-[#14532D] dark:text-emerald-400 font-semibold hover:underline flex items-center gap-1"
            >
              <span>Store Dashboard</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        {/* 1. Executive Metrics Row */}
        <ExecutiveMetricsRow items={displayedItems} />

        {/* 2. Master Inventory Grid */}
        <MasterInventoryGrid
          items={displayedItems}
          loading={loading}
          onAdjustStock={adjustStock}
          onEditItem={handleOpenEdit}
          onDeleteItem={deleteItem}
          onAddToPo={() => {
            setIsPoModalOpen(true);
          }}
          onOpenAddModal={handleOpenAdd}
        />
      </main>

      {/* Supplier PO Generator Modal */}
      <SupplierPoGeneratorModal
        isOpen={isPoModalOpen}
        onClose={() => setIsPoModalOpen(false)}
        items={displayedItems}
        store={currentStore}
      />

      {/* Add / Edit Item Modal */}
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
        store={currentStore}
        currentUser={user}
        onUpdateItem={updateItem}
        onAddItem={addItem}
      />
    </div>
  );
}
