'use client';

import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Camera,
  Upload,
  Plus,
  Trash2,
  CheckCircle2,
  ArrowLeft,
  PackagePlus,
  FileText,
  Loader2,
  AlertCircle,
  Receipt,
  Package,
} from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useInventory } from '@/context/InventoryContext';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { triggerHaptic } from '@/lib/utils';
import { clampQuantity } from '@/lib/quantity';
import { UNIT_OPTIONS, normalizeCategory, unitTranslationKey } from '@/lib/categories';
import {
  isNativePlatform,
  takeNativePhoto,
  pickNativePhoto,
  processOcrRequest,
} from '@/lib/capacitor-bridge';
import {
  parsePurchaseBillLines,
  type ParsedBillStockLine,
} from '@/lib/ocr-parser';
import { createUuid } from '@/lib/uuid';
import { UrgentAlertsBanner } from '@/components/UrgentAlertsBanner';
import { saveHindiItemName } from '@/lib/hindi-translations';
import { saveLearnedVoiceAlias } from '@/lib/voice/voice-aliases';

interface PreviewStockRow {
  id: string;
  name: string;
  nameHi?: string;
  quantity: number;
  unit: string;
  costPrice: number;
  sellingPrice: number;
  category?: string;
  expiryDate?: string;
  batchNumber?: string;
}

function resizeImageDataUrl(dataUrl: string, maxDim = 1800): Promise<string> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(dataUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      if (width <= maxDim && height <= maxDim && dataUrl.length < 3_000_000) {
        resolve(dataUrl);
        return;
      }
      const scale = Math.min(1, maxDim / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function makeEmptyRow(): PreviewStockRow {
  return {
    id: createUuid(),
    name: '',
    quantity: 1,
    unit: 'pack',
    costPrice: 0,
    sellingPrice: 0,
    expiryDate: '',
  };
}

export function AddStockPageView() {
  const { t, language } = useLanguage();
  const { 
    items, 
    addItem, 
    updateItem,
    urgentExpiryCount,
    lowStockCount,
    isSyncing,
    syncStatus,
    syncNow,
  } = useInventory();
  const { currentStore } = useAuth();
  const toast = useToast();

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [billImageUrl, setBillImageUrl] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanSource, setScanSource] = useState<string | null>(null);
  const [rawTextInput, setRawTextInput] = useState('');
  const [showTextParser, setShowTextParser] = useState(false);

  const [previewRows, setPreviewRows] = useState<PreviewStockRow[]>([
    makeEmptyRow(),
  ]);
  const [isSavingAll, setIsSavingAll] = useState(false);

  const existingByLowerName = useMemo(() => {
    const map = new Map<string, (typeof items)[number]>();
    for (const item of items) {
      map.set(item.name.trim().toLowerCase(), item);
    }
    return map;
  }, [items]);

  const applyParsedLines = (
    lines: ParsedBillStockLine[],
    extra?: { category?: string; expiryDate?: string; batchNumber?: string }
  ) => {
    if (lines.length === 0) return;
    const mapped: PreviewStockRow[] = lines.map((line, idx) => ({
      id: createUuid(),
      name: line.name,
      nameHi: line.nameHi || '',
      quantity: line.quantity > 0 ? line.quantity : 1,
      unit: line.unit || 'pack',
      costPrice: line.costPrice >= 0 ? line.costPrice : 0,
      sellingPrice: line.sellingPrice >= 0 ? line.sellingPrice : 0,
      category: idx === 0 ? extra?.category : undefined,
      expiryDate: idx === 0 ? extra?.expiryDate || '' : '',
      batchNumber: idx === 0 ? extra?.batchNumber : undefined,
    }));

    setPreviewRows((prev) => {
      const hasFilledRows = prev.some((r) => r.name.trim().length > 0);
      return hasFilledRows ? [...prev, ...mapped] : mapped;
    });
  };

  const processBillDataUrl = async (dataUrl: string) => {
    setBillImageUrl(dataUrl);
    setIsScanning(true);
    setScanNotice(null);
    setScanSource(null);

    try {
      const preparedImage = await resizeImageDataUrl(dataUrl);
      // Use native ML Kit on Android, server API / browser Tesseract on web.
      // Hindi labels need the Devanagari recognizer; Latin covers English.
      const script = language === 'hi' ? 'devanagari' : 'latin';
      const data = await processOcrRequest({ image: preparedImage, script });
      
      if (data?.success) {
        setScanSource(typeof data.source === 'string' ? data.source : null);
        if (typeof data.aiError === 'string' && data.aiError) {
          setScanNotice(`${data.aiError} (Fell back to Offline OCR)`);
        }
        if (Array.isArray(data.billItems) && data.billItems.length > 0) {
          applyParsedLines(data.billItems, {
            category: data.result?.category
              ? normalizeCategory(data.result.category)
              : undefined,
            expiryDate: data.result?.expiry_date || '',
            batchNumber: data.result?.batch_number || '',
          });
          toast.success(
            t('addStock.extractedCount', {
              count: String(data.billItems.length),
            }) || `${data.billItems.length} items extracted to preview.`
          );
          return;
        }
        if (
          data.result &&
          (data.result.title ||
            data.result.mrp ||
            data.result.cost_price ||
            data.result.expiry_date)
        ) {
          // `result.quantity` is the printed pack size (for example 500 ml),
          // not shelf stock. Scanning one label adds one sellable pack.
          applyParsedLines(
            [
              {
                name: data.result.title || '',
                quantity: 1,
                unit: data.result.unit || 'pack',
                costPrice: data.result.cost_price || 0,
                sellingPrice: data.result.mrp || 0,
                rawLine: data.result.raw_text || '',
              },
            ],
            {
              category: data.result.category
                ? normalizeCategory(data.result.category)
                : undefined,
              expiryDate: data.result.expiry_date || '',
              batchNumber: data.result.batch_number || '',
            }
          );
          toast.success(
            t('addStock.extractedCount', { count: '1' }) ||
              '1 item extracted to preview.'
          );
          return;
        }
      }

      if (typeof data?.rawText === 'string' && data.rawText.trim()) {
        setRawTextInput(data.rawText.trim());
      }

      setScanNotice(
        data?.error ||
          t('addStock.manualFallbackNotice') ||
          'Photo captured. Could not auto-read text—enter or paste item details below to preview.'
      );
      setShowTextParser(true);
    } catch {
      setScanNotice(
        t('addStock.offlineFallbackNotice') ||
          'Offline mode: bill photo saved for reference. Enter or paste bill lines below to preview.'
      );
      setShowTextParser(true);
    } finally {
      setIsScanning(false);
    }
  };

  const handleCapturePhoto = async () => {
    triggerHaptic(20);
    if (isNativePlatform()) {
      try {
        const photo = await takeNativePhoto();
        if (photo?.dataUrl) {
          await processBillDataUrl(photo.dataUrl);
        }
        return;
      } catch {
        // Fallback to file input
      }
    }
    cameraInputRef.current?.click();
  };

  const handlePickPhoto = async () => {
    triggerHaptic(15);
    if (isNativePlatform()) {
      try {
        const photo = await pickNativePhoto();
        if (photo?.dataUrl) {
          await processBillDataUrl(photo.dataUrl);
        }
        return;
      } catch {
        // Fallback to file input
      }
    }
    uploadInputRef.current?.click();
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void processBillDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleParseText = () => {
    const parsed = parsePurchaseBillLines(rawTextInput);
    if (parsed.length === 0) {
      toast.error(
        t('addStock.noLinesParsed') ||
          'No item lines found. Try one item per line, e.g. "Hair Color 10 28 35".'
      );
      return;
    }
    applyParsedLines(parsed);
    setScanNotice(null);
    triggerHaptic(15);
  };

  const updateRow = (id: string, patch: Partial<PreviewStockRow>) => {
    setPreviewRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, ...patch } : row))
    );
  };

  const removeRow = (id: string) => {
    setPreviewRows((prev) => {
      const next = prev.filter((r) => r.id !== id);
      return next.length > 0 ? next : [makeEmptyRow()];
    });
  };

  const validRows = useMemo(
    () =>
      previewRows.filter(
        (r) =>
          r.name.trim().length > 0 &&
          Number.isFinite(r.quantity) &&
          r.quantity > 0 &&
          Number.isFinite(r.sellingPrice) &&
          r.sellingPrice > 0
      ),
    [previewRows]
  );

  const handleConfirmAddStock = async () => {
    if (validRows.length === 0 || isSavingAll) {
      toast.error(
        t('addStock.fillRequired') ||
          'Enter Item Name, Stock Qty (> 0), and Selling Price (> ₹0) for at least one row.'
      );
      return;
    }

    setIsSavingAll(true);
    triggerHaptic(25);

    try {
      let addedCount = 0;
      let updatedCount = 0;

      const storeId = currentStore?.id || 'default-store';
      for (const row of validRows) {
        const cleanName = row.name.trim();
        const existing = existingByLowerName.get(cleanName.toLowerCase());
        const qtyDelta = clampQuantity(row.quantity);
        let savedItemId: string | undefined;

        if (existing) {
          const saved = await updateItem({
            ...existing,
            current_stock: clampQuantity(
              Number(existing.current_stock || 0) + qtyDelta
            ),
            cost_price:
              row.costPrice > 0 ? row.costPrice : existing.cost_price,
            selling_price:
              row.sellingPrice > 0 ? row.sellingPrice : existing.selling_price,
            expiry_date: row.expiryDate || existing.expiry_date,
            batch_number: row.batchNumber || existing.batch_number,
          });
          savedItemId = saved?.id || existing.id;
          updatedCount += 1;
        } else {
          const created = await addItem({
            store_id: storeId,
            name: cleanName,
            category: row.category || normalizeCategory(cleanName),
            current_stock: qtyDelta,
            min_stock_threshold: 0,
            unit: row.unit || 'pack',
            cost_price: Math.max(0, Number(row.costPrice) || 0),
            selling_price: Math.max(0, Number(row.sellingPrice) || 0),
            expiry_date: row.expiryDate || '',
            batch_number: row.batchNumber || undefined,
          });
          savedItemId = created?.id;
          addedCount += 1;
        }

        const cleanHi = row.nameHi?.trim();
        if (savedItemId && cleanHi) {
          saveHindiItemName(storeId, savedItemId, cleanHi);
          saveLearnedVoiceAlias(storeId, cleanHi, savedItemId);
        }
      }

      toast.success(
        t('addStock.savedSuccess', {
          added: String(addedCount),
          updated: String(updatedCount),
        }) ||
          `Stock updated! Added ${addedCount} new, updated ${updatedCount} existing.`
      );

      setBillImageUrl(null);
      setRawTextInput('');
      setScanNotice(null);
      setPreviewRows([makeEmptyRow()]);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to add stock items');
    } finally {
      setIsSavingAll(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-24">
      {/* Hidden File Inputs for Camera & Gallery */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileChange}
        className="hidden"
      />
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Link
              href="/"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Back to Main Billing"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="w-9 h-9 rounded-xl bg-[#14532D] text-white flex items-center justify-center shadow-xs">
              <PackagePlus className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-bold leading-tight">
                {t('addStock.pageTitle') || 'Add Stock (Incoming Goods)'}
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('addStock.pageSubtitle') ||
                  'Scan supplier purchase bill photo or enter items, preview, and add to stock'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Sync Status Indicator */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                void syncNow();
              }}
              disabled={isSyncing}
              title="Sync across Mobile, PC & Web"
              className="inline-flex items-center gap-1.5 text-emerald-800 dark:text-emerald-400 hover:underline disabled:opacity-60 text-xs font-medium"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isSyncing
                    ? 'bg-amber-500 animate-ping'
                    : !syncStatus.isOnline
                    ? 'bg-amber-500'
                    : 'bg-emerald-800 dark:bg-emerald-400'
                }`}
              />
              {isSyncing
                ? t('mobile.syncing')
                : syncStatus.pendingCount > 0
                ? `${syncStatus.pendingCount} ${t('mobile.pendingSync')}`
                : t('nav.liveSync')}
            </button>

            <Link
              href="/"
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold flex items-center gap-1.5"
            >
              <Receipt className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
              <span>{t('addStock.backToBilling') || 'Main Billing (POS)'}</span>
            </Link>
            
            <Link
              href="/inventory"
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold flex items-center gap-1.5 text-emerald-800 dark:text-emerald-400"
              onClick={() => triggerHaptic(15)}
            >
              <Package className="w-3.5 h-3.5" />
              <span>{t('nav.inventory') || 'View Inventory'}</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-4 space-y-4">
        {/* Urgent Alerts Banner */}
        <UrgentAlertsBanner
          expiringCount={urgentExpiryCount}
          lowStockCount={lowStockCount}
          activeFilter="all"
          onFilterChange={() => {}}
        />
        {/* Step 1: Capture / Upload Incoming Stock Bill */}
        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold">
                {t('addStock.scanSectionTitle') ||
                  '1. Scan Supplier Purchase Bill (Optional)'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('addStock.scanSectionDesc') ||
                  'Take a photo of your wholesale/supplier bill to auto-fill items into the preview below.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isScanning}
                onClick={() => void handleCapturePhoto()}
                className="px-3.5 py-2 rounded-xl bg-[#14532D] hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs disabled:opacity-50"
              >
                {isScanning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Camera className="w-4 h-4" />
                )}
                <span>
                  {t('addStock.takeBillPhoto') || 'Take Bill Photo'}
                </span>
              </button>

              <button
                type="button"
                disabled={isScanning}
                onClick={() => void handlePickPhoto()}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{t('addStock.uploadPhoto') || 'Upload Photo'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowTextParser((p) => !p)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{t('addStock.pasteText') || 'Paste Bill Text'}</span>
              </button>
            </div>
          </div>

          {/* Captured Bill Thumbnail + Notice */}
          {(billImageUrl || scanNotice) && (
            <div className="flex flex-wrap items-start gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              {billImageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={billImageUrl}
                  alt="Supplier Bill Preview"
                  className="w-24 h-20 object-cover rounded-lg border border-slate-300 dark:border-slate-600 shrink-0"
                />
              )}
              <div className="flex-1 min-w-[200px] space-y-1">
                {scanNotice ? (
                  <div className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300 font-medium">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{scanNotice}</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 font-semibold">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      {t('addStock.photoAttached') ||
                        'Photo attached. Review extracted items in the preview below before confirming.'}
                    </span>
                    {scanSource && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        {scanSource === 'gemini-vision' ? 'AI Vision' : 'Offline OCR'}
                      </span>
                    )}
                    {billImageUrl && (
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => void processBillDataUrl(billImageUrl)}
                        className="ml-auto px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold disabled:opacity-50"
                      >
                        {isScanning ? 'Scanning...' : 'Retry Scan'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Optional Paste / Type Multi-line Bill Text */}
          {showTextParser && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2">
              <textarea
                rows={3}
                value={rawTextInput}
                onChange={(e) => setRawTextInput(e.target.value)}
                placeholder={
                  'Paste or type bill lines (Item Qty Cost Selling), e.g.:\nHair Color Pack 10 pack 28 35\nPaint Brush 20 pcs 14 20'
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-xs font-mono outline-none focus:border-emerald-700"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleParseText}
                  className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                >
                  {t('addStock.extractToPreview') || 'Extract to Preview'}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Step 2: Preview Before Adding to Stock */}
        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold">
                {t('addStock.previewTitle') ||
                  '2. Preview Before Adding to Stock'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('addStock.previewDesc') ||
                  'Verify Item Name, Stock Qty, Cost Price, and Selling Price. Existing items will have stock added automatically.'}
              </p>
            </div>

            <button
              type="button"
              onClick={() =>
                setPreviewRows((prev) => [...prev, makeEmptyRow()])
              }
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('addStock.addRow') || 'Add Row'}</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  <th className="py-2.5 px-3 min-w-[180px]">
                    {t('addItem.nameLabel') || 'Item Name'} *
                  </th>
                  <th className="py-2.5 px-3 min-w-[160px]">
                    {t('addItem.stockLabel') || 'Current Stock'} *
                  </th>
                  <th className="py-2.5 px-3 min-w-[120px]">
                    {t('addItem.costPriceLabel') || 'Cost Price (₹)'}
                  </th>
                  <th className="py-2.5 px-3 min-w-[130px]">
                    {t('addItem.sellingPriceLabel') || 'Selling Price (₹)'} *
                  </th>
                  <th className="py-2.5 px-3 min-w-[140px]">
                    {t('addItem.expiryDateLabel') || 'Expiry Date'}
                  </th>
                  <th className="py-2.5 px-3 w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {previewRows.map((row) => {
                  const matchedExisting = row.name.trim()
                    ? existingByLowerName.get(row.name.trim().toLowerCase())
                    : undefined;

                  return (
                    <tr key={row.id} className="align-top">
                      <td className="p-2.5">
                        <input
                          type="text"
                          value={row.name}
                          onChange={(e) =>
                            updateRow(row.id, { name: e.target.value })
                          }
                          placeholder="e.g. Hair Color Pack"
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs outline-none focus:border-emerald-700"
                        />
                        <input
                          type="text"
                          value={row.nameHi || ''}
                          onChange={(e) =>
                            updateRow(row.id, { nameHi: e.target.value })
                          }
                          placeholder="हिंदी नाम (auto-filled from photo)"
                          className="mt-1.5 w-full h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-700 dark:text-slate-300 outline-none focus:border-emerald-700"
                        />
                        {matchedExisting && (
                          <div className="mt-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                            Existing item (Current:{' '}
                            {matchedExisting.current_stock}{' '}
                            {matchedExisting.unit}) → will add +{row.quantity}
                          </div>
                        )}
                      </td>

                      <td className="p-2.5">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={row.quantity}
                            onChange={(e) =>
                              updateRow(row.id, {
                                quantity: Number(e.target.value),
                              })
                            }
                            className="w-20 h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono outline-none focus:border-emerald-700"
                          />
                          <select
                            value={row.unit}
                            onChange={(e) =>
                              updateRow(row.id, { unit: e.target.value })
                            }
                            className="h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs outline-none focus:border-emerald-700"
                          >
                            {UNIT_OPTIONS.map((u) => (
                              <option key={u} value={u}>
                                {t(unitTranslationKey(u))}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>

                      <td className="p-2.5">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.costPrice}
                          onChange={(e) =>
                            updateRow(row.id, {
                              costPrice: Number(e.target.value),
                            })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono outline-none focus:border-emerald-700"
                        />
                      </td>

                      <td className="p-2.5">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.sellingPrice}
                          onChange={(e) =>
                            updateRow(row.id, {
                              sellingPrice: Number(e.target.value),
                            })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono font-bold text-[#14532D] dark:text-emerald-400 outline-none focus:border-emerald-700"
                        />
                      </td>

                      <td className="p-2.5">
                        <input
                          type="date"
                          value={row.expiryDate || ''}
                          onChange={(e) =>
                            updateRow(row.id, {
                              expiryDate: e.target.value,
                            })
                          }
                          className="w-full h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono outline-none focus:border-emerald-700"
                        />
                      </td>

                      <td className="p-2.5">
                        <button
                          type="button"
                          onClick={() => removeRow(row.id)}
                          className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          aria-label="Remove row"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/40 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {validRows.length}{' '}
              {validRows.length === 1 ? 'ready item' : 'ready items'}
            </span>

            <button
              type="button"
              disabled={validRows.length === 0 || isSavingAll}
              onClick={() => void handleConfirmAddStock()}
              className="px-4 py-2.5 rounded-xl bg-[#14532D] hover:bg-emerald-800 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs"
            >
              {isSavingAll ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>
                {t('addStock.confirmAdd') || 'Confirm & Add to Stock'}
              </span>
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
