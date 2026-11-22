'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { Supplier } from '@/lib/types';
import { SupplierService } from '@/lib/supplier-service';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

interface SupplierContextType {
  suppliers: Supplier[];
  loading: boolean;
  refreshSuppliers: () => Promise<void>;
  addSupplier: (
    input: Partial<Supplier> & { name: string }
  ) => Promise<Supplier>;
  updateSupplier: (supplier: Supplier) => Promise<Supplier>;
  deleteSupplier: (id: string) => Promise<void>;
}

const SupplierContext = createContext<SupplierContextType | undefined>(
  undefined
);

export function SupplierProvider({ children }: { children: React.ReactNode }) {
  const { currentStore } = useAuth();
  const toast = useToast();
  const [allSuppliers, setAllSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);

  const refreshSuppliers = useCallback(async () => {
    try {
      const fetched = await SupplierService.getSuppliers(currentStore.id);
      setAllSuppliers(fetched);
    } catch (err) {
      console.error('Failed to load suppliers:', err);
      setAllSuppliers(
        SupplierService.getLocalSuppliers(currentStore.id)
      );
      toast.error('Failed to load suppliers');
    } finally {
      setLoading(false);
    }
  }, [currentStore.id, toast]);

  useEffect(() => {
    setLoading(true);
    refreshSuppliers();
  }, [refreshSuppliers]);

  // Filter by current store
  const suppliers = useMemo(
    () => allSuppliers.filter((s) => s.store_id === currentStore.id),
    [allSuppliers, currentStore.id]
  );

  const addSupplier = useCallback(
    async (input: Partial<Supplier> & { name: string }) => {
      const created = await SupplierService.addSupplier({
        ...input,
        store_id: currentStore.id,
      });
      setAllSuppliers((prev) => [created, ...prev]);
      toast.success('Supplier added', {
        messageKey: 'Supplier added successfully',
        params: { name: created.name },
      });
      return created;
    },
    [currentStore.id, toast]
  );

  const updateSupplier = useCallback(
    async (supplier: Supplier) => {
      const saved = await SupplierService.updateSupplier(supplier);
      setAllSuppliers((prev) =>
        prev.map((s) => (s.id === saved.id ? saved : s))
      );
      toast.success('Supplier updated', {
        messageKey: 'Supplier details updated',
        params: { name: saved.name },
      });
      return saved;
    },
    [toast]
  );

  const deleteSupplier = useCallback(
    async (id: string) => {
      const removed = allSuppliers.find((s) => s.id === id);
      setAllSuppliers((prev) => prev.filter((s) => s.id !== id));
      try {
        await SupplierService.deleteSupplier(id);
        toast.success('Supplier deleted', {
          messageKey: 'Supplier removed from your store',
          params: { name: removed?.name ?? '' },
        });
      } catch (error) {
        console.error('Failed to delete supplier:', error);
        if (removed) {
          setAllSuppliers((prev) => [removed, ...prev]);
        }
        toast.error('Failed to delete supplier');
        throw error;
      }
    },
    [allSuppliers, toast]
  );

  return (
    <SupplierContext.Provider
      value={{
        suppliers,
        loading,
        refreshSuppliers,
        addSupplier,
        updateSupplier,
        deleteSupplier,
      }}
    >
      {children}
    </SupplierContext.Provider>
  );
}

export function useSuppliers(): SupplierContextType {
  const context = useContext(SupplierContext);
  if (!context) {
    throw new Error('useSuppliers must be used within a SupplierProvider');
  }
  return context;
}
