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
  InvoicePaymentStatus,
  PurchaseInvoice,
  PurchaseInvoiceInput,
  PurchasePayment,
  PurchasePaymentInput,
} from '@/lib/types';
import { InvoicePaymentService } from '@/lib/invoice-payment-service';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

interface InvoiceContextType {
  invoices: PurchaseInvoice[];
  loading: boolean;
  refreshInvoices: () => Promise<void>;
  addInvoice: (invoice: PurchaseInvoiceInput) => Promise<PurchaseInvoice>;
  updateInvoice: (
    invoice: Partial<PurchaseInvoice> & { id: string; store_id: string }
  ) => Promise<PurchaseInvoice>;
  deleteInvoice: (id: string) => Promise<void>;
  recordPayment: (
    payment: PurchasePaymentInput
  ) => Promise<{ payment: PurchasePayment; updatedInvoice: PurchaseInvoice }>;
  deletePayment: (paymentId: string, invoiceId: string) => Promise<void>;
  getInvoicesForSupplier: (supplierId: string) => PurchaseInvoice[];
  getInvoicesForPo: (poId: string) => PurchaseInvoice[];
  getOutstandingForSupplier: (supplierId: string) => number;
  totalOutstanding: number;
  totalInvoiced: number;
  totalPaid: number;
}

const InvoiceContext = createContext<InvoiceContextType | undefined>(undefined);

export function InvoiceProvider({ children }: { children: React.ReactNode }) {
  const { currentStore, user } = useAuth();
  const toast = useToast();
  const [invoices, setInvoices] = useState<PurchaseInvoice[]>([]);
  const [loading, setLoading] = useState(true);

  const refreshInvoices = useCallback(async () => {
    if (!currentStore?.id) return;
    try {
      const data = await InvoicePaymentService.getInvoices(currentStore.id);
      setInvoices(data);
    } catch (err) {
      console.error('Failed to load invoices:', err);
      setInvoices(InvoicePaymentService.getLocalInvoices(currentStore.id));
    } finally {
      setLoading(false);
    }
  }, [currentStore?.id]);

  useEffect(() => {
    refreshInvoices();
  }, [refreshInvoices]);

  const addInvoice = useCallback(
    async (invoiceInput: PurchaseInvoiceInput): Promise<PurchaseInvoice> => {
      try {
        const created = await InvoicePaymentService.createInvoice({
          ...invoiceInput,
          created_by: user?.id,
        });
        setInvoices((prev) => [created, ...prev]);
        toast?.success?.('Invoice recorded successfully');
        return created;
      } catch (err: any) {
        console.error('Failed to add invoice:', err);
        toast?.error?.(err.message || 'Failed to record invoice');
        throw err;
      }
    },
    [user?.id, toast]
  );

  const updateInvoice = useCallback(
    async (
      invoiceInput: Partial<PurchaseInvoice> & { id: string; store_id: string }
    ): Promise<PurchaseInvoice> => {
      try {
        const updated = await InvoicePaymentService.updateInvoice(invoiceInput);
        setInvoices((prev) =>
          prev.map((inv) => (inv.id === updated.id ? updated : inv))
        );
        toast?.success?.('Invoice updated');
        return updated;
      } catch (err: any) {
        console.error('Failed to update invoice:', err);
        toast?.error?.(err.message || 'Failed to update invoice');
        throw err;
      }
    },
    [toast]
  );

  const deleteInvoice = useCallback(
    async (id: string): Promise<void> => {
      if (!currentStore?.id) return;
      try {
        await InvoicePaymentService.deleteInvoice(id, currentStore.id);
        setInvoices((prev) => prev.filter((inv) => inv.id !== id));
        toast?.success?.('Invoice deleted');
      } catch (err: any) {
        console.error('Failed to delete invoice:', err);
        toast?.error?.(err.message || 'Failed to delete invoice');
        throw err;
      }
    },
    [currentStore?.id, toast]
  );

  const recordPayment = useCallback(
    async (
      paymentInput: PurchasePaymentInput
    ): Promise<{ payment: PurchasePayment; updatedInvoice: PurchaseInvoice }> => {
      try {
        const result = await InvoicePaymentService.recordPayment({
          ...paymentInput,
          created_by: user?.id,
        });

        setInvoices((prev) =>
          prev.map((inv) =>
            inv.id === result.updatedInvoice.id ? result.updatedInvoice : inv
          )
        );

        toast?.success?.(
          `Payment of ₹${Number(paymentInput.amount).toFixed(2)} recorded`
        );
        return result;
      } catch (err: any) {
        console.error('Failed to record payment:', err);
        toast?.error?.(err.message || 'Failed to record payment');
        throw err;
      }
    },
    [user?.id, toast]
  );

  const deletePayment = useCallback(
    async (paymentId: string, invoiceId: string): Promise<void> => {
      if (!currentStore?.id) return;
      try {
        const updatedInvoice = await InvoicePaymentService.deletePayment(
          paymentId,
          invoiceId,
          currentStore.id
        );
        setInvoices((prev) =>
          prev.map((inv) => (inv.id === invoiceId ? updatedInvoice : inv))
        );
        toast?.info?.('Payment entry removed');
      } catch (err: any) {
        console.error('Failed to delete payment:', err);
        toast?.error?.(err.message || 'Failed to delete payment');
        throw err;
      }
    },
    [currentStore?.id, toast]
  );

  const getInvoicesForSupplier = useCallback(
    (supplierId: string): PurchaseInvoice[] => {
      return invoices.filter((inv) => inv.supplier_id === supplierId);
    },
    [invoices]
  );

  const getInvoicesForPo = useCallback(
    (poId: string): PurchaseInvoice[] => {
      return invoices.filter((inv) => inv.po_id === poId);
    },
    [invoices]
  );

  const getOutstandingForSupplier = useCallback(
    (supplierId: string): number => {
      return invoices
        .filter((inv) => inv.supplier_id === supplierId && inv.status !== 'paid')
        .reduce((sum, inv) => {
          const balance = Number(inv.total_amount) - Number(inv.amount_paid || 0);
          return sum + Math.max(0, balance);
        }, 0);
    },
    [invoices]
  );

  const { totalOutstanding, totalInvoiced, totalPaid } = useMemo(() => {
    let outstanding = 0;
    let invoiced = 0;
    let paid = 0;

    for (const inv of invoices) {
      const tot = Number(inv.total_amount) || 0;
      const pd = Number(inv.amount_paid) || 0;
      invoiced += tot;
      paid += pd;
      if (inv.status !== 'paid') {
        outstanding += Math.max(0, tot - pd);
      }
    }

    return {
      totalOutstanding: outstanding,
      totalInvoiced: invoiced,
      totalPaid: paid,
    };
  }, [invoices]);

  const value = useMemo(
    () => ({
      invoices,
      loading,
      refreshInvoices,
      addInvoice,
      updateInvoice,
      deleteInvoice,
      recordPayment,
      deletePayment,
      getInvoicesForSupplier,
      getInvoicesForPo,
      getOutstandingForSupplier,
      totalOutstanding,
      totalInvoiced,
      totalPaid,
    }),
    [
      invoices,
      loading,
      refreshInvoices,
      addInvoice,
      updateInvoice,
      deleteInvoice,
      recordPayment,
      deletePayment,
      getInvoicesForSupplier,
      getInvoicesForPo,
      getOutstandingForSupplier,
      totalOutstanding,
      totalInvoiced,
      totalPaid,
    ]
  );

  return (
    <InvoiceContext.Provider value={value}>{children}</InvoiceContext.Provider>
  );
}

export function useInvoices(): InvoiceContextType {
  const context = useContext(InvoiceContext);
  if (!context) {
    throw new Error('useInvoices must be used within an InvoiceProvider');
  }
  return context;
}
