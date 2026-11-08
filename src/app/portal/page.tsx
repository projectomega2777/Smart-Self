'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Laptop,
  Plus,
  FileText,
  Smartphone,
  RefreshCw,
  Zap,
  Store,
  Layers,
  ArrowRight,
  TrendingUp,
} from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { useAuth } from '@/context/AuthContext';
import { ExecutiveMetricsRow } from '@/components/portal/ExecutiveMetricsRow';
import { MasterInventoryGrid } from '@/components/portal/MasterInventoryGrid';
import { SupplierPoGeneratorModal } from '@/components/portal/SupplierPoGeneratorModal';
import { AddItemModal } from '@/components/AddItemModal';
import { InventoryItem } from '@/lib/types';
import { triggerHaptic } from '@/lib/utils';

export default function OwnerPortalPage() {
  const { currentStore } = useAuth();
  const {
    items,
    allItems,
    loading,
    adjustStock,
    addItem,
    updateItem,
    deleteItem,
    syncPulse,
    lastSyncTime,
    refreshItems,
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
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Top Main Bar */}
      <header className="bg-white dark:bg-slate-900 border-b-2 border-slate-200 dark:border-slate-800 px-4 py-4">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold">
                <Laptop className="w-4 h-4" />
              </span>
              <h1 className="text-xl font-black text-slate-900 dark:text-white tracking-tight">
                KiranaAssist Owner Executive Portal
              </h1>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Enterprise Dashboard: Executive Metrics, Expiry Risk Analysis &amp; Wholesale Purchasing
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2.5 flex-wrap">
            {/* View Scope Switcher: Active Branch vs All Branches */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-300 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setViewScope('branch')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  viewScope === 'branch'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                {currentStore.branch_name || 'Active Branch'}
              </button>
              <button
                type="button"
                onClick={() => setViewScope('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  viewScope === 'all'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                All Branches ({allItems.length} SKUs)
              </button>
            </div>

            {/* PO Generator Trigger Button */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                setIsPoModalOpen(true);
              }}
              className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-2 shadow-md active:scale-95 transition-transform"
            >
              <FileText className="w-4 h-4" />
              <span>Generate Wholesale PO</span>
            </button>

            {/* + Add Item Button */}
            <button
              type="button"
              onClick={handleOpenAdd}
              className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-md active:scale-95 transition-transform"
            >
              <Plus className="w-4 h-4 stroke-[3px]" />
              <span>Add Stock Item</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="max-w-7xl mx-auto p-4 sm:p-6 space-y-5">
        {/* Real-time Sync Status Notification Banner */}
        <div
          className={`rounded-2xl p-3 border-2 flex items-center justify-between text-xs transition-all ${
            syncPulse
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-500 text-emerald-900 dark:text-emerald-200 shadow-md ring-2 ring-emerald-300'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <span className="relative flex h-3 w-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-600"></span>
            </span>
            <span className="font-bold">
              {syncPulse ? (
                <strong className="text-emerald-700 dark:text-emerald-300">
                  ⚡ Real-time Event Received: Stock updated from Mobile Shopkeeper App just now!
                </strong>
              ) : (
                <span>
                  Real-time Cross-Device Sync Active: Any changes made on the mobile floor app or OCR scanner reflect here with zero lag.
                </span>
              )}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="text-emerald-700 dark:text-emerald-400 font-bold hover:underline flex items-center gap-1"
            >
              <span>Test on Mobile App</span>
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
          onAddToPo={(item) => {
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
