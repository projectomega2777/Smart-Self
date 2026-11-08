'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  FileText,
  Printer,
  MessageCircle,
  Copy,
  Check,
  Send,
  Plus,
  Trash2,
  Building,
  Calendar,
  Sparkles,
  ExternalLink,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { InventoryItem, PurchaseOrderItem, Store } from '@/lib/types';
import { DISTRIBUTORS } from '@/lib/sample-data';
import { formatCurrency, triggerHaptic } from '@/lib/utils';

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
  const [selectedDistributorIndex, setSelectedDistributorIndex] = useState(0);
  const [poNumber, setPoNumber] = useState('');
  const [poDate, setPoDate] = useState('');
  const [copied, setCopied] = useState(false);
  const [poItems, setPoItems] = useState<PurchaseOrderItem[]>([]);
  const [deliveryNote, setDeliveryNote] = useState('Urgent delivery requested by tomorrow 8:00 AM');

  const distributor = DISTRIBUTORS[selectedDistributorIndex] || DISTRIBUTORS[0];

  // Auto-generate PO when modal opens
  useEffect(() => {
    if (isOpen) {
      const now = new Date();
      setPoNumber(`PO-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`);
      setPoDate(now.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }));

      // Find all low stock items (current_stock <= min_stock_threshold)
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
    let msg = `📦 *PURCHASE ORDER: ${poNumber}*\n`;
    msg += `🏢 *From:* ${store.name.toUpperCase()} (${store.branch_name || 'Main'})\n`;
    msg += `📍 *Delivery To:* ${store.address || 'Kirana Store'}\n`;
    msg += `📞 *Store Contact:* ${store.phone}\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━\n`;
    msg += `🏭 *To Wholesaler:* ${distributor.name}\n`;
    msg += `📅 *Date:* ${poDate}\n\n`;
    msg += `*ITEMS TO DELIVER:*\n`;

    poItems.forEach((it, idx) => {
      msg += `${idx + 1}. *${it.name}*\n`;
      msg += `   • Quantity: *${it.order_qty} ${it.unit}* @ ₹${it.unit_cost}/${it.unit}\n`;
      msg += `   • Subtotal: ₹${it.total_cost}\n`;
    });

    msg += `━━━━━━━━━━━━━━━━━━━━━\n`;
    msg += `💰 *TOTAL ESTIMATED VALUE: ₹${totalPoAmount}*\n`;
    msg += `🚚 *Note:* ${deliveryNote}\n\n`;
    msg += `Please confirm receipt and expected delivery vehicle dispatch. Thank you!`;

    return msg;
  }, [poNumber, store, distributor, poDate, poItems, totalPoAmount, deliveryNote]);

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
      try {
        confetti({ particleCount: 40, spread: 60 });
      } catch {}
    } catch {}
  };

  const handlePrint = () => {
    triggerHaptic(30);
    window.print();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 w-full max-w-4xl rounded-3xl shadow-2xl border-2 border-slate-200 dark:border-slate-800 flex flex-col max-h-[92vh] overflow-hidden my-auto">
        {/* Modal Top Header */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-800/80">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center">
              <FileText className="w-5 h-5 stroke-[2.4px]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black text-slate-900 dark:text-white">
                  Supplier Purchase Order Generator
                </h2>
                <span className="text-xs font-mono font-bold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 px-2 py-0.5 rounded">
                  {poNumber}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                ऑटोमैटिक रीऑर्डर ऑर्डर बनाएं और होलसेलर को भेजें
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5"
            >
              <Printer className="w-4 h-4" />
              <span>Print / PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Scrollable Content */}
        <div className="p-4 overflow-y-auto space-y-4 flex-1">
          {/* Top Config Row: Select Wholesaler & Note */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/50 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                Select Wholesale Distributor (सप्लायर चुनें)
              </label>
              <select
                value={selectedDistributorIndex}
                onChange={(e) => setSelectedDistributorIndex(parseInt(e.target.value))}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white outline-none"
              >
                {DISTRIBUTORS.map((d, idx) => (
                  <option key={d.name} value={idx}>
                    {d.name} ({d.phone})
                  </option>
                ))}
              </select>
              <div className="text-[11px] text-slate-500 mt-1">
                Min Order: ₹{distributor.minOrderValue} • Delivery: {distributor.deliveryDays}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                Delivery Instructions (निर्देश)
              </label>
              <input
                type="text"
                value={deliveryNote}
                onChange={(e) => setDeliveryNote(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white outline-none"
              />
            </div>
          </div>

          {/* Printable PO Document View */}
          <div id="printable-po" className="border-2 border-slate-200 dark:border-slate-800 rounded-2xl p-4 bg-white dark:bg-slate-900 space-y-3">
            {/* Store & Supplier Header */}
            <div className="flex flex-col sm:flex-row justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-bold text-blue-600 uppercase tracking-widest">
                  PURCHASE ORDER
                </span>
                <h3 className="text-lg font-black text-slate-900 dark:text-white">
                  {store.name}
                </h3>
                <div className="text-xs text-slate-500">{store.branch_name}</div>
                <div className="text-xs text-slate-500">{store.address}</div>
                <div className="text-xs text-slate-500">Ph: {store.phone}</div>
              </div>

              <div className="text-left sm:text-right">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  PO Number: <strong>{poNumber}</strong>
                </div>
                <div className="text-xs text-slate-500">Date: {poDate}</div>
                <div className="text-xs font-bold text-emerald-600 mt-1">
                  Vendor: {distributor.name}
                </div>
                <div className="text-xs text-slate-500">Vendor Ph: {distributor.phone}</div>
              </div>
            </div>

            {/* Itemized Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-800 font-bold uppercase text-slate-600 dark:text-slate-400 border-b">
                    <th className="py-2.5 px-3">Item Description</th>
                    <th className="py-2.5 px-3 text-center">Current Stock</th>
                    <th className="py-2.5 px-3 text-center">Order Qty</th>
                    <th className="py-2.5 px-3 text-right">Wholesale Rate</th>
                    <th className="py-2.5 px-3 text-right">Subtotal</th>
                    <th className="py-2.5 px-2 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {poItems.map((item, idx) => (
                    <tr key={item.itemId}>
                      <td className="py-2.5 px-3 font-black text-slate-900 dark:text-white">
                        {item.name}
                      </td>
                      <td className="py-2.5 px-3 text-center text-slate-500">
                        {item.current_stock} {item.unit}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            type="number"
                            min="1"
                            value={item.order_qty}
                            onChange={(e) => updateItemQty(idx, parseInt(e.target.value) || 1)}
                            className="w-16 min-h-[36px] text-center font-black rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                          />
                          <span className="text-[11px] text-slate-400">{item.unit}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold">
                        ₹{item.unit_cost}
                      </td>
                      <td className="py-2.5 px-3 text-right font-black text-slate-900 dark:text-white">
                        ₹{item.total_cost}
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => removeItem(idx)}
                          className="p-1 rounded text-red-500 hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Total Row */}
            <div className="flex justify-between items-center pt-3 border-t border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-500">
                {poItems.length} Products in this Purchase Order
              </span>
              <div className="text-right">
                <span className="text-xs text-slate-500 uppercase font-bold mr-2">
                  Total Order Value:
                </span>
                <span className="text-xl font-black text-blue-600 dark:text-blue-400">
                  {formatCurrency(totalPoAmount)}
                </span>
              </div>
            </div>
          </div>

          {/* Formatted WhatsApp Preview Box */}
          <div className="bg-[#1f2c34] text-slate-200 p-3.5 rounded-2xl border border-slate-700 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold flex items-center gap-1.5 text-white">
                <MessageCircle className="w-4 h-4 text-[#25D366]" />
                WhatsApp Message Format:
              </span>
              <button
                type="button"
                onClick={handleCopyPo}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-400 font-bold flex items-center gap-1"
              >
                {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="text-[11px] font-mono text-slate-200 whitespace-pre-wrap max-h-36 overflow-y-auto leading-relaxed">
              {whatsappPoText}
            </pre>
          </div>
        </div>

        {/* Modal Bottom Actions */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="text-xs text-slate-600 dark:text-slate-300 font-medium">
            Vendor WhatsApp: <strong>{distributor.phone}</strong>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] px-4 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 text-xs font-bold text-slate-800 dark:text-white"
            >
              Close
            </button>

            <a
              href={whatsappLink}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                triggerHaptic(30);
                try {
                  confetti({ particleCount: 50 });
                } catch {}
              }}
              className="flex-1 sm:flex-none min-h-[48px] px-6 rounded-xl bg-[#25D366] hover:bg-[#20ba59] text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-transform"
            >
              <MessageCircle className="w-5 h-5 fill-current stroke-none" />
              <span>Send PO on WhatsApp (1-Click)</span>
              <ExternalLink className="w-4 h-4 stroke-[2.5px]" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
