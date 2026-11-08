'use client';

import React, { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Search, Filter, Plus, PackageOpen, Sparkles, RefreshCw } from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { Header } from '@/components/Header';
import { UrgentAlertsBanner } from '@/components/UrgentAlertsBanner';
import { ItemCard } from '@/components/ItemCard';
import { AddItemModal } from '@/components/AddItemModal';
import { CATEGORIES } from '@/lib/sample-data';
import { InventoryItem } from '@/lib/types';
import { calculateDaysUntilExpiry, triggerHaptic } from '@/lib/utils';

export default function DashboardPage() {
  const router = useRouter();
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
    refreshItems,
  } = useInventory();

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  // alertFilter: 'all' | 'expiring' | 'low-stock'
  const [alertFilter, setAlertFilter] = useState<'all' | 'expiring' | 'low-stock'>('all');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);

  // Filtered and Sorted Items
  const displayedItems = useMemo(() => {
    return items.filter((item) => {
      // 1. Search Query filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesName = item.name.toLowerCase().includes(q);
        const matchesCategory = item.category.toLowerCase().includes(q);
        const matchesBatch = item.batch_number?.toLowerCase().includes(q);
        if (!matchesName && !matchesCategory && !matchesBatch) return false;
      }

      // 2. Category filter
      if (selectedCategory !== 'All' && item.category !== selectedCategory) {
        return false;
      }

      // 3. Urgent Alert Banner filter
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

  const handleOpenAddModal = () => {
    setEditingItem(null);
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (item: InventoryItem) => {
    setEditingItem(item);
    setIsModalOpen(true);
  };

  const handleSaveItem = async (itemData: Partial<InventoryItem>) => {
    if (editingItem) {
      await updateItem({ ...editingItem, ...itemData } as InventoryItem);
    } else {
      await addItem({
        ...itemData,
        store_id: store.id,
      } as Omit<InventoryItem, 'id'>);
    }
  };

  const handleDealRedirect = (item: InventoryItem) => {
    router.push(`/deal-generator?preselect=${item.id}`);
  };

  return (
    <div className="space-y-4">
      {/* Sticky Header with Online Status & Quick Add */}
      <Header store={store} onAddItemClick={handleOpenAddModal} />

      <div className="px-3.5 space-y-4">
        {/* Core Requirement 1: Urgent Alerts Banner */}
        <UrgentAlertsBanner
          expiringCount={urgentExpiryCount}
          lowStockCount={lowStockCount}
          activeFilter={alertFilter}
          onFilterChange={(filter) => setAlertFilter(filter)}
        />

        {/* Search Bar - 48px touch target */}
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
            <Search className="w-5 h-5" />
          </div>
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search items by name, category..."
            className="w-full min-h-[48px] pl-11 pr-4 rounded-2xl bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white text-sm font-semibold placeholder:text-slate-400 outline-none focus:border-emerald-600 shadow-sm"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-xs font-bold text-slate-400 hover:text-slate-600"
            >
              Clear
            </button>
          )}
        </div>

        {/* Category Horizontal Pills Filter - 48px Touch Friendly */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar -mx-3.5 px-3.5">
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
                className={`min-h-[42px] px-3.5 rounded-full text-xs font-bold whitespace-nowrap transition-all border shrink-0 active:scale-95 ${
                  isSelected
                    ? 'bg-slate-900 text-white dark:bg-emerald-600 dark:text-white border-transparent shadow-sm'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-300'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {/* Active Filter Indicators */}
        {(selectedCategory !== 'All' || alertFilter !== 'all' || searchQuery) && (
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold px-1">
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
              className="text-emerald-700 dark:text-emerald-400 font-bold hover:underline"
            >
              Reset Filters
            </button>
          </div>
        )}

        {/* Core Requirement 2: Categorized Item Cards */}
        {loading ? (
          <div className="py-12 text-center space-y-2">
            <RefreshCw className="w-8 h-8 text-emerald-600 animate-spin mx-auto" />
            <p className="text-sm font-bold text-slate-600">Loading Kirana inventory...</p>
          </div>
        ) : displayedItems.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-3xl p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
              <PackageOpen className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                No matching items found
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Try searching with another keyword or add a new stock item.
              </p>
            </div>
            <button
              type="button"
              onClick={handleOpenAddModal}
              className="min-h-[48px] px-5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-md inline-flex items-center gap-1.5 active:scale-95"
            >
              <Plus className="w-4 h-4" />
              <span>Add New Item</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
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

      {/* Add / Edit Item Modal */}
      <AddItemModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={handleSaveItem}
        onDelete={deleteItem}
        initialItem={editingItem}
      />
    </div>
  );
}
