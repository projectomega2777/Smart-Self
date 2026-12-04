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
              className="text-emerald-800 dark:text-emerald-400 font-semibold hover:underline flex items-center gap-1"
            >
              <span>{t('nav.posBilling') || 'Store Dashboard'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            {canManageMembers && (
              <Link
                href="/members"
                className="text-emerald-800 dark:text-emerald-400 font-semibold hover:underline flex items-center gap-1"
              >
                <span>{t('members.title')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
        </div>

        {/* View Scope Switcher: Active Branch vs All Branches */}
        <div className="flex items-center gap-2 bg-white dark:bg-slate-800 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              setViewScope('branch');
            }}
            className={`h-8 px-3 rounded-md text-xs font-medium transition-colors ${
              viewScope === 'branch'
                ? 'bg-emerald-700 text-white font-semibold shadow-2xs'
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
                ? 'bg-emerald-700 text-white font-semibold shadow-2xs'
                : 'text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white'
            }`}
          >
            All Branches ({allItems.length})
          </button>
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
