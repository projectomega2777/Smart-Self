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
  GoodsReceivedNote,
  GRNLineItemInput,
  PurchaseOrder,
  StockMovement,
} from '@/lib/types';
import { GrnService } from '@/lib/grn-service';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

interface GrnContextType {
  grns: GoodsReceivedNote[];
  stockMovements: StockMovement[];
  loading: boolean;
  refreshGrns: () => Promise<void>;
  refreshMovements: () => Promise<void>;
  getGrnsForPo: (poId: string) => GoodsReceivedNote[];
  recordGoodsReceived: (
    po: PurchaseOrder,
    items: GRNLineItemInput[],
    notes?: string
  ) => Promise<{ grn: GoodsReceivedNote; updatedPo: PurchaseOrder }>;
}

const GrnContext = createContext<GrnContextType | undefined>(undefined);

export function GrnProvider({ children }: { children: React.ReactNode }) {
  const { currentStore, user } = useAuth();
  const toast = useToast();
  const [allGrns, setAllGrns] = useState<GoodsReceivedNote[]>([]);
  const [allMovements, setAllMovements] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState(true);

  const refreshGrns = useCallback(async () => {
    try {
      const data = await GrnService.getGrns(currentStore.id);
      setAllGrns(data);
    } catch (err) {
      console.error('Failed to load GRNs:', err);
      setAllGrns(GrnService.getLocalGrns(currentStore.id));
    } finally {
      setLoading(false);
    }
  }, [currentStore.id]);

  const refreshMovements = useCallback(async () => {
    try {
      const data = await GrnService.getStockMovements(currentStore.id);
      setAllMovements(data);
    } catch (err) {
      console.error('Failed to load stock movements:', err);
    }
  }, [currentStore.id]);

  useEffect(() => {
    setLoading(true);
    refreshGrns();
    refreshMovements();
  }, [refreshGrns, refreshMovements]);

  const grns = useMemo(
    () => allGrns.filter((g) => g.store_id === currentStore.id),
    [allGrns, currentStore.id]
  );

  const stockMovements = useMemo(
    () => allMovements.filter((m) => m.store_id === currentStore.id),
    [allMovements, currentStore.id]
  );

  const getGrnsForPo = useCallback(
    (poId: string) => {
      return grns.filter((g) => g.po_id === poId);
    },
    [grns]
  );

  const recordGoodsReceived = useCallback(
    async (
      po: PurchaseOrder,
      items: GRNLineItemInput[],
      notes?: string
    ) => {
      const result = await GrnService.recordGoodsReceived(
        currentStore.id,
        po,
        items,
        notes,
        user?.id
      );

      setAllGrns((prev) => [result.grn, ...prev]);
      await refreshMovements();

      const isCompleted = result.updatedPo.status === 'completed';
      toast.success(
        isCompleted
          ? `Goods received: Order ${po.po_number} completed!`
          : `Partial delivery recorded (${result.grn.grn_number})`,
        {
          messageKey: `Stock updated for ${items.length} items`,
          params: { grnNumber: result.grn.grn_number },
        }
      );

      return result;
    },
    [currentStore.id, user?.id, refreshMovements, toast]
  );

  return (
    <GrnContext.Provider
      value={{
        grns,
        stockMovements,
        loading,
        refreshGrns,
        refreshMovements,
        getGrnsForPo,
        recordGoodsReceived,
      }}
    >
      {children}
    </GrnContext.Provider>
  );
}

export function useGrn(): GrnContextType {
  const context = useContext(GrnContext);
  if (!context) {
    throw new Error('useGrn must be used within a GrnProvider');
  }
  return context;
}
