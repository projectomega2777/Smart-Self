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
  PurchaseOrder,
  PurchaseOrderLineItem,
  PurchaseOrderLineItemInput,
  PurchaseOrderStatus,
} from '@/lib/types';
import { PurchaseOrderService } from '@/lib/purchase-order-service';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

interface PurchaseOrderContextType {
  orders: PurchaseOrder[];
  loading: boolean;
  refreshOrders: () => Promise<void>;
  generatePoNumber: () => string;
  addOrder: (
    order: Omit<PurchaseOrder, 'id' | 'created_at' | 'updated_at' | 'items'> & {
      id?: string;
    },
    items: PurchaseOrderLineItemInput[]
  ) => Promise<PurchaseOrder>;
  updateOrder: (
    order: PurchaseOrder,
    items?: PurchaseOrderLineItemInput[]
  ) => Promise<PurchaseOrder>;
  updateStatus: (
    orderId: string,
    status: PurchaseOrderStatus
  ) => Promise<PurchaseOrder | null>;
  deleteOrder: (id: string) => Promise<void>;
}

const PurchaseOrderContext = createContext<PurchaseOrderContextType | undefined>(
  undefined
);

export function PurchaseOrderProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { currentStore } = useAuth();
  const toast = useToast();
  const [allOrders, setAllOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);

  const refreshOrders = useCallback(async () => {
    try {
      const data = await PurchaseOrderService.getOrders(currentStore.id);
      setAllOrders(data);
    } catch (err) {
      console.error('Failed to load purchase orders:', err);
      setAllOrders(PurchaseOrderService.getLocalOrders(currentStore.id));
      toast.error('Failed to load purchase orders');
    } finally {
      setLoading(false);
    }
  }, [currentStore.id, toast]);

  useEffect(() => {
    setLoading(true);
    refreshOrders();
  }, [refreshOrders]);

  const orders = useMemo(
    () => allOrders.filter((o) => o.store_id === currentStore.id),
    [allOrders, currentStore.id]
  );

  const generatePoNumber = useCallback(() => {
    return PurchaseOrderService.generatePoNumber(orders);
  }, [orders]);

  const addOrder = useCallback(
    async (
      order: Omit<PurchaseOrder, 'id' | 'created_at' | 'updated_at' | 'items'> & {
        id?: string;
      },
      items: PurchaseOrderLineItemInput[]
    ) => {
      const created = await PurchaseOrderService.addOrder(order, items);
      setAllOrders((prev) => [created, ...prev]);

      const isDraft = created.status === 'draft';
      toast.success(
        isDraft ? 'Purchase order saved as draft' : 'Purchase order submitted',
        {
          messageKey: `Order ${created.po_number} ${isDraft ? 'saved as draft' : 'submitted successfully'}`,
          params: { poNumber: created.po_number },
        }
      );
      return created;
    },
    [toast]
  );

  const updateOrder = useCallback(
    async (
      order: PurchaseOrder,
      items?: PurchaseOrderLineItemInput[]
    ) => {
      const saved = await PurchaseOrderService.updateOrder(order, items);
      setAllOrders((prev) =>
        prev.map((o) => (o.id === saved.id ? saved : o))
      );
      toast.success('Purchase order updated', {
        messageKey: `Order ${saved.po_number} updated`,
        params: { poNumber: saved.po_number },
      });
      return saved;
    },
    [toast]
  );

  const updateStatus = useCallback(
    async (orderId: string, status: PurchaseOrderStatus) => {
      const updated = await PurchaseOrderService.updateStatus(orderId, status);
      if (updated) {
        setAllOrders((prev) =>
          prev.map((o) => (o.id === updated.id ? updated : o))
        );
        toast.info(`Order status updated to ${status}`, {
          messageKey: `Order ${updated.po_number} marked as ${status}`,
          params: { poNumber: updated.po_number, status },
        });
      }
      return updated;
    },
    [toast]
  );

  const deleteOrder = useCallback(
    async (id: string) => {
      const target = allOrders.find((o) => o.id === id);
      setAllOrders((prev) => prev.filter((o) => o.id !== id));
      try {
        await PurchaseOrderService.deleteOrder(id);
        toast.success('Purchase order deleted', {
          messageKey: `Order ${target?.po_number || ''} deleted`,
          params: { poNumber: target?.po_number || '' },
        });
      } catch (err) {
        console.error('Failed to delete purchase order:', err);
        if (target) {
          setAllOrders((prev) => [target, ...prev]);
        }
        toast.error('Failed to delete purchase order');
        throw err;
      }
    },
    [allOrders, toast]
  );

  return (
    <PurchaseOrderContext.Provider
      value={{
        orders,
        loading,
        refreshOrders,
        generatePoNumber,
        addOrder,
        updateOrder,
        updateStatus,
        deleteOrder,
      }}
    >
      {children}
    </PurchaseOrderContext.Provider>
  );
}

export function usePurchaseOrders(): PurchaseOrderContextType {
  const context = useContext(PurchaseOrderContext);
  if (!context) {
    throw new Error(
      'usePurchaseOrders must be used within a PurchaseOrderProvider'
    );
  }
  return context;
}
