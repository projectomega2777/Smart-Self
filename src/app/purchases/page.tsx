'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Truck,
  ArrowLeft,
  Users,
  FileText,
  Receipt,
  RotateCcw,
  BarChart3,
  Plus,
  ArrowRight,
  Package,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { SupplierProvider, useSuppliers } from '@/context/SupplierContext';
import {
  PurchaseOrderProvider,
  usePurchaseOrders,
} from '@/context/PurchaseOrderContext';
import { GrnProvider, useGrn } from '@/context/GrnContext';
import { InvoiceProvider, useInvoices } from '@/context/InvoiceContext';
import {
  PurchaseReturnProvider,
  usePurchaseReturns,
} from '@/context/PurchaseReturnContext';
import { SupplierList } from '@/components/purchases/SupplierList';
import { SupplierFormModal } from '@/components/purchases/SupplierFormModal';
import { SupplierDetailModal } from '@/components/purchases/SupplierDetailModal';
import { PurchaseOrderList } from '@/components/purchases/PurchaseOrderList';
import { PurchaseOrderFormModal } from '@/components/purchases/PurchaseOrderFormModal';
import { PurchaseOrderDetailModal } from '@/components/purchases/PurchaseOrderDetailModal';
import { GoodsReceivedModal } from '@/components/purchases/GoodsReceivedModal';
import { GoodsReceivedListModal } from '@/components/purchases/GoodsReceivedListModal';
import { InvoiceList } from '@/components/purchases/InvoiceList';
import { InvoiceFormModal } from '@/components/purchases/InvoiceFormModal';
import { InvoiceDetailModal } from '@/components/purchases/InvoiceDetailModal';
import { RecordPaymentModal } from '@/components/purchases/RecordPaymentModal';
import { PurchaseReturnList } from '@/components/purchases/PurchaseReturnList';
import { PurchaseReturnFormModal } from '@/components/purchases/PurchaseReturnFormModal';
import { PurchaseReturnDetailModal } from '@/components/purchases/PurchaseReturnDetailModal';
import { PurchasesOverview } from '@/components/purchases/PurchasesOverview';
import { formatCurrency } from '@/lib/currency';
import { SupplierPoGeneratorModal } from '@/components/portal/SupplierPoGeneratorModal';
import { useInventory } from '@/context/InventoryContext';
import {
  GoodsReceivedNote,
  GRNLineItemInput,
  PurchaseInvoice,
  PurchaseInvoiceInput,
  PurchaseOrder,
  PurchaseOrderLineItem,
  PurchaseOrderLineItemInput,
  PurchaseOrderStatus,
  PurchasePaymentInput,
  PurchaseReturn,
  PurchaseReturnInput,
  PurchaseReturnLineItemInput,
  PurchaseReturnStatus,
  Supplier,
} from '@/lib/types';
import { triggerHaptic } from '@/lib/utils';

type PurchasesTab = 'overview' | 'orders' | 'suppliers' | 'invoices' | 'returns';

function PurchasesContent() {
  const { currentStore, user } = useAuth();
  const { t } = useLanguage();
  const { items: inventoryItems, refreshItems } = useInventory();
  const {
    suppliers,
    loading: suppliersLoading,
    addSupplier,
    updateSupplier,
    deleteSupplier,
  } = useSuppliers();

  const {
    orders,
    loading: ordersLoading,
    addOrder,
    updateOrder,
    updateStatus,
    deleteOrder,
    generatePoNumber,
    refreshOrders,
  } = usePurchaseOrders();

  const {
    grns,
    getGrnsForPo,
    recordGoodsReceived,
  } = useGrn();

  const {
    invoices,
    loading: invoicesLoading,
    totalInvoiced,
    totalPaid,
    totalOutstanding,
    addInvoice,
    updateInvoice,
    deleteInvoice,
    recordPayment,
    deletePayment,
    getOutstandingForSupplier,
  } = useInvoices();

  const {
    returns,
    loading: returnsLoading,
    totalReturnsValue,
    generateReturnNumber,
    addReturn,
    updateReturnStatus,
    deleteReturn,
  } = usePurchaseReturns();

  const [activeTab, setActiveTab] = useState<PurchasesTab>('orders');

  // Supplier Modals State
  const [isSupplierFormOpen, setIsSupplierFormOpen] = useState(false);
  const [isSupplierDetailOpen, setIsSupplierDetailOpen] = useState(false);
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);

  // PO Modals State
  const [isPoFormOpen, setIsPoFormOpen] = useState(false);
  const [isPoDetailOpen, setIsPoDetailOpen] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<PurchaseOrder | null>(null);
  const [editingOrder, setEditingOrder] = useState<PurchaseOrder | null>(null);

  // Goods Received (GRN) Modals State
  const [isGrnModalOpen, setIsGrnModalOpen] = useState(false);
  const [isGrnListOpen, setIsGrnListOpen] = useState(false);
  const [receivingOrder, setReceivingOrder] = useState<PurchaseOrder | null>(null);

  // Invoice & Payment Modals State
  const [isInvoiceFormOpen, setIsInvoiceFormOpen] = useState(false);
  const [isInvoiceDetailOpen, setIsInvoiceDetailOpen] = useState(false);
  const [isRecordPaymentOpen, setIsRecordPaymentOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<PurchaseInvoice | null>(null);
  const [editingInvoice, setEditingInvoice] = useState<PurchaseInvoice | null>(null);
  const [invoicePrefillPo, setInvoicePrefillPo] = useState<PurchaseOrder | null>(null);
  const [paymentInvoice, setPaymentInvoice] = useState<PurchaseInvoice | null>(null);

  // Purchase Return Modals State
  const [isReturnFormOpen, setIsReturnFormOpen] = useState(false);
  const [isReturnDetailOpen, setIsReturnDetailOpen] = useState(false);
  const [selectedReturn, setSelectedReturn] = useState<PurchaseReturn | null>(null);
  const [returnPrefillPo, setReturnPrefillPo] = useState<PurchaseOrder | null>(null);

  // Legacy WhatsApp modal
  const [isLegacyPoModalOpen, setIsLegacyPoModalOpen] = useState(false);

  const canManage =
    !user || user.role === 'owner' || user.role === 'manager';

  // ─── Supplier Handlers ─────────────────────────────────────────────────────

  const handleOpenAddSupplier = () => {
    setEditingSupplier(null);
    setIsSupplierFormOpen(true);
  };

  const handleOpenEditSupplier = (supplier: Supplier) => {
    setEditingSupplier(supplier);
    setIsSupplierDetailOpen(false);
    setIsSupplierFormOpen(true);
  };

  const handleSelectSupplier = (supplier: Supplier) => {
    setSelectedSupplier(supplier);
    setIsSupplierDetailOpen(true);
  };

  const handleSaveSupplier = async (
    data: Partial<Supplier> & { name: string }
  ) => {
    if (editingSupplier) {
      await updateSupplier({ ...editingSupplier, ...data } as Supplier);
    } else {
      await addSupplier(data);
    }
  };

  const handleCreatePoForSupplier = (supplier: Supplier) => {
    setIsSupplierDetailOpen(false);
    setSelectedSupplier(supplier);
    setEditingOrder(null);
    setIsPoFormOpen(true);
  };

  // ─── Purchase Order Handlers ───────────────────────────────────────────────

  const handleOpenAddPo = () => {
    setEditingOrder(null);
    setIsPoFormOpen(true);
  };

  const handleOpenEditPo = (order: PurchaseOrder) => {
    setEditingOrder(order);
    setIsPoDetailOpen(false);
    setIsPoFormOpen(true);
  };

  const handleSelectOrder = (order: PurchaseOrder) => {
    setSelectedOrder(order);
    setIsPoDetailOpen(true);
  };

  const handleSavePo = async (
    orderData: Omit<PurchaseOrder, 'id' | 'created_at' | 'updated_at' | 'items'> & {
      id?: string;
    },
    itemsData: PurchaseOrderLineItemInput[]
  ) => {
    if (editingOrder) {
      await updateOrder({ ...editingOrder, ...orderData } as PurchaseOrder, itemsData);
    } else {
      await addOrder(orderData, itemsData);
    }
  };

  const handleSendWhatsAppPo = (order: PurchaseOrder) => {
    const supplier =
      order.supplier || suppliers.find((s) => s.id === order.supplier_id);

    let msg = `📦 *PURCHASE ORDER: ${order.po_number}*\n`;
    msg += `🏢 *From:* ${currentStore.name.toUpperCase()} (${currentStore.branch_name || 'Main Counter'})\n`;
    msg += `📍 *Delivery Address:* ${currentStore.address || 'Store Address'}\n`;
    if (order.expected_delivery_date) {
      msg += `📅 *Expected Delivery:* ${order.expected_delivery_date}\n`;
    }
    msg += `\n*REQUIRED ITEMS:*\n`;

    (order.items || []).forEach((item, idx) => {
      msg += `${idx + 1}. *${item.product_name}* — ${item.quantity} ${item.unit} @ ${formatCurrency(item.unit_price)}\n`;
    });

    msg += `\n💰 *Total Estimated Value:* ${formatCurrency(Number(order.total_amount))}\n`;
    if (order.delivery_notes) {
      msg += `📝 *Instructions:* ${order.delivery_notes}\n`;
    }
    msg += `\nPlease confirm order receipt. Thank you!`;

    const phone = supplier?.phone?.replace(/[^0-9]/g, '');
    const url = phone
      ? `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  // ─── Goods Received (GRN) Handlers ────────────────────────────────────────

  const handleOpenReceiveGoods = (order: PurchaseOrder) => {
    setReceivingOrder(order);
    setIsPoDetailOpen(false);
    setIsGrnModalOpen(true);
  };

  const handleOpenViewGrns = (order: PurchaseOrder) => {
    setReceivingOrder(order);
    setIsGrnListOpen(true);
  };

  const handleConfirmGrn = async (
    po: PurchaseOrder,
    items: GRNLineItemInput[],
    notes?: string
  ) => {
    const result = await recordGoodsReceived(po, items, notes);
    await refreshOrders();
    await refreshItems();
    if (selectedOrder && selectedOrder.id === po.id) {
      setSelectedOrder(result.updatedPo);
    }
  };

  // ─── Invoice & Payment Handlers ───────────────────────────────────────────

  const handleOpenAddInvoice = (supplier?: Supplier, po?: PurchaseOrder) => {
    setEditingInvoice(null);
    setInvoicePrefillPo(po || null);
    if (supplier) {
      setSelectedSupplier(supplier);
    }
    setIsInvoiceFormOpen(true);
  };

  const handleOpenEditInvoice = (invoice: PurchaseInvoice) => {
    setEditingInvoice(invoice);
    setInvoicePrefillPo(null);
    setIsInvoiceDetailOpen(false);
    setIsInvoiceFormOpen(true);
  };

  const handleSelectInvoice = (invoice: PurchaseInvoice) => {
    setSelectedInvoice(invoice);
    setIsInvoiceDetailOpen(true);
  };

  const handleOpenRecordPayment = (invoice: PurchaseInvoice) => {
    setPaymentInvoice(invoice);
    setIsRecordPaymentOpen(true);
  };

  const handleSaveInvoice = async (data: PurchaseInvoiceInput) => {
    if (editingInvoice) {
      await updateInvoice({ ...editingInvoice, ...data } as PurchaseInvoice);
    } else {
      await addInvoice(data);
    }
  };

  const handleConfirmPayment = async (data: PurchasePaymentInput) => {
    const result = await recordPayment(data);
    if (selectedInvoice && selectedInvoice.id === result.updatedInvoice.id) {
      setSelectedInvoice(result.updatedInvoice);
    }
  };

  // ─── Purchase Return Handlers ─────────────────────────────────────────────

  const handleOpenAddReturn = (supplier?: Supplier, po?: PurchaseOrder) => {
    setReturnPrefillPo(po || null);
    if (supplier) setSelectedSupplier(supplier);
    setIsReturnFormOpen(true);
  };

  const handleSelectReturn = (r: PurchaseReturn) => {
    setSelectedReturn(r);
    setIsReturnDetailOpen(true);
  };

  const handleSaveReturn = async (
    returnInput: PurchaseReturnInput,
    items: PurchaseReturnLineItemInput[],
    adjustStock: boolean
  ) => {
    await addReturn(returnInput, items, adjustStock);
    if (adjustStock) {
      await refreshItems();
    }
  };

  // ─── Tabs Configuration ────────────────────────────────────────────────────

  const tabs = [
    {
      id: 'overview' as const,
      label: 'Overview',
      icon: BarChart3,
      count: undefined,
    },
    {
      id: 'orders' as const,
      label: 'Purchase Orders',
      icon: FileText,
      count: orders.length,
    },
    {
      id: 'suppliers' as const,
      label: 'Suppliers',
      icon: Users,
      count: suppliers.length,
    },
    {
      id: 'invoices' as const,
      label: 'Invoices & Payments',
      icon: Receipt,
      count: invoices.length,
    },
    {
      id: 'returns' as const,
      label: 'Returns',
      icon: RotateCcw,
      count: returns.length,
    },
  ];

  const activeSupplierCount = suppliers.filter((s) => s.is_active).length;
  const pendingOrdersCount = orders.filter(
    (o) => o.status === 'submitted' || o.status === 'partially_received'
  ).length;
  const totalPurchasesVolume = orders
    .filter((o) => o.status !== 'cancelled')
    .reduce((sum, o) => sum + Number(o.total_amount), 0);

  return (
    <div className="min-h-screen bg-[#F8FAF9] dark:bg-slate-900 text-[#1E293B] dark:text-white pb-20">
      {/* Top Header */}
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3.5 sticky top-0 z-30 shadow-2xs">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              onClick={() => triggerHaptic(15)}
              className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-center text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white transition-colors shadow-2xs"
              title="Back to Dashboard"
            >
              <ArrowLeft className="w-4 h-4 stroke-[2px]" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-100 dark:border-emerald-800/50 text-[#14532D] dark:text-emerald-400 flex items-center justify-center font-bold">
                  <Truck className="w-4 h-4" />
                </span>
                <h1 className="text-base sm:text-lg font-bold text-[#1E293B] dark:text-white tracking-tight">
                  Purchases Management
                </h1>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#64748B] dark:text-slate-400 border border-slate-200 dark:border-slate-700 hidden sm:inline">
                  {currentStore.branch_name || currentStore.branch_code || 'Main Counter'}
                </span>
              </div>
              <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
                Suppliers, purchase orders, goods receipts, invoices and returns
              </p>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 flex-wrap">
            {canManage && (
              <>
                <button
                  type="button"
                  onClick={handleOpenAddSupplier}
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#1E293B] dark:text-slate-200 font-semibold text-xs flex items-center gap-1.5 shadow-2xs transition-colors"
                >
                  <Users className="w-3.5 h-3.5 text-[#14532D]" />
                  <span>+ Supplier</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenAddPo}
                  className="h-8 px-3.5 rounded-lg bg-[#14532D] hover:bg-[#166534] text-white font-semibold text-xs flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5px]" />
                  <span>New Purchase Order</span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="max-w-7xl mx-auto p-4 sm:p-6 space-y-4">
        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 bg-white dark:bg-slate-800 p-1 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs overflow-x-auto no-scrollbar">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  triggerHaptic(15);
                  setActiveTab(tab.id);
                }}
                className={`h-9 px-3.5 rounded-lg text-xs font-medium flex items-center gap-2 shrink-0 transition-colors ${
                  isActive
                    ? 'bg-[#14532D] text-white font-semibold shadow-2xs'
                    : 'text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700/60'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 stroke-[1.75px] ${
                    isActive ? 'text-white' : 'text-slate-400'
                  }`}
                />
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 dark:bg-slate-700 text-[#64748B] dark:text-slate-300'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* ─── Orders Tab ─── */}
        {activeTab === 'orders' && (
          <PurchaseOrderList
            orders={orders}
            suppliers={suppliers}
            loading={ordersLoading}
            onAdd={handleOpenAddPo}
            onSelect={handleSelectOrder}
            onEdit={handleOpenEditPo}
            onSendWhatsApp={handleSendWhatsAppPo}
            onReceiveGoods={handleOpenReceiveGoods}
          />
        )}

        {/* ─── Suppliers Tab ─── */}
        {activeTab === 'suppliers' && (
          <SupplierList
            suppliers={suppliers}
            loading={suppliersLoading}
            onAdd={handleOpenAddSupplier}
            onSelect={handleSelectSupplier}
            onEdit={handleOpenEditSupplier}
          />
        )}

        {/* ─── Overview Tab ─── */}
        {activeTab === 'overview' && (
          <PurchasesOverview
            orders={orders}
            suppliers={suppliers}
            invoices={invoices}
            returns={returns}
            grns={grns}
            totalPurchasesVolume={totalPurchasesVolume}
            totalOutstanding={totalOutstanding}
            totalReturnsValue={totalReturnsValue}
            onTabChange={(tab) => setActiveTab(tab)}
            onAddPo={handleOpenAddPo}
            onAddSupplier={handleOpenAddSupplier}
            onAddInvoice={() => handleOpenAddInvoice()}
            onAddReturn={() => handleOpenAddReturn()}
            onSelectOrder={handleSelectOrder}
            onSelectInvoice={handleSelectInvoice}
            onSelectReturn={handleSelectReturn}
            onSelectSupplier={handleSelectSupplier}
          />
        )}

        {/* ─── Invoices Tab ─── */}
        {activeTab === 'invoices' && (
          <InvoiceList
            invoices={invoices}
            suppliers={suppliers}
            loading={invoicesLoading}
            onAdd={() => handleOpenAddInvoice()}
            onSelect={handleSelectInvoice}
            onEdit={handleOpenEditInvoice}
            onRecordPayment={handleOpenRecordPayment}
          />
        )}

        {/* ─── Returns Tab ─── */}
        {activeTab === 'returns' && (
          <PurchaseReturnList
            returns={returns}
            suppliers={suppliers}
            loading={returnsLoading}
            onAdd={() => handleOpenAddReturn()}
            onSelect={handleSelectReturn}
          />
        )}
      </main>

      {/* ─── Supplier Modals ─── */}
      <SupplierFormModal
        isOpen={isSupplierFormOpen}
        onClose={() => setIsSupplierFormOpen(false)}
        onSave={handleSaveSupplier}
        initialSupplier={editingSupplier}
      />

      <SupplierDetailModal
        isOpen={isSupplierDetailOpen}
        onClose={() => setIsSupplierDetailOpen(false)}
        supplier={selectedSupplier}
        outstandingBalance={
          selectedSupplier
            ? getOutstandingForSupplier(selectedSupplier.id)
            : 0
        }
        onEdit={handleOpenEditSupplier}
        onDelete={deleteSupplier}
        onCreatePo={handleCreatePoForSupplier}
        onCreateInvoice={(supplier) => handleOpenAddInvoice(supplier)}
        onCreateReturn={(supplier) => handleOpenAddReturn(supplier)}
      />

      {/* ─── Purchase Order Modals ─── */}
      <PurchaseOrderFormModal
        isOpen={isPoFormOpen}
        onClose={() => setIsPoFormOpen(false)}
        onSave={handleSavePo}
        suppliers={suppliers}
        inventoryItems={inventoryItems}
        suggestedPoNumber={generatePoNumber()}
        initialOrder={editingOrder}
        storeId={currentStore.id}
      />

      <PurchaseOrderDetailModal
        isOpen={isPoDetailOpen}
        onClose={() => setIsPoDetailOpen(false)}
        order={selectedOrder}
        supplier={
          selectedOrder
            ? suppliers.find((s) => s.id === selectedOrder.supplier_id)
            : undefined
        }
        store={currentStore}
        grnCount={selectedOrder ? getGrnsForPo(selectedOrder.id).length : 0}
        onEdit={handleOpenEditPo}
        onStatusChange={async (orderId, newStatus) => {
          await updateStatus(orderId, newStatus);
          if (selectedOrder && selectedOrder.id === orderId) {
            setSelectedOrder({ ...selectedOrder, status: newStatus });
          }
        }}
        onDelete={async (orderId) => {
          await deleteOrder(orderId);
          setIsPoDetailOpen(false);
        }}
        onOpenReceiveGoods={handleOpenReceiveGoods}
        onOpenViewGrns={handleOpenViewGrns}
        onCreateInvoice={(po) => handleOpenAddInvoice(undefined, po)}
        onOpenReturnGoods={(po) => handleOpenAddReturn(undefined, po)}
      />

      {/* ─── Goods Received (GRN) Modals ─── */}
      <GoodsReceivedModal
        isOpen={isGrnModalOpen}
        onClose={() => setIsGrnModalOpen(false)}
        order={receivingOrder}
        supplier={
          receivingOrder
            ? suppliers.find((s) => s.id === receivingOrder.supplier_id)
            : undefined
        }
        onConfirm={handleConfirmGrn}
      />

      <GoodsReceivedListModal
        isOpen={isGrnListOpen}
        onClose={() => setIsGrnListOpen(false)}
        order={receivingOrder}
        grns={receivingOrder ? getGrnsForPo(receivingOrder.id) : []}
      />

      {/* ─── Invoice & Payment Modals ─── */}
      <InvoiceFormModal
        isOpen={isInvoiceFormOpen}
        onClose={() => {
          setIsInvoiceFormOpen(false);
          setInvoicePrefillPo(null);
        }}
        onSave={handleSaveInvoice}
        suppliers={suppliers}
        purchaseOrders={orders}
        initialInvoice={editingInvoice}
        initialPo={invoicePrefillPo}
        storeId={currentStore.id}
      />

      <InvoiceDetailModal
        isOpen={isInvoiceDetailOpen}
        onClose={() => setIsInvoiceDetailOpen(false)}
        invoice={selectedInvoice}
        supplier={
          selectedInvoice
            ? suppliers.find((s) => s.id === selectedInvoice.supplier_id)
            : undefined
        }
        store={currentStore}
        onEdit={handleOpenEditInvoice}
        onDelete={async (id) => {
          await deleteInvoice(id);
          setIsInvoiceDetailOpen(false);
        }}
        onOpenRecordPayment={handleOpenRecordPayment}
        onDeletePayment={async (paymentId, invoiceId) => {
          await deletePayment(paymentId, invoiceId);
          if (selectedInvoice && selectedInvoice.id === invoiceId) {
            const updated = invoices.find((inv) => inv.id === invoiceId);
            if (updated) setSelectedInvoice(updated);
          }
        }}
      />

      <RecordPaymentModal
        isOpen={isRecordPaymentOpen}
        onClose={() => setIsRecordPaymentOpen(false)}
        invoice={paymentInvoice}
        supplier={
          paymentInvoice
            ? suppliers.find((s) => s.id === paymentInvoice.supplier_id)
            : undefined
        }
        onRecordPayment={handleConfirmPayment}
      />

      {/* ─── Purchase Return Modals ─── */}
      <PurchaseReturnFormModal
        isOpen={isReturnFormOpen}
        onClose={() => {
          setIsReturnFormOpen(false);
          setReturnPrefillPo(null);
        }}
        onSave={handleSaveReturn}
        suppliers={suppliers}
        inventoryItems={inventoryItems}
        purchaseOrders={orders}
        suggestedReturnNumber={generateReturnNumber()}
        initialPo={returnPrefillPo}
        storeId={currentStore.id}
      />

      <PurchaseReturnDetailModal
        isOpen={isReturnDetailOpen}
        onClose={() => setIsReturnDetailOpen(false)}
        returnRecord={selectedReturn}
        supplier={
          selectedReturn
            ? suppliers.find((s) => s.id === selectedReturn.supplier_id)
            : undefined
        }
        store={currentStore}
        onStatusChange={async (id, status) => {
          const updated = await updateReturnStatus(id, status);
          if (selectedReturn && selectedReturn.id === id) {
            setSelectedReturn(updated);
          }
        }}
        onDelete={async (id) => {
          await deleteReturn(id);
          setIsReturnDetailOpen(false);
        }}
      />

      {/* Legacy WhatsApp PO Modal (fallback) */}
      <SupplierPoGeneratorModal
        isOpen={isLegacyPoModalOpen}
        onClose={() => setIsLegacyPoModalOpen(false)}
        items={inventoryItems}
        store={currentStore}
      />
    </div>
  );
}

export default function PurchasesPage() {
  return (
    <SupplierProvider>
      <PurchaseOrderProvider>
        <GrnProvider>
          <InvoiceProvider>
            <PurchaseReturnProvider>
              <PurchasesContent />
            </PurchaseReturnProvider>
          </InvoiceProvider>
        </GrnProvider>
      </PurchaseOrderProvider>
    </SupplierProvider>
  );
}
