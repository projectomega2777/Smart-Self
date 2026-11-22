'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Package,
  Plus,
  ArrowLeft,
  ArrowRight,
  QrCode,
  FileText,
  Zap,
} from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { ExecutiveMetricsRow } from '@/components/portal/ExecutiveMetricsRow';
import { MasterInventoryGrid } from '@/components/portal/MasterInventoryGrid';
import { AddItemModal } from '@/components/AddItemModal';
import { QuickAddStockModal } from '@/components/inventory/QuickAddStockModal';
import { SupplierPoGeneratorModal } from '@/components/portal/SupplierPoGeneratorModal';
import { InventoryItem } from '@/lib/types';
import { triggerHaptic } from '@/lib/utils';

export default function InventoryPage() {
  const { user, currentStore } = useAuth();
  const { t } = useLanguage();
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
    <div className="min-h-screen bg-[#F8FAF9] dark:bg-slate-950 text-[#1E293B] dark:text-slate-100 pb-20">
      {/* Header */}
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
                <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-100 dark:border-emerald-800 text-[#14532D] dark:text-emerald-400 flex items-center justify-center font-bold">
                  <Package className="w-4 h-4" />
                </span>
                <h1 className="text-base sm:text-lg font-bold text-[#1E293B] dark:text-white tracking-tight">
                  Inventory Management
                </h1>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#64748B] dark:text-slate-400 border border-slate-200 dark:border-slate-700 hidden sm:inline">
                  {currentStore.branch_name || currentStore.branch_code || 'Main Counter'}
                </span>
              </div>
              <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
                Manage stock levels, search barcodes, edit pricing and track expiry
              </p>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 flex-wrap">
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

            <Link
              href="/scan"
              className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#1E293B] dark:text-slate-200 font-semibold text-xs flex items-center gap-1.5 shadow-2xs transition-colors"
            >
              <QrCode className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
              <span>Scan Item</span>
            </Link>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                setIsQuickAddOpen(true);
              }}
              className="h-8 px-3.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-700 text-white font-semibold text-xs flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors"
            >
              <Zap className="w-3.5 h-3.5 fill-white stroke-none" />
              <span>Quick Add Stock</span>
            </button>

            <button
              type="button"
              onClick={handleOpenAdd}
              className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#1E293B] dark:text-slate-200 font-semibold text-xs flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5px]" />
              <span>Add Product</span>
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
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-[#64748B] dark:text-slate-400'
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
          onAddToPo={() => setIsPoModalOpen(true)}
          onOpenAddModal={handleOpenAdd}
        />
      </main>

      {/* Quick Add Stock Modal */}
      <QuickAddStockModal
        isOpen={isQuickAddOpen}
        onClose={() => setIsQuickAddOpen(false)}
        items={displayedItems}
        store={currentStore}
        currentUser={user}
        onUpdateItem={updateItem}
        onAddItem={addItem}
      />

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
    </div>
  );
}
