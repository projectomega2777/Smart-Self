'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Laptop,
  Plus,
  FileText,
  ArrowRight,
} from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { ExecutiveMetricsRow } from '@/components/portal/ExecutiveMetricsRow';
import { MasterInventoryGrid } from '@/components/portal/MasterInventoryGrid';
import { SupplierPoGeneratorModal } from '@/components/portal/SupplierPoGeneratorModal';
import { AddItemModal } from '@/components/AddItemModal';
import { InventoryItem } from '@/lib/types';
import { triggerHaptic } from '@/lib/utils';

export default function OwnerPortalPage() {
  const { currentStore } = useAuth();
  const { t } = useLanguage();
  const {
    items,
    allItems,
    adjustStock,
    addItem,
    updateItem,
    deleteItem,
    syncPulse,
  } = useInventory();

  const [isPoModalOpen, setIsPoModalOpen] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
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
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-20">
      {/* Top Main Bar */}
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-3.5">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold">
                <Laptop className="w-4 h-4" />
              </span>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                {t('portal.title')}
              </h1>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('portal.subtitle')}
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2.5 flex-wrap">
            {/* View Scope Switcher: Active Branch vs All Branches */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl border border-slate-300 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setViewScope('branch')}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  viewScope === 'branch'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                {currentStore.branch_name || t('portal.activeBranch')}
              </button>
              <button
                type="button"
                onClick={() => setViewScope('all')}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  viewScope === 'all'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                {t('portal.allBranches', { count: allItems.length })}
              </button>
            </div>

            {/* PO Generator Trigger Button */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                setIsPoModalOpen(true);
              }}
              className="min-h-[42px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-2 shadow-xs active:scale-95 transition-transform"
            >
              <FileText className="w-4 h-4" />
              <span>{t('portal.generatePo')}</span>
            </button>

            {/* + Add Item Button */}
            <button
              type="button"
              onClick={handleOpenAdd}
              className="min-h-[42px] px-3.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 dark:bg-emerald-700 dark:hover:bg-emerald-800 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs active:scale-95 transition-transform"
            >
              <Plus className="w-4 h-4 stroke-[3px]" />
              <span>{t('portal.addStock')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="max-w-7xl mx-auto p-4 sm:p-6 space-y-5">
        {/* Real-time Sync Status Notification Banner */}
        <div
          className={`rounded-xl p-3 border flex items-center justify-between text-xs transition-all ${
            syncPulse
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-500 text-emerald-900 dark:text-emerald-200'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
            <span className="font-semibold">
              {syncPulse ? (
                <strong className="text-emerald-800 dark:text-emerald-300">
                  ⚡ {t('nav.syncedJustNow')}: Stock updated from Mobile Shopkeeper App!
                </strong>
              ) : (
                <span>
                  {t('nav.liveSync')} Active: All stock updates synchronize across devices seamlessly.
                </span>
              )}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="text-emerald-800 dark:text-emerald-400 font-bold hover:underline flex items-center gap-1"
            >
              <span>{t('nav.mobileApp')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        {/* 1. Executive Metrics Row */}
        <ExecutiveMetricsRow items={displayedItems} />

        {/* 2. Master Inventory Grid */}
        <MasterInventoryGrid
          items={displayedItems}
          onAdjustStock={adjustStock}
          onEditItem={handleOpenEdit}
          onDeleteItem={deleteItem}
          onAddToPo={() => {
            setIsPoModalOpen(true);
          }}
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
    </div>
  );
}
