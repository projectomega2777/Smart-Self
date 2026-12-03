import { getSupabase, isSupabaseConfigured } from './supabase';
import {
  InvoicePaymentStatus,
  PurchaseInvoice,
  PurchaseInvoiceInput,
  PurchasePayment,
  PurchasePaymentInput,
  Supplier,
} from './types';
import { createUuid } from './uuid';
import { mutationQueue } from './mutation-queue';
import { fromPaise, sumMoney, toPaise } from './currency';

export class InvoicePaymentService {
  private static getInvoiceKey(storeId: string): string {
    return `smart_self_invoices_${storeId}`;
  }

  private static getPaymentKey(storeId: string): string {
    return `smart_self_payments_${storeId}`;
  }

  // ─── Local Storage Helpers ─────────────────────────────────────────────────

  public static getLocalInvoices(storeId: string): PurchaseInvoice[] {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(this.getInvoiceKey(storeId));
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  public static saveLocalInvoices(
    storeId: string,
    invoices: PurchaseInvoice[]
  ): void {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(this.getInvoiceKey(storeId), JSON.stringify(invoices));
    } catch (err) {
      console.warn('Failed to cache invoices locally:', err);
    }
  }

  public static getLocalPayments(storeId: string): PurchasePayment[] {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(this.getPaymentKey(storeId));
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  public static saveLocalPayments(
    storeId: string,
    payments: PurchasePayment[]
  ): void {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(this.getPaymentKey(storeId), JSON.stringify(payments));
    } catch (err) {
      console.warn('Failed to cache payments locally:', err);
    }
  }

  // ─── Remote Invoices Query ─────────────────────────────────────────────────

  public static async getInvoices(storeId: string): Promise<PurchaseInvoice[]> {
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { data, error } = await supabase
            .from('purchase_invoices')
            .select(`
              *,
              supplier:suppliers(*),
              payments:purchase_payments(*)
            `)
            .eq('store_id', storeId)
            .order('invoice_date', { ascending: false });

          if (!error && Array.isArray(data)) {
            const invoices = data as PurchaseInvoice[];
            this.saveLocalInvoices(storeId, invoices);
            return invoices;
          }
        }
      } catch (err) {
        console.warn('Error fetching invoices from Supabase, using local cache:', err);
      }
    }

    return this.getLocalInvoices(storeId);
  }

  // ─── Create Invoice ────────────────────────────────────────────────────────

  public static async createInvoice(
    input: PurchaseInvoiceInput
  ): Promise<PurchaseInvoice> {
    const id = input.id || createUuid();
    const now = new Date().toISOString();
    const subtotal = fromPaise(toPaise(Number(input.subtotal) || 0));
    const tax_amount = fromPaise(toPaise(Number(input.tax_amount) || 0));
    const total_amount =
      input.total_amount !== undefined && input.total_amount !== null
        ? fromPaise(toPaise(Number(input.total_amount) || 0))
        : sumMoney([subtotal, tax_amount]);

    const newInvoice: PurchaseInvoice = {
      id,
      store_id: input.store_id,
      supplier_id: input.supplier_id,
      po_id: input.po_id || undefined,
      invoice_number: input.invoice_number.trim(),
      invoice_date: input.invoice_date,
      due_date: input.due_date || undefined,
      subtotal,
      tax_amount,
      total_amount,
      status: input.status || 'unpaid',
      amount_paid: Number(input.amount_paid) || 0,
      notes: input.notes?.trim() || undefined,
      created_by: input.created_by,
      created_at: now,
      updated_at: now,
      payments: [],
    };

    // Optimistic Local Save
    const cached = this.getLocalInvoices(input.store_id);
    this.saveLocalInvoices(input.store_id, [newInvoice, ...cached]);

    // Remote Supabase Insert
    const row = {
      id: newInvoice.id,
      store_id: newInvoice.store_id,
      supplier_id: newInvoice.supplier_id,
      po_id: newInvoice.po_id || null,
      invoice_number: newInvoice.invoice_number,
      invoice_date: newInvoice.invoice_date,
      due_date: newInvoice.due_date || null,
      subtotal: newInvoice.subtotal,
      tax_amount: newInvoice.tax_amount,
      total_amount: newInvoice.total_amount,
      status: newInvoice.status,
      amount_paid: newInvoice.amount_paid,
      notes: newInvoice.notes || null,
      created_by: newInvoice.created_by || null,
    };

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { error } = await supabase.from('purchase_invoices').insert(row);

          if (error) {
            console.warn('Failed to create purchase invoice on remote Supabase, enqueuing:', error.message);
            mutationQueue.enqueue('INSERT', 'purchase_invoices', row, newInvoice.id);
          }
        }
      } catch (err) {
        console.warn('Network issue while persisting invoice to Supabase, enqueuing:', err);
        mutationQueue.enqueue('INSERT', 'purchase_invoices', row, newInvoice.id);
      }
    } else {
      mutationQueue.enqueue('INSERT', 'purchase_invoices', row, newInvoice.id);
    }

    return newInvoice;
  }

  // ─── Update Invoice ────────────────────────────────────────────────────────

  public static async updateInvoice(
    invoice: Partial<PurchaseInvoice> & { id: string; store_id: string }
  ): Promise<PurchaseInvoice> {
    const cached = this.getLocalInvoices(invoice.store_id);
    const existingIndex = cached.findIndex((i) => i.id === invoice.id);
    const existing = existingIndex !== -1 ? cached[existingIndex] : null;

    const updated: PurchaseInvoice = {
      ...(existing || ({} as PurchaseInvoice)),
      ...invoice,
      updated_at: new Date().toISOString(),
    };

    if (existingIndex !== -1) {
      cached[existingIndex] = updated;
      this.saveLocalInvoices(invoice.store_id, cached);
    }

    const row = {
      supplier_id: updated.supplier_id,
      po_id: updated.po_id || null,
      invoice_number: updated.invoice_number,
      invoice_date: updated.invoice_date,
      due_date: updated.due_date || null,
      subtotal: updated.subtotal,
      tax_amount: updated.tax_amount,
      total_amount: updated.total_amount,
      status: updated.status,
      amount_paid: updated.amount_paid,
      notes: updated.notes || null,
      updated_at: updated.updated_at,
    };

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { error } = await supabase
            .from('purchase_invoices')
            .update(row)
            .eq('id', invoice.id)
            .eq('store_id', invoice.store_id);

          if (error) {
            console.warn('Failed to update invoice in Supabase, enqueuing:', error.message);
            mutationQueue.enqueue('UPDATE', 'purchase_invoices', row, invoice.id);
          }
        }
      } catch (err) {
        console.warn('Network issue updating invoice in Supabase, enqueuing:', err);
        mutationQueue.enqueue('UPDATE', 'purchase_invoices', row, invoice.id);
      }
    } else {
      mutationQueue.enqueue('UPDATE', 'purchase_invoices', row, invoice.id);
    }

    return updated;
  }

  // ─── Delete Invoice ────────────────────────────────────────────────────────

  public static async deleteInvoice(id: string, storeId: string): Promise<void> {
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          await supabase
            .from('purchase_payments')
            .delete()
            .eq('invoice_id', id)
            .eq('store_id', storeId);

          const { error } = await supabase
            .from('purchase_invoices')
            .delete()
            .eq('id', id)
            .eq('store_id', storeId);

          if (error) {
            console.warn('Failed to delete invoice from Supabase, enqueuing:', error.message);
            mutationQueue.enqueue('DELETE', 'purchase_invoices', {}, id);
          }
        }
      } catch (err) {
        console.warn('Supabase delete error, enqueuing:', err);
        mutationQueue.enqueue('DELETE', 'purchase_invoices', {}, id);
      }
    } else {
      mutationQueue.enqueue('DELETE', 'purchase_invoices', {}, id);
    }

    // Local cleanup
    const cachedInvoices = this.getLocalInvoices(storeId).filter((i) => i.id !== id);
    this.saveLocalInvoices(storeId, cachedInvoices);

    const cachedPayments = this.getLocalPayments(storeId).filter(
      (p) => p.invoice_id !== id
    );
    this.saveLocalPayments(storeId, cachedPayments);
  }

  // ─── Record Payment ────────────────────────────────────────────────────────

  public static async recordPayment(
    input: PurchasePaymentInput
  ): Promise<{ payment: PurchasePayment; updatedInvoice: PurchaseInvoice }> {
    const paymentId = input.id || createUuid();
    const now = new Date().toISOString();
    const rawAmount = Number(input.amount);

    if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
      throw new Error('Payment amount must be greater than zero');
    }

    const amountPaise = toPaise(rawAmount);
    const amount = fromPaise(amountPaise);

    // Validate remaining balance in integer paise to prevent float drift & overpayment
    const cachedInvoices = this.getLocalInvoices(input.store_id);
    const invoiceIndex = cachedInvoices.findIndex((i) => i.id === input.invoice_id);

    if (invoiceIndex !== -1) {
      const existingInv = cachedInvoices[invoiceIndex];
      const remainingBalancePaise = Math.max(
        0,
        toPaise(Number(existingInv.total_amount || 0)) -
          toPaise(Number(existingInv.amount_paid || 0))
      );

      if (amountPaise > remainingBalancePaise) {
        const remainingBalance = fromPaise(remainingBalancePaise);
        throw new Error(
          `Payment amount (₹${amount.toFixed(2)}) exceeds remaining invoice balance (₹${remainingBalance.toFixed(2)})`
        );
      }
    }

    const newPayment: PurchasePayment = {
      id: paymentId,
      store_id: input.store_id,
      invoice_id: input.invoice_id,
      amount,
      payment_method: input.payment_method,
      payment_date: input.payment_date,
      reference: input.reference?.trim() || undefined,
      notes: input.notes?.trim() || undefined,
      created_by: input.created_by,
      created_at: now,
    };

    // Optimistic Payments Cache
    const cachedPayments = this.getLocalPayments(input.store_id);
    this.saveLocalPayments(input.store_id, [newPayment, ...cachedPayments]);

    // Recalculate Invoice Balance
    let updatedInvoice: PurchaseInvoice;

    if (invoiceIndex !== -1) {
      const inv = cachedInvoices[invoiceIndex];
      const newAmountPaidPaise =
        toPaise(Number(inv.amount_paid || 0)) + amountPaise;
      const newAmountPaid = fromPaise(newAmountPaidPaise);
      const totalAmountPaise = toPaise(Number(inv.total_amount || 0));

      let newStatus: InvoicePaymentStatus = 'unpaid';
      if (newAmountPaidPaise >= totalAmountPaise) {
        newStatus = 'paid';
      } else if (newAmountPaidPaise > 0) {
        newStatus = 'partially_paid';
      }

      updatedInvoice = {
        ...inv,
        amount_paid: newAmountPaid,
        status: newStatus,
        updated_at: now,
        payments: [...(inv.payments || []), newPayment],
      };

      cachedInvoices[invoiceIndex] = updatedInvoice;
      this.saveLocalInvoices(input.store_id, cachedInvoices);
    } else {
      updatedInvoice = {
        id: input.invoice_id,
        store_id: input.store_id,
        supplier_id: '',
        invoice_number: '',
        invoice_date: input.payment_date,
        subtotal: amount,
        tax_amount: 0,
        total_amount: amount,
        status: 'paid',
        amount_paid: amount,
        created_at: now,
        updated_at: now,
        payments: [newPayment],
      };
    }

    // Remote Insert Payment & Update Invoice Status
    const paymentRow = {
      id: newPayment.id,
      store_id: newPayment.store_id,
      invoice_id: newPayment.invoice_id,
      amount: newPayment.amount,
      payment_method: newPayment.payment_method,
      payment_date: newPayment.payment_date,
      reference: newPayment.reference || null,
      notes: newPayment.notes || null,
      created_by: newPayment.created_by || null,
    };

    const invoiceUpdateRow = {
      amount_paid: updatedInvoice.amount_paid,
      status: updatedInvoice.status,
      updated_at: updatedInvoice.updated_at,
    };

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { error: paymentError } = await supabase
            .from('purchase_payments')
            .insert(paymentRow);

          if (paymentError) {
            console.warn('Failed to insert payment into Supabase, enqueuing:', paymentError.message);
            mutationQueue.enqueue('INSERT', 'purchase_payments', paymentRow, newPayment.id);
          }

          const { error: invoiceError } = await supabase
            .from('purchase_invoices')
            .update(invoiceUpdateRow)
            .eq('id', input.invoice_id)
            .eq('store_id', input.store_id);

          if (invoiceError) {
            console.warn('Failed to update invoice status in Supabase, enqueuing:', invoiceError.message);
            mutationQueue.enqueue('UPDATE', 'purchase_invoices', invoiceUpdateRow, input.invoice_id);
          }
        }
      } catch (err) {
        console.warn('Network issue recording payment to Supabase, enqueuing:', err);
        mutationQueue.enqueue('INSERT', 'purchase_payments', paymentRow, newPayment.id);
        mutationQueue.enqueue('UPDATE', 'purchase_invoices', invoiceUpdateRow, input.invoice_id);
      }
    } else {
      mutationQueue.enqueue('INSERT', 'purchase_payments', paymentRow, newPayment.id);
      mutationQueue.enqueue('UPDATE', 'purchase_invoices', invoiceUpdateRow, input.invoice_id);
    }

    return { payment: newPayment, updatedInvoice };
  }

  // ─── Delete Payment ────────────────────────────────────────────────────────

  public static async deletePayment(
    paymentId: string,
    invoiceId: string,
    storeId: string
  ): Promise<PurchaseInvoice> {
    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { error } = await supabase
            .from('purchase_payments')
            .delete()
            .eq('id', paymentId)
            .eq('store_id', storeId);

          if (error) {
            console.warn('Failed to delete payment from Supabase, enqueuing:', error.message);
            mutationQueue.enqueue('DELETE', 'purchase_payments', {}, paymentId);
          }
        }
      } catch (err) {
        console.warn('Failed to delete payment from Supabase, enqueuing:', err);
        mutationQueue.enqueue('DELETE', 'purchase_payments', {}, paymentId);
      }
    } else {
      mutationQueue.enqueue('DELETE', 'purchase_payments', {}, paymentId);
    }

    // Local payment cleanup
    const remainingPayments = this.getLocalPayments(storeId).filter(
      (p) => p.id !== paymentId
    );
    this.saveLocalPayments(storeId, remainingPayments);

    // Recalculate invoice amount_paid
    const invoicePayments = remainingPayments.filter(
      (p) => p.invoice_id === invoiceId
    );
    const newAmountPaid = sumMoney(
      invoicePayments.map((p) => Number(p.amount) || 0)
    );
    const newAmountPaidPaise = toPaise(newAmountPaid);

    const cachedInvoices = this.getLocalInvoices(storeId);
    const invoiceIndex = cachedInvoices.findIndex((i) => i.id === invoiceId);

    if (invoiceIndex === -1) {
      throw new Error('Invoice not found in local cache');
    }

    const inv = cachedInvoices[invoiceIndex];
    const totalAmountPaise = toPaise(Number(inv.total_amount || 0));

    let newStatus: InvoicePaymentStatus = 'unpaid';
    if (newAmountPaidPaise >= totalAmountPaise) {
      newStatus = 'paid';
    } else if (newAmountPaidPaise > 0) {
      newStatus = 'partially_paid';
    }

    const updatedInvoice: PurchaseInvoice = {
      ...inv,
      amount_paid: newAmountPaid,
      status: newStatus,
      updated_at: new Date().toISOString(),
      payments: invoicePayments,
    };

    cachedInvoices[invoiceIndex] = updatedInvoice;
    this.saveLocalInvoices(storeId, cachedInvoices);

    const invoiceUpdateRow = {
      amount_paid: updatedInvoice.amount_paid,
      status: updatedInvoice.status,
      updated_at: updatedInvoice.updated_at,
    };

    if (isSupabaseConfigured) {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { error } = await supabase
            .from('purchase_invoices')
            .update(invoiceUpdateRow)
            .eq('id', invoiceId)
            .eq('store_id', storeId);

          if (error) {
            console.warn('Failed to update invoice in Supabase on payment delete, enqueuing:', error.message);
            mutationQueue.enqueue('UPDATE', 'purchase_invoices', invoiceUpdateRow, invoiceId);
          }
        }
      } catch (err) {
        console.warn('Failed to update invoice in Supabase, enqueuing:', err);
        mutationQueue.enqueue('UPDATE', 'purchase_invoices', invoiceUpdateRow, invoiceId);
      }
    } else {
      mutationQueue.enqueue('UPDATE', 'purchase_invoices', invoiceUpdateRow, invoiceId);
    }

    return updatedInvoice;
  }
}
