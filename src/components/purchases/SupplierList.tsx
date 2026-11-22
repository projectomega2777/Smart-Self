'use client';

import React, { useState, useMemo } from 'react';
import {
  Search,
  Plus,
  Phone,
  Mail,
  MapPin,
  ChevronRight,
  Users,
  Package,
  ToggleLeft,
  ToggleRight,
} from 'lucide-react';
import { Supplier } from '@/lib/types';
import { useAuth } from '@/context/AuthContext';
import { triggerHaptic } from '@/lib/utils';

interface SupplierListProps {
  suppliers: Supplier[];
  loading: boolean;
  onAdd: () => void;
  onSelect: (supplier: Supplier) => void;
  onEdit: (supplier: Supplier) => void;
}

export function SupplierList({
  suppliers,
  loading,
  onAdd,
  onSelect,
  onEdit,
}: SupplierListProps) {
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  const canManage =
    !user || user.role === 'owner' || user.role === 'manager';

  const filtered = useMemo(() => {
    let list = suppliers;
    if (!showInactive) {
      list = list.filter((s) => s.is_active);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.contact_person?.toLowerCase().includes(q) ||
          s.phone?.includes(q) ||
          s.email?.toLowerCase().includes(q) ||
          s.categories.some((c) => c.toLowerCase().includes(q))
      );
    }
    return list;
  }, [suppliers, searchQuery, showInactive]);

  const activeCount = suppliers.filter((s) => s.is_active).length;
  const inactiveCount = suppliers.length - activeCount;

  if (loading) {
    return (
      <div className="space-y-3">
        {[...Array(4)].map((_, i) => (
          <div
            key={i}
            className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4 animate-pulse"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-slate-100" />
              <div className="flex-1 space-y-2">
                <div className="h-4 bg-slate-100 rounded w-1/3" />
                <div className="h-3 bg-slate-100 rounded w-1/2" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search suppliers by name, phone, category..."
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors"
          />
        </div>

        <div className="flex items-center gap-3">
          {inactiveCount > 0 && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                setShowInactive(!showInactive);
              }}
              className={`h-9 px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                showInactive
                  ? 'bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-600 text-[#1E293B] dark:text-slate-200'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-[#64748B] dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              {showInactive ? (
                <ToggleRight className="w-4 h-4 text-[#14532D]" />
              ) : (
                <ToggleLeft className="w-4 h-4" />
              )}
              Inactive ({inactiveCount})
            </button>
          )}

          {canManage && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                onAdd();
              }}
              className="h-9 px-3.5 rounded-lg bg-[#14532D] hover:bg-[#166534] text-white font-semibold text-xs flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5px]" />
              <span>Add Supplier</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary Badge */}
      <div className="flex items-center gap-2 text-xs text-[#64748B] dark:text-slate-400">
        <Users className="w-3.5 h-3.5" />
        <span>
          {activeCount} active supplier{activeCount !== 1 ? 's' : ''}
          {searchQuery && ` · ${filtered.length} matching`}
        </span>
      </div>

      {/* Supplier Cards */}
      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-8 text-center">
          <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-700 flex items-center justify-center mx-auto mb-3">
            <Users className="w-6 h-6 text-slate-400" />
          </div>
          <h3 className="text-sm font-semibold text-[#1E293B] dark:text-white mb-1">
            {searchQuery ? 'No suppliers match your search' : 'No suppliers yet'}
          </h3>
          <p className="text-xs text-[#64748B] dark:text-slate-400 mb-4 max-w-sm mx-auto">
            {searchQuery
              ? 'Try adjusting your search terms.'
              : 'Add your distributors and wholesalers to manage purchase orders and track payments.'}
          </p>
          {!searchQuery && canManage && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                onAdd();
              }}
              className="h-9 px-4 rounded-lg bg-[#14532D] hover:bg-[#166534] text-white font-semibold text-xs shadow-2xs active:scale-[0.98] transition-colors"
            >
              <Plus className="w-3.5 h-3.5 inline mr-1.5 stroke-[2.5px]" />
              Add Your First Supplier
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((supplier) => (
            <button
              key={supplier.id}
              type="button"
              onClick={() => {
                triggerHaptic(15);
                onSelect(supplier);
              }}
              className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 p-4 text-left transition-colors group shadow-2xs"
            >
              <div className="flex items-center gap-3">
                {/* Avatar */}
                <div
                  className={`w-10 h-10 rounded-lg flex items-center justify-center text-sm font-bold shrink-0 ${
                    supplier.is_active
                      ? 'bg-emerald-50 dark:bg-emerald-950 text-[#14532D] dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {supplier.name.charAt(0).toUpperCase()}
                </div>

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3
                      className={`text-sm font-semibold truncate ${
                        supplier.is_active
                          ? 'text-[#1E293B] dark:text-white'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {supplier.name}
                    </h3>
                    {!supplier.is_active && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-600 font-medium">
                        Inactive
                      </span>
                    )}
                  </div>

                  {/* Contact row */}
                  <div className="flex items-center gap-3 mt-1 text-xs text-[#64748B] dark:text-slate-400">
                    {supplier.contact_person && (
                      <span className="truncate">{supplier.contact_person}</span>
                    )}
                    {supplier.phone && (
                      <span className="flex items-center gap-1 shrink-0">
                        <Phone className="w-3 h-3" />
                        {supplier.phone}
                      </span>
                    )}
                    {supplier.email && (
                      <span className="flex items-center gap-1 shrink-0 hidden sm:flex">
                        <Mail className="w-3 h-3" />
                        <span className="truncate max-w-[120px]">
                          {supplier.email}
                        </span>
                      </span>
                    )}
                  </div>

                  {/* Categories */}
                  {supplier.categories.length > 0 && (
                    <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                      <Package className="w-3 h-3 text-slate-400 shrink-0" />
                      {supplier.categories.slice(0, 3).map((cat) => (
                        <span
                          key={cat}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-slate-50 dark:bg-slate-700/60 text-[#64748B] dark:text-slate-300 border border-slate-100 dark:border-slate-700"
                        >
                          {cat}
                        </span>
                      ))}
                      {supplier.categories.length > 3 && (
                        <span className="text-[10px] text-slate-400">
                          +{supplier.categories.length - 3} more
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Chevron */}
                <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-slate-500 shrink-0 transition-colors" />
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
