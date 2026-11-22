'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  PurchaseReturn,
  PurchaseReturnInput,
  PurchaseReturnLineItemInput,
  PurchaseReturnStatus,
} from '@/lib/types';
import { PurchaseReturnService } from '@/lib/purchase-return-service';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

interface PurchaseReturnContextType {
  returns: PurchaseReturn[];
  loading: boolean;
  refreshReturns: () => Promise<void>;
  generateReturnNumber: () => string;
  addReturn: (
    returnInput: PurchaseReturnInput,
    items: PurchaseReturnLineItemInput[],
    adjustStock?: boolean
  ) => Promise<PurchaseReturn>;
  updateReturnStatus: (
    id: string,
    status: PurchaseReturnStatus
  ) => Promise<PurchaseReturn>;
  deleteReturn: (id: string) => Promise<void>;
  getReturnsForSupplier: (supplierId: string) => PurchaseReturn[];
  getReturnsForPo: (poId: string) => PurchaseReturn[];
  totalReturnsValue: number;
  pendingReturnsCount: number;
}

const PurchaseReturnContext = createContext<PurchaseReturnContextType | undefined>(
  undefined
);

export function PurchaseReturnProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { currentStore, user } = useAuth();
  const toast = useToast();
  const [returns, setReturns] = useState<PurchaseReturn[]>([]);
  const [loading, setLoading] = useState(true);

  const refreshReturns = useCallback(async () => {
    if (!currentStore?.id) return;
    try {
      const data = await PurchaseReturnService.getReturns(currentStore.id);
      setReturns(data);
    } catch (err) {
      console.error('Failed to load purchase returns:', err);
      setReturns(PurchaseReturnService.getLocalReturns(currentStore.id));
    } finally {
      setLoading(false);
    }
  }, [currentStore?.id]);

  useEffect(() => {
    refreshReturns();
  }, [refreshReturns]);

  const generateReturnNumber = useCallback(() => {
    return PurchaseReturnService.generateReturnNumber(returns);
  }, [returns]);

  const addReturn = useCallback(
    async (
      returnInput: PurchaseReturnInput,
      items: PurchaseReturnLineItemInput[],
      adjustStock: boolean = true
    ): Promise<PurchaseReturn> => {
      try {
        const created = await PurchaseReturnService.createReturn(
          {
            ...returnInput,
            created_by: user?.id,
          },
          items,
          adjustStock
        );
        setReturns((prev) => [created, ...prev]);
        toast?.success?.(
          `Return ${created.return_number} recorded (₹${created.total_amount.toFixed(2)})`
        );
        return created;
      } catch (err: any) {
        console.error('Failed to add return:', err);
        toast?.error?.(err.message || 'Failed to record return');
        throw err;
      }
    },
    [user?.id, toast]
  );

  const updateReturnStatus = useCallback(
    async (id: string, status: PurchaseReturnStatus): Promise<PurchaseReturn> => {
      if (!currentStore?.id) throw new Error('Store context missing');
      try {
        const updated = await PurchaseReturnService.updateReturnStatus(
          id,
          status,
          currentStore.id
        );
        setReturns((prev) =>
          prev.map((r) => (r.id === id ? updated : r))
        );
        toast?.success?.(`Return status updated to ${status}`);
        return updated;
      } catch (err: any) {
        console.error('Failed to update return status:', err);
        toast?.error?.(err.message || 'Failed to update return status');
        throw err;
      }
    },
    [currentStore?.id, toast]
  );

  const deleteReturn = useCallback(
    async (id: string): Promise<void> => {
      if (!currentStore?.id) return;
      try {
        await PurchaseReturnService.deleteReturn(id, currentStore.id);
        setReturns((prev) => prev.filter((r) => r.id !== id));
        toast?.success?.('Return deleted');
      } catch (err: any) {
        console.error('Failed to delete return:', err);
        toast?.error?.(err.message || 'Failed to delete return');
        throw err;
      }
    },
    [currentStore?.id, toast]
  );

  const getReturnsForSupplier = useCallback(
    (supplierId: string): PurchaseReturn[] => {
      return returns.filter((r) => r.supplier_id === supplierId);
    },
    [returns]
  );

  const getReturnsForPo = useCallback(
    (poId: string): PurchaseReturn[] => {
      return returns.filter((r) => r.po_id === poId);
    },
    [returns]
  );

  const { totalReturnsValue, pendingReturnsCount } = useMemo(() => {
    let tot = 0;
    let pending = 0;

    for (const r of returns) {
      tot += Number(r.total_amount) || 0;
      if (r.status === 'pending') {
        pending++;
      }
    }

    return {
      totalReturnsValue: tot,
      pendingReturnsCount: pending,
    };
  }, [returns]);

  const value = useMemo(
    () => ({
      returns,
      loading,
      refreshReturns,
      generateReturnNumber,
      addReturn,
      updateReturnStatus,
      deleteReturn,
      getReturnsForSupplier,
      getReturnsForPo,
      totalReturnsValue,
      pendingReturnsCount,
    }),
    [
      returns,
      loading,
      refreshReturns,
      generateReturnNumber,
      addReturn,
      updateReturnStatus,
      deleteReturn,
      getReturnsForSupplier,
      getReturnsForPo,
      totalReturnsValue,
      pendingReturnsCount,
    ]
  );

  return (
    <PurchaseReturnContext.Provider value={value}>
      {children}
    </PurchaseReturnContext.Provider>
  );
}

export function usePurchaseReturns(): PurchaseReturnContextType {
  const context = useContext(PurchaseReturnContext);
  if (!context) {
    throw new Error(
      'usePurchaseReturns must be used within a PurchaseReturnProvider'
    );
  }
  return context;
}
