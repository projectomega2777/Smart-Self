'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  FileText,
  Printer,
  MessageCircle,
  Copy,
  Check,
  Plus,
  Trash2,
  ExternalLink,
} from 'lucide-react';
import { InventoryItem, PurchaseOrderItem, Store, Supplier } from '@/lib/types';
import { DISTRIBUTORS } from '@/lib/sample-data';
import { SupplierService } from '@/lib/supplier-service';
import { useLanguage } from '@/context/LanguageContext';
import { triggerHaptic } from '@/lib/utils';
import { formatQuantity } from '@/lib/quantity';

interface SupplierPoGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: InventoryItem[];
  store: Store;
}

export function SupplierPoGeneratorModal({
  isOpen,
  onClose,
  items,
  store,
}: SupplierPoGeneratorModalProps) {
  const { t, formatCurrency } = useLanguage();
  const [selectedDistributorIndex, setSelectedDistributorIndex] = useState(0);
  const [poNumber, setPoNumber] = useState('');
  const [poDate, setPoDate] = useState('');
  const [copied, setCopied] = useState(false);
  const [poItems, setPoItems] = useState<PurchaseOrderItem[]>([]);
  const [deliveryNote, setDeliveryNote] = useState('Urgent delivery requested by tomorrow 8:00 AM');
  const [dbSuppliers, setDbSuppliers] = useState<Supplier[]>([]);

  useEffect(() => {
    if (isOpen) {
      const cached = SupplierService.getLocalSuppliers(store.id).filter(
        (s) => s.is_active
      );
      setDbSuppliers(cached);
      SupplierService.getSuppliers(store.id)
        .then((fetched) => {
          setDbSuppliers(fetched.filter((s) => s.is_active));
        })
        .catch(() => {});
    }
  }, [isOpen, store.id]);

  const distributorList = useMemo(() => {
    if (dbSuppliers.length > 0) {
      return dbSuppliers.map((s) => ({
        name: s.name,
        contactPerson: s.contact_person || '',
        phone: s.phone || '',
        categories: s.categories,
        minOrderValue: 0,
        deliveryDays: s.payment_terms || 'Standard Delivery',
      }));
    }
    return DISTRIBUTORS;
  }, [dbSuppliers]);

  const distributor = distributorList[selectedDistributorIndex] || distributorList[0];

  useEffect(() => {
    if (isOpen) {
      const now = new Date();
      setPoNumber(`PO-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`);
      setPoDate(now.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }));

      // Find all low stock items
      const lowItems = items.filter((it) => it.current_stock <= it.min_stock_threshold);
      const generatedPoItems: PurchaseOrderItem[] = (lowItems.length > 0 ? lowItems : items.slice(0, 4)).map((it) => {
        const suggested = Math.max(1, it.min_stock_threshold * 2 - it.current_stock);
        return {
          itemId: it.id,
          name: it.name,
          category: it.category,
          current_stock: it.current_stock,
          min_threshold: it.min_stock_threshold,
          suggested_qty: suggested,
          order_qty: suggested,
          unit: it.unit,
          unit_cost: it.cost_price,
          total_cost: suggested * it.cost_price,
        };
      });

      setPoItems(generatedPoItems);
    }
  }, [isOpen, items]);

  const updateItemQty = (index: number, newQty: number) => {
    triggerHaptic(15);
    const qty = Math.max(1, newQty);
    setPoItems((prev) =>
      prev.map((item, idx) => {
        if (idx === index) {
          return {
            ...item,
            order_qty: qty,
            total_cost: qty * item.unit_cost,
          };
        }
        return item;
      })
    );
  };

  const removeItem = (index: number) => {
    triggerHaptic(20);
    setPoItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const totalPoAmount = useMemo(() => {
    return poItems.reduce((acc, curr) => acc + curr.total_cost, 0);
  }, [poItems]);

  // WhatsApp formatted PO text
  const whatsappPoText = useMemo(() => {
    let msg = `📦 *${t('po.title').toUpperCase()}: ${poNumber}*\n`;
    msg += `🏢 *From:* ${store.name.toUpperCase()} (${store.branch_name || 'Main'})\n`;
    msg += `📍 *Delivery To:* ${store.address || 'Kirana Store'}\n`;
    msg += `📞 *Store Contact:* ${store.phone}\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━\n`;
    msg += `🏭 *${t('po.distributor')}:* ${distributor.name}\n`;
    msg += `📅 *${t('po.poDate')}:* ${poDate}\n\n`;
    msg += `*ITEMS TO DELIVER:*\n`;

    poItems.forEach((it, idx) => {
      msg += `${idx + 1}. *${it.name}*\n`;
      msg += `   • Quantity: *${it.order_qty} ${it.unit}* @ ${formatCurrency(it.unit_cost)}/${it.unit}\n`;
      msg += `   • Subtotal: ${formatCurrency(it.total_cost)}\n`;
    });

    msg += `━━━━━━━━━━━━━━━━━━━━━\n`;
    msg += `💰 *${t('po.totalAmount')} ${formatCurrency(totalPoAmount)}*\n`;
    msg += `🚚 *Note:* ${deliveryNote}\n\n`;
    msg += `Please confirm receipt and expected delivery. Thank you!`;

    return msg;
  }, [t, poNumber, store, distributor, poDate, poItems, totalPoAmount, deliveryNote, formatCurrency]);

  const whatsappLink = useMemo(() => {
    const cleanPhone = distributor.phone.replace(/[^0-9]/g, '');
    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(whatsappPoText)}`;
  }, [distributor, whatsappPoText]);

  const handleCopyPo = async () => {
    triggerHaptic(25);
    try {
      await navigator.clipboard.writeText(whatsappPoText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const handlePrint = () => {
    triggerHaptic(30);
    window.print();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-slate-900 w-full max-w-4xl rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 flex flex-col max-h-[92vh] overflow-hidden my-auto">
        {/* Modal Top Header */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-800/80">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#14532D] text-white flex items-center justify-center">
              <FileText className="w-5 h-5 stroke-[2.4px]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {t('po.title')}
                </h2>
                <span className="text-xs font-mono font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 px-2 py-0.5 rounded">
                  {poNumber}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                {t('po.subtitle')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 active:scale-95 transition-all"
            >
              <Printer className="w-4 h-4" />
              <span>{t('po.printPo')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
              aria-label={t('common.close')}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Content */}
        <div className="p-4 overflow-y-auto space-y-4 flex-1">
          {/* Wholesaler Config */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/50 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                {t('po.distributor')}
              </label>
              <select
                value={selectedDistributorIndex}
                onChange={(e) => setSelectedDistributorIndex(parseInt(e.target.value))}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white outline-none"
              >
                {distributorList.map((d, idx) => (
                  <option key={d.name} value={idx}>
                    {d.name} {d.phone ? `(${d.phone})` : ''}
                  </option>
                ))}
              </select>
              <div className="text-[11px] text-slate-500 mt-1">
                {distributor.minOrderValue ? `Min Order: ${formatCurrency(distributor.minOrderValue)} • ` : ''}Delivery: {distributor.deliveryDays}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                {t('po.deliveryNote')}
              </label>
              <input
                type="text"
                value={deliveryNote}
                onChange={(e) => setDeliveryNote(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white outline-none"
              />
            </div>
          </div>

          {/* Printable Document Box */}
          <div id="printable-po" className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-slate-900 space-y-3">
            <div className="flex flex-col sm:flex-row justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-bold text-[#14532D] dark:text-emerald-400 uppercase tracking-widest">
                  PURCHASE ORDER
                </span>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {store.name}
                </h3>
                <div className="text-xs text-slate-500">{store.branch_name}</div>
                <div className="text-xs text-slate-500">{store.address}</div>
                <div className="text-xs text-slate-500">Ph: {store.phone}</div>
              </div>

              <div className="text-left sm:text-right">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  {t('po.poNumber')}: <strong>{poNumber}</strong>
                </div>
                <div className="text-xs text-slate-500">{t('po.poDate')}: {poDate}</div>
                <div className="text-xs text-slate-500 mt-1">
                  <strong>Vendor:</strong> {distributor.name}
                </div>
                <div className="text-xs text-slate-500">Ph: {distributor.phone}</div>
              </div>
            </div>

            {/* PO Line Items Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500 uppercase font-bold text-[10px]">
                    <th className="py-2 px-2">#</th>
                    <th className="py-2 px-2">Item Description</th>
                    <th className="py-2 px-2 text-center">Current Stock</th>
                    <th className="py-2 px-2 text-center">Order Qty</th>
                    <th className="py-2 px-2 text-right">Unit Cost</th>
                    <th className="py-2 px-2 text-right">Total (₹)</th>
                    <th className="py-2 px-2 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {poItems.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-400 font-semibold">
                        No shortage items in this PO. Add items manually or adjust thresholds.
                      </td>
                    </tr>
                  ) : (
                    poItems.map((item, idx) => (
                      <tr key={item.itemId}>
                        <td className="py-2.5 px-2 font-mono text-slate-400">{idx + 1}</td>
                        <td className="py-2.5 px-2 font-bold text-slate-900 dark:text-white">
                          <div>{item.name}</div>
                          <span className="text-[10px] text-slate-400 font-normal">
                            {item.category}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-center text-slate-500 font-semibold">
                          {formatQuantity(item.current_stock)} / {item.min_threshold} {item.unit}
                        </td>
                        <td className="py-2.5 px-2 text-center">
                          <input
                            type="number"
                            min="1"
                            value={item.order_qty}
                            onChange={(e) => updateItemQty(idx, parseInt(e.target.value) || 1)}
                            className="w-16 text-center min-h-[36px] font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                          />
                        </td>
                        <td className="py-2.5 px-2 text-right text-slate-600 dark:text-slate-400">
                          {formatCurrency(item.unit_cost)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-bold text-slate-900 dark:text-white">
                          {formatCurrency(item.total_cost)}
                        </td>
                        <td className="py-2.5 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => removeItem(idx)}
                            className="p-1 rounded text-red-500 hover:text-red-700"
                            title="Remove item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Total Row */}
            <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-700 pt-3">
              <span className="text-xs text-slate-500 font-medium">
                {poItems.length} SKUs in this purchase order
              </span>
              <div className="text-right">
                <span className="text-xs text-slate-500 font-bold block">
                  {t('po.totalAmount')}
                </span>
                <span className="text-xl font-bold text-emerald-800 dark:text-emerald-400">
                  {formatCurrency(totalPoAmount)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Bottom Action Bar */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleCopyPo}
            className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5 active:scale-95 transition-all"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-emerald-600" />
                <span>Copied to Clipboard!</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span>{t('po.copyPo')}</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <a
              href={whatsappLink}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => triggerHaptic(30)}
              className="flex-1 sm:flex-none min-h-[48px] px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-xs active:scale-95 transition-all"
            >
              <MessageCircle className="w-4 h-4 fill-current stroke-none" />
              <span>{t('po.sendWhatsApp')}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
