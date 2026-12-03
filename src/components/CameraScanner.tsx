'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Barcode,
  Camera,
  Check,
  CheckCircle,
  Copy,
  ExternalLink,
  Info,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { useInventory } from '@/context/InventoryContext';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { InventoryItem, OcrExtractionResult } from '@/lib/types';
import {
  CATEGORIES,
  UNIT_OPTIONS,
  categoryTranslationKey,
  normalizeCategory,
  normalizeUnitSafe,
  unitTranslationKey,
} from '@/lib/categories';
import { triggerHaptic } from '@/lib/utils';
import { applyStockDelta, clampQuantity, formatQuantity } from '@/lib/quantity';
import {
  analyzeDecodedCode,
  DecodedScanResult,
  lookupBarcodeOnline,
} from '@/lib/barcode-lookup';
import {
  findDuplicateItem,
  DuplicateMatch,
} from '@/lib/inventory-duplicates';
import { isNativePlatform, takeNativePhoto } from '@/lib/capacitor-bridge';

type ScanTab = 'camera' | 'manual' | 'ocr';

// Simple pleasant audio beep on successful scan using Web Audio API
function playScanBeep() {
  try {
    const AudioContext =
      window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch {
    // Audio is optional; browsers may block it without a user gesture.
  }
}

function resultTitleKey(kind: DecodedScanResult['kind']): string {
  switch (kind) {
    case 'inventory_match':
      return 'scanner.resultInventory';
    case 'catalog_match':
      return 'scanner.resultSuggestion';
    case 'upi_qr':
      return 'scanner.resultUpi';
    case 'url_qr':
      return 'scanner.resultUrl';
    case 'text_qr':
      return 'scanner.resultText';
    case 'unknown_barcode':
      return 'scanner.resultUnknown';
    case 'json_qr':
      return 'scanner.resultJson';
    case 'ocr_extracted':
      return 'scanner.resultOcr';
    default:
      return 'scanner.resultGeneric';
  }
}

export function CameraScanner() {
  const { items, store, adjustStock, addItem, updateItem } = useInventory();
  const { t, formatCurrency } = useLanguage();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<ScanTab>('camera');
  const [useNativeCamera, setUseNativeCamera] = useState<boolean>(false);

  useEffect(() => {
    setUseNativeCamera(isNativePlatform());
  }, []);

  // Scanner state
  const [isScanning, setIsScanning] = useState(false);
  const [cameraErrorKey, setCameraErrorKey] = useState<string | null>(null);
  const [cameras, setCameras] = useState<Array<{ id: string; label: string }>>(
    []
  );
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');

  // Scanned result state
  const [scanResult, setScanResult] = useState<DecodedScanResult | null>(null);
  const [isLookingUpOnline, setIsLookingUpOnline] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Editable confirmation form. Every value is visible and editable before a
  // write; nothing is silently saved from a scan.
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('Other');
  const [editPrice, setEditPrice] = useState<number>(0);
  const [editCostPrice, setEditCostPrice] = useState<number>(0);
  const [editStock, setEditStock] = useState<string>('1');
  const [editMinStock, setEditMinStock] = useState<number>(0);
  const [editUnit, setEditUnit] = useState('pack');
  const [editExpiry, setEditExpiry] = useState('');
  const [editBarcode, setEditBarcode] = useState('');
  const [editBatch, setEditBatch] = useState('');

  // Manual code input
  const [manualCode, setManualCode] = useState('');
  const [hasCopiedText, setHasCopiedText] = useState(false);

  // OCR state
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrErrorKey, setOcrErrorKey] = useState<string | null>(null);
  const [capturedOcrImage, setCapturedOcrImage] = useState<string | null>(null);
  const [ocrPackSize, setOcrPackSize] = useState<string>('');
  const [ocrSuggestedFields, setOcrSuggestedFields] = useState<string[]>([]);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ocrFileInputRef = useRef<HTMLInputElement | null>(null);
  const isStartingRef = useRef(false);

  const copyText = (text: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        navigator.clipboard.writeText(text);
        setHasCopiedText(true);
        triggerHaptic(20);
        toast.success('messages.copied');
        setTimeout(() => setHasCopiedText(false), 2000);
      }
    } catch (error) {
      console.warn('Clipboard write failed:', error);
      toast.error('messages.copyFailed');
    }
  };

  const stopScanner = async () => {
    if (scannerRef.current && scannerRef.current.isScanning) {
      try {
        await scannerRef.current.stop();
      } catch {
        // already stopped
      }
    }
    setIsScanning(false);
  };

  const startScanner = async () => {
    // startCamera fallback for WebRTC browser scanning
    if (scannerRef.current?.isScanning || isStartingRef.current) return;
    isStartingRef.current = true;
    setCameraErrorKey(null);

    try {
      if (!scannerRef.current) {
        scannerRef.current = new Html5Qrcode('kirana-qr-reader', {
          formatsToSupport: [
            Html5QrcodeSupportedFormats.QR_CODE,
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
            Html5QrcodeSupportedFormats.ITF,
          ],
          verbose: false,
        });
      }

      const cameraConfig = selectedCameraId
        ? { deviceId: { exact: selectedCameraId } }
        : { facingMode: 'environment' };

      await scannerRef.current.start(
        cameraConfig,
        {
          fps: 15,
          qrbox: { width: 260, height: 260 },
          aspectRatio: 1.0,
        },
        (decodedText) => {
          handleSuccessfulScan(decodedText);
        },
        () => {
          // Per-frame decode errors are expected while the code is out of view.
        }
      );

      setIsScanning(true);
    } catch (err) {
      console.warn('Failed to start camera scanner:', err);
      setIsScanning(false);
      setCameraErrorKey('scanner.cameraPermissionError');
    } finally {
      isStartingRef.current = false;
    }
  };

  // Initialize camera list
  useEffect(() => {
    let isMounted = true;

    async function loadCameras() {
      try {
        const devices = await Html5Qrcode.getCameras();
        if (isMounted && devices && devices.length > 0) {
          setCameras(devices);
          const backCam = devices.find(
            (device) =>
              device.label.toLowerCase().includes('back') ||
              device.label.toLowerCase().includes('environment') ||
              device.label.toLowerCase().includes('rear')
          );
          setSelectedCameraId(backCam ? backCam.id : devices[0].id);
        }
      } catch (err) {
        console.warn('Could not enumerate cameras:', err);
      }
    }

    loadCameras();

    return () => {
      isMounted = false;
      stopScanner();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Start/stop the live scanner as the tab and result state change.
  useEffect(() => {
    if (activeTab === 'camera' && !scanResult) {
      startScanner();
    } else {
      stopScanner();
    }

    return () => {
      stopScanner();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, selectedCameraId, scanResult]);

  const fillFromInventoryItem = (item: InventoryItem) => {
    setEditName(item.name);
    setEditCategory(normalizeCategory(item.category));
    setEditPrice(item.selling_price);
    setEditCostPrice(item.cost_price);
    setEditStock(String(item.current_stock));
    setEditMinStock(item.min_stock_threshold);
    setEditUnit(normalizeUnitSafe(item.unit));
    setEditExpiry(item.expiry_date || '');
    setEditBarcode(item.barcode || '');
    setEditBatch(item.batch_number || '');
  };

  // Central handler when ANY QR or Barcode is decoded
  const handleSuccessfulScan = (decodedText: string) => {
    if (!decodedText || !decodedText.trim()) return;

    playScanBeep();
    triggerHaptic(40);
    stopScanner();

    const analysis = analyzeDecodedCode(decodedText, items);
    setScanResult(analysis);
    setSaveSuccess(false);
    setOcrErrorKey(null);
    setOcrSuggestedFields([]);
    setOcrPackSize('');

    if (analysis.kind === 'inventory_match' && analysis.inventoryItem) {
      fillFromInventoryItem(analysis.inventoryItem);
      return;
    }

    if (
      (analysis.kind === 'catalog_match' || analysis.kind === 'json_qr') &&
      analysis.item
    ) {
      const item = analysis.item;
      setEditName(item.name);
      setEditCategory(normalizeCategory(item.category));
      setEditPrice(item.selling_price);
      setEditCostPrice(item.cost_price);
      // A suggested or payload quantity is not a verified shelf count.
      setEditStock(analysis.kind === 'json_qr' ? String(item.current_stock) : '1');
      setEditMinStock(0);
      setEditUnit(normalizeUnitSafe(item.unit));
      setEditExpiry(item.expiry_date || '');
      setEditBarcode(analysis.rawCode.replace(/\D/g, '') || '');
      setEditBatch(item.batch_number || '');
      return;
    }

    // Unknown barcode, URL, plain text: start from a blank, editable form.
    setEditName('');
    setEditCategory('Other');
    setEditPrice(0);
    setEditCostPrice(0);
    setEditStock('1');
    setEditMinStock(0);
    setEditUnit('pack');
    setEditExpiry('');
    setEditBarcode(
      analysis.kind === 'unknown_barcode'
        ? analysis.rawCode
        : analysis.rawCode.replace(/\D/g, '')
    );
    setEditBatch('');

    // For unknown retail barcodes, query Open Food Facts / Open Products Facts
    // for real product details without inventing prices or expiry dates.
    if (analysis.kind === 'unknown_barcode') {
      const targetCode = analysis.rawCode;
      setIsLookingUpOnline(true);
      void lookupBarcodeOnline(targetCode)
        .then((online) => {
          if (!online) return;
          setScanResult((curr) => {
            if (!curr || curr.rawCode !== targetCode) return curr;
            return {
              ...curr,
              kind: 'catalog_match',
              note: `Product details loaded from ${online.source} — please verify and enter MRP & expiry`,
              item: {
                name: online.name,
                category: online.category,
                selling_price: 0,
                cost_price: 0,
                current_stock: 1,
                unit: online.unit,
                expiry_date: '',
                batch_number: '',
                isVerifiedCatalog: false,
                dataSource: 'bundled_catalog',
                priceSource: 'user',
              },
            };
          });
          setEditName((prev) => (prev.trim() ? prev : online.name));
          setEditCategory(normalizeCategory(online.category));
          setEditUnit(normalizeUnitSafe(online.unit));
        })
        .finally(() => {
          setIsLookingUpOnline(false);
        });
    } else {
      setIsLookingUpOnline(false);
    }
  };

  const handleNativeCapture = async () => {
    triggerHaptic(30);
    setCameraErrorKey(null);
    try {
      const result = await takeNativePhoto();
      if (result && result.dataUrl) {
        if (!scannerRef.current) {
          scannerRef.current = new Html5Qrcode('kirana-qr-reader', {
            verbose: false,
          });
        }
        const response = await fetch(result.dataUrl);
        const blob = await response.blob();
        const file = new File([blob], 'native-scan.jpg', {
          type: 'image/jpeg',
        });
        const decodedText = await scannerRef.current.scanFile(file, true);
        handleSuccessfulScan(decodedText);
      }
    } catch (err) {
      console.warn('Native camera capture error:', err);
      setCameraErrorKey('scanner.cameraCaptureFailed');
    }
  };

  // Upload barcode/QR image file
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    triggerHaptic(20);
    setCameraErrorKey(null);

    try {
      await stopScanner();
      if (!scannerRef.current) {
        scannerRef.current = new Html5Qrcode('kirana-qr-reader', {
          formatsToSupport: [
            Html5QrcodeSupportedFormats.QR_CODE,
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
          ],
          verbose: false,
        });
      }

      const decodedText = await scannerRef.current.scanFile(file, true);
      handleSuccessfulScan(decodedText);
    } catch (err) {
      console.warn('File QR/Barcode scan failed:', err);
      setCameraErrorKey('scanner.imageScanFailed');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleManualLookup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    handleSuccessfulScan(manualCode.trim());
  };

  const duplicatePreview: DuplicateMatch | null = useMemo(() => {
    if (!scanResult || scanResult.kind === 'inventory_match') return null;
    if (!editName.trim() && !editBarcode.trim()) return null;
    return findDuplicateItem(items, {
      id: scanResult.inventoryItem?.id,
      store_id: store.id,
      name: editName,
      barcode: editBarcode,
    });
  }, [
    items,
    store.id,
    scanResult,
    editName,
    editBarcode,
  ]);

  const isInventoryMatch =
    scanResult?.kind === 'inventory_match' && !!scanResult.inventoryItem;
  const isSuggestion = scanResult?.kind === 'catalog_match';
  const isOcrResult = scanResult?.kind === 'ocr_extracted';

  // Save reviewed item to inventory
  const handleSaveToInventory = async () => {
    if (!scanResult) return;

    const trimmedName = editName.trim();
    if (!trimmedName) {
      toast.error('messages.requiredName');
      return;
    }
    if (!Number.isFinite(editPrice) || editPrice <= 0) {
      toast.error('messages.requiredPrice');
      return;
    }
    if (!Number.isFinite(editCostPrice) || editCostPrice < 0) {
      toast.error('messages.invalidCost');
      return;
    }
    if (!Number.isFinite(Number(editStock)) || Number(editStock) < 0) {
      toast.error('messages.invalidStock');
      return;
    }
    if (!Number.isFinite(editMinStock) || editMinStock < 0) {
      toast.error('messages.invalidMinStock');
      return;
    }

    if (duplicatePreview) {
      toast.warning(
        duplicatePreview.reason === 'barcode'
          ? 'messages.duplicateBarcode'
          : 'messages.duplicateName',
        {
          messageKey: 'messages.duplicateDesc',
          params: { name: duplicatePreview.item.name },
        }
      );
      return;
    }

    setIsSaving(true);
    triggerHaptic(35);

    try {
      if (isInventoryMatch && scanResult.inventoryItem) {
        await updateItem({
          ...scanResult.inventoryItem,
          name: trimmedName,
          category: editCategory,
          selling_price: editPrice,
          cost_price: editCostPrice,
          current_stock: clampQuantity(editStock),
          min_stock_threshold: editMinStock,
          unit: editUnit,
          expiry_date: editExpiry,
          barcode: editBarcode || undefined,
          batch_number: editBatch || undefined,
        });
      } else {
        await addItem({
          store_id: store.id,
          name: trimmedName,
          category: editCategory,
          current_stock: clampQuantity(editStock),
          min_stock_threshold: editMinStock,
          unit: editUnit,
          cost_price: editCostPrice,
          selling_price: editPrice,
          expiry_date: editExpiry,
          barcode: editBarcode || undefined,
          batch_number: editBatch || undefined,
          data_source: isSuggestion ? 'catalog_suggestion' : 'user',
        });
      }

      setSaveSuccess(true);
    } catch (error) {
      // InventoryContext already showed a localized failure toast.
      console.error('Error saving scanned item:', error);
    } finally {
      setIsSaving(false);
    }
  };

  // Quick stock adjuster for a matched inventory item
  const handleQuickAdjust = async (delta: number) => {
    if (!scanResult?.inventoryItem) return;
    triggerHaptic(25);
    try {
      await adjustStock(scanResult.inventoryItem.id, delta);
      setEditStock((previous) => String(applyStockDelta(previous, delta)));
    } catch {
      // Context already surfaced the failure and rolled back the value.
    }
  };

  const handleResetScan = () => {
    triggerHaptic(15);
    setScanResult(null);
    setSaveSuccess(false);
    setCameraErrorKey(null);
    setManualCode('');
    setCapturedOcrImage(null);
    setOcrErrorKey(null);
    setOcrPackSize('');
    setOcrSuggestedFields([]);
    setHasCopiedText(false);
  };

  // OCR handler for Tab 3 (real photo OCR without fake fallback)
  const handleOcrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    triggerHaptic(20);
    setOcrLoading(true);
    setOcrErrorKey(null);
    setOcrSuggestedFields([]);
    setOcrPackSize('');

    const reader = new FileReader();
    reader.onload = async (event) => {
      const dataUrl = event.target?.result as string;
      setCapturedOcrImage(dataUrl);

      try {
        const response = await fetch('/api/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: dataUrl }),
        });

        const data = await response.json();
        if (data.success && data.result) {
          const result = data.result as OcrExtractionResult;
          const suggested = result.suggested_fields ?? [];

          setEditName(result.title || '');
          setEditCategory(normalizeCategory(result.category));
          setEditPrice(result.mrp ?? 0);
          setEditCostPrice(result.cost_price ?? 0);
          // `quantity` is the printed pack size, not shelf stock.
          setEditStock('1');
          setEditMinStock(0);
          setEditUnit(normalizeUnitSafe(result.unit));
          setEditExpiry(result.expiry_date || '');
          setEditBarcode(result.barcode || '');
          setEditBatch(result.batch_number || '');
          setOcrSuggestedFields(suggested);
          setOcrPackSize(
            result.quantity
              ? `${result.quantity} ${t(unitTranslationKey(result.unit))}`
              : ''
          );

          setScanResult({
            kind: 'ocr_extracted',
            rawCode: result.raw_text || '',
            note: 'Text recognized from the packaging label.',
            noteKey: 'scanner.noteOcr',
            requiresManualVerification: true,
            item: {
              name: result.title || '',
              category: normalizeCategory(result.category),
              selling_price: result.mrp ?? 0,
              cost_price: result.cost_price ?? 0,
              current_stock: 0,
              unit: normalizeUnitSafe(result.unit),
              expiry_date: result.expiry_date || '',
              batch_number: result.batch_number || '',
              isVerifiedCatalog: false,
              dataSource:
                result.data_source === 'bundled_catalog'
                  ? 'bundled_catalog'
                  : 'parsed_payload',
              priceSource: result.mrp ? 'payload' : 'user',
            },
          });
        } else {
          setOcrErrorKey('scanner.ocrFailed');
        }
      } catch (err) {
        console.warn('OCR request failed:', err);
        setOcrErrorKey('scanner.ocrFailed');
      } finally {
        setOcrLoading(false);
      }
    };
    reader.readAsDataURL(file);
    if (ocrFileInputRef.current) ocrFileInputRef.current.value = '';
  };

  const resultNote = scanResult?.noteKey
    ? t(scanResult.noteKey, scanResult.noteParams)
    : scanResult?.note || '';

  const provenanceLabel = scanResult?.item
    ? scanResult.item.dataSource === 'bundled_catalog'
      ? t('provenance.suggestion')
      : scanResult.item.dataSource === 'parsed_payload'
      ? t('provenance.parsed')
      : t('provenance.userEntered')
    : isInventoryMatch
    ? t('provenance.verified')
    : '';

  const showProductForm =
    scanResult &&
    scanResult.kind !== 'upi_qr' &&
    scanResult.kind !== 'url_qr' &&
    scanResult.kind !== 'text_qr';

  return (
    <div className="space-y-4">
      <input
        type="file"
        ref={fileInputRef}
        accept="image/*"
        onChange={handleFileUpload}
        className="hidden"
        aria-label={t('scanner.scanFromImage')}
      />
      <input
        type="file"
        ref={ocrFileInputRef}
        accept="image/*"
        onChange={handleOcrUpload}
        className="hidden"
        aria-label={t('scanner.ocrSelectTitle')}
      />

      {/* Mode navigation */}
      <div
        className="flex items-center gap-1.5 rounded-2xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800/80"
        role="tablist"
        aria-label={t('scanner.title')}
      >
        {(
          [
            { id: 'camera', label: t('scanner.tabCamera'), Icon: Camera },
            { id: 'manual', label: t('scanner.tabManual'), Icon: Barcode },
            { id: 'ocr', label: t('scanner.tabOcr'), Icon: Sparkles },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => {
              triggerHaptic(15);
              setActiveTab(id);
              handleResetScan();
            }}
            className={`flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-2 py-2.5 text-xs font-bold transition-all ${
              activeTab === id
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <Icon
              className={`h-4 w-4 ${
                activeTab === id
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: live QR / barcode camera */}
      {activeTab === 'camera' && !scanResult && (
        <div className="space-y-3">
          <div className="relative flex min-h-[320px] w-full flex-col items-center justify-center overflow-hidden rounded-3xl border-2 border-slate-700 bg-slate-950 shadow-2xl">
            <div
              id="kirana-qr-reader"
              className="h-full max-h-[380px] w-full overflow-hidden"
              style={{ minHeight: '300px' }}
            />

            <div className="pointer-events-auto absolute inset-x-3 top-3 z-10 flex items-center justify-between">
              <span className="flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900/80 px-3 py-1 text-[11px] font-bold text-white backdrop-blur-md">
                <span
                  className={`h-2 w-2 rounded-full ${
                    isScanning ? 'animate-pulse bg-emerald-400' : 'bg-slate-500'
                  }`}
                />
                {isScanning ? t('scanner.liveReader') : t('scanner.cameraIdle')}
              </span>

              {cameras.length > 1 && (
                <select
                  value={selectedCameraId}
                  onChange={(event) => setSelectedCameraId(event.target.value)}
                  aria-label={t('scanner.selectCamera')}
                  className="rounded-xl border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-[11px] font-semibold text-white outline-none backdrop-blur-md"
                >
                  {cameras.map((camera, index) => (
                    <option key={camera.id} value={camera.id}>
                      {camera.label || `${t('scanner.camera')} ${index + 1}`}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative flex h-64 w-64 flex-col justify-between rounded-2xl border-2 border-dashed border-emerald-400/80 p-2">
                <div className="flex justify-between">
                  <div className="h-5 w-5 border-l-4 border-t-4 border-emerald-400" />
                  <div className="h-5 w-5 border-r-4 border-t-4 border-emerald-400" />
                </div>
                <div className="text-center">
                  <span className="rounded-full border border-emerald-500/30 bg-slate-950/80 px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300 backdrop-blur-sm">
                    {t('scanner.alignCode')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <div className="h-5 w-5 border-b-4 border-l-4 border-emerald-400" />
                  <div className="h-5 w-5 border-b-4 border-r-4 border-emerald-400" />
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                fileInputRef.current?.click();
              }}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-800 shadow-sm transition-all hover:bg-slate-50 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:hover:bg-slate-700"
            >
              <Upload className="h-4 w-4 text-emerald-600" />
              <span>{t('scanner.scanFromImage')}</span>
            </button>

            {useNativeCamera && (
              <button
                type="button"
                onClick={handleNativeCapture}
                className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 shadow-sm transition-all hover:bg-slate-50 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                <Camera className="h-4 w-4" />
                <span>{t('scanner.takePhoto')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                stopScanner().then(() => startScanner());
              }}
              className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 shadow-sm transition-all hover:bg-slate-50 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              aria-label={t('scanner.restart')}
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: manual / barcode gun */}
      {activeTab === 'manual' && !scanResult && (
        <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-1">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Barcode className="h-4 w-4 text-blue-600" />
              <span>{t('scanner.manualTitle')}</span>
            </h3>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {t('scanner.manualDesc')}
            </p>
          </div>

          <form onSubmit={handleManualLookup} className="space-y-3">
            <div className="relative">
              <input
                type="text"
                value={manualCode}
                onChange={(event) => setManualCode(event.target.value)}
                placeholder={t('scanner.manualPlaceholder')}
                aria-label={t('scanner.manualPlaceholder')}
                className="min-h-[50px] w-full rounded-xl border-2 border-slate-200 bg-slate-50 pl-4 pr-24 font-mono text-sm text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                autoFocus
              />
              <button
                type="submit"
                className="absolute inset-y-1.5 right-1.5 flex items-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700 active:scale-95"
              >
                <span>{t('scanner.lookup')}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>

          <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {t('scanner.quickTestTitle')}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { code: '8901030382345', label: 'Tata Salt' },
                { code: '8901063012110', label: 'Parle-G' },
                { code: '8901030383120', label: 'Maggi' },
                { code: '8901262010106', label: 'Amul Butter' },
              ].map((barcode) => (
                <button
                  key={barcode.code}
                  type="button"
                  onClick={() => {
                    setManualCode(barcode.code);
                    handleSuccessfulScan(barcode.code);
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-blue-950/50"
                >
                  {barcode.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {t('scanner.quickTestHint')}
            </p>
          </div>
        </div>
      )}

      {/* TAB 3: packaging label OCR */}
      {activeTab === 'ocr' && !scanResult && (
        <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-1">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Sparkles className="h-4 w-4 text-purple-600" />
              <span>{t('scanner.ocrTitle')}</span>
            </h3>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {t('scanner.ocrDesc')}
            </p>
          </div>

          <div
            onClick={() => ocrFileInputRef.current?.click()}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                ocrFileInputRef.current?.click();
              }
            }}
            role="button"
            tabIndex={0}
            className="cursor-pointer space-y-2 rounded-2xl border-2 border-dashed border-purple-300 bg-purple-50/30 p-8 text-center transition-all hover:border-purple-500 dark:border-purple-800/80 dark:bg-purple-950/20"
          >
            {ocrLoading ? (
              <div className="flex flex-col items-center gap-2 py-4">
                <RefreshCw className="h-8 w-8 animate-spin text-purple-600" />
                <span className="text-xs font-bold text-purple-900 dark:text-purple-200">
                  {t('scanner.ocrReading')}
                </span>
              </div>
            ) : (
              <>
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-purple-100 text-purple-700 shadow-sm dark:bg-purple-900/60 dark:text-purple-300">
                  <Upload className="h-6 w-6" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {t('scanner.ocrSelectTitle')}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {t('scanner.ocrSelectDesc')}
                  </div>
                </div>
              </>
            )}
          </div>

          {capturedOcrImage && !ocrLoading && (
            <img
              src={capturedOcrImage}
              alt={t('scanner.ocrPreviewAlt')}
              className="max-h-40 w-full rounded-xl border border-slate-200 object-contain dark:border-slate-700"
            />
          )}

          {ocrErrorKey && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div>
                <p className="font-semibold">{t(ocrErrorKey)}</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('manual')}
                  className="mt-1 block font-bold text-purple-700 hover:underline dark:text-purple-400"
                >
                  {t('scanner.enterManually')} &rarr;
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Camera / scan errors */}
      {cameraErrorKey && !scanResult && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div className="space-y-1">
            <p className="font-semibold">{t(cameraErrorKey)}</p>
            <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
              {t('scanner.cameraErrorTip')}
            </p>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* SCANNED RESULT / PRODUCT CONFIRMATION SHEET               */}
      {/* ========================================================= */}
      {scanResult && (
        <div className="space-y-4 rounded-3xl border-2 border-emerald-500 bg-white p-5 shadow-xl dark:bg-slate-900">
          <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                <CheckCircle className="h-6 w-6 stroke-[2.2px]" />
              </span>
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {t(resultTitleKey(scanResult.kind))}
                </h3>
                <span className="block break-all text-xs font-medium text-slate-500 dark:text-slate-400">
                  {resultNote}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleResetScan}
              className="flex min-h-[42px] shrink-0 items-center gap-1 rounded-xl bg-slate-100 px-3 text-xs font-bold text-slate-700 active:scale-95 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t('scanner.scanNext')}</span>
            </button>
          </div>

          {/* Provenance banner */}
          {provenanceLabel && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
              <Info className="h-3.5 w-3.5" />
              <span>{t('provenance.sourceLabel')}:</span>
              <span className="rounded-full bg-white px-2 py-0.5 text-slate-800 shadow-sm dark:bg-slate-900 dark:text-slate-100">
                {provenanceLabel}
              </span>
              {scanResult.item?.priceSource === 'suggested' && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                  {t('provenance.priceSuggested')}
                </span>
              )}
            </div>
          )}

          {/* Online Barcode Lookup Indicator */}
          {isLookingUpOnline && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs font-semibold text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
              <span>Looking up product details for {scanResult.rawCode}…</span>
            </div>
          )}

          {/* UPI QR */}
          {scanResult.kind === 'upi_qr' && scanResult.upi && (
            <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950/40">
              <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                {t('scanner.upiPayee')}:{' '}
                <strong className="text-base">{scanResult.upi.pn || '—'}</strong>
              </div>
              <div className="break-all font-mono text-xs text-slate-600 dark:text-slate-300">
                {t('scanner.upiVpa')}: {scanResult.upi.pa}
              </div>
              {scanResult.upi.am && (
                <div className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                  {t('scanner.upiAmount')}:{' '}
                  {formatCurrency(Number(scanResult.upi.am) || 0)}
                </div>
              )}
              <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                {t('scanner.upiNote')}
              </p>
            </div>
          )}

          {/* URL QR */}
          {scanResult.kind === 'url_qr' && (
            <div className="space-y-3 rounded-2xl border border-sky-200 bg-sky-50 p-4 dark:border-sky-800 dark:bg-sky-950/40">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-sky-800 dark:text-sky-300">
                  {t('scanner.decodedUrl')}
                </span>
                <span className="text-[11px] font-medium text-slate-500">
                  {t('scanner.webQrLink')}
                </span>
              </div>
              <div className="select-all break-all rounded-xl border border-sky-100 bg-white p-3 font-mono text-xs text-sky-900 dark:border-sky-900 dark:bg-slate-900 dark:text-sky-200">
                {scanResult.rawCode}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => copyText(scanResult.rawCode)}
                  className="flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition-all hover:bg-sky-700 active:scale-95"
                >
                  {hasCopiedText ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  <span>
                    {hasCopiedText
                      ? t('scanner.copiedLink')
                      : t('scanner.copyLink')}
                  </span>
                </button>
                <a
                  href={scanResult.rawCode}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 rounded-xl border border-sky-200 bg-white px-3.5 py-2 text-xs font-bold text-sky-700 transition-all hover:bg-slate-100 active:scale-95 dark:border-sky-700 dark:bg-slate-800 dark:text-sky-300"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>{t('scanner.openBrowser')}</span>
                </a>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {t('scanner.urlAssociate')}
              </p>
            </div>
          )}

          {/* Plain text QR */}
          {scanResult.kind === 'text_qr' && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/60">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  {t('scanner.decodedText')}
                </span>
                <span className="text-[11px] font-medium text-slate-500">
                  {t('scanner.plainTextQr')}
                </span>
              </div>
              <div className="max-h-32 select-all overflow-y-auto break-all rounded-xl border border-slate-200 bg-white p-3 font-mono text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                {scanResult.rawCode || '—'}
              </div>
              <button
                type="button"
                onClick={() => copyText(scanResult.rawCode)}
                className="flex items-center gap-1.5 rounded-xl bg-slate-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition-all hover:bg-slate-800 active:scale-95"
              >
                {hasCopiedText ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                <span>
                  {hasCopiedText
                    ? t('scanner.copiedText')
                    : t('scanner.copyText')}
                </span>
              </button>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {t('scanner.textRegister')}
              </p>
            </div>
          )}

          {/* Unknown barcode warning */}
          {scanResult.kind === 'unknown_barcode' && (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 dark:border-amber-700 dark:bg-amber-950/40">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1 text-xs text-amber-900 dark:text-amber-200">
                <p className="font-bold">
                  {t('scanner.unknownTitle', {
                    symbology: scanResult.symbology || 'Barcode',
                  })}
                </p>
                <p className="text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
                  {t('scanner.unknownDesc')}
                </p>
              </div>
            </div>
          )}

          {/* Bundled suggestion banner */}
          {scanResult.kind === 'catalog_match' && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-950/40">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="text-xs leading-relaxed text-emerald-900 dark:text-emerald-200">
                <span className="font-bold">
                  {t('scanner.catalogBannerTitle')}
                </span>{' '}
                {t('scanner.catalogBannerDesc')}
              </div>
            </div>
          )}

          {/* OCR banner */}
          {isOcrResult && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-purple-200 bg-purple-50 p-3 dark:border-purple-800 dark:bg-purple-950/40">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-purple-600 dark:text-purple-400" />
              <div className="space-y-1 text-xs leading-relaxed text-purple-900 dark:text-purple-200">
                <p className="font-bold">{t('scanner.ocrBannerTitle')}</p>
                <p>{t('scanner.ocrBannerDesc')}</p>
                {ocrPackSize && (
                  <p className="font-semibold">
                    {t('scanner.ocrPackSize', { size: ocrPackSize })}
                  </p>
                )}
                {ocrSuggestedFields.length > 0 && (
                  <p className="font-semibold">
                    {t('scanner.ocrSuggestedFields', {
                      fields: ocrSuggestedFields
                        .map((field) => t(`scanner.field.${field}`))
                        .join(', '),
                    })}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Duplicate warning */}
          {duplicatePreview && (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 dark:border-amber-700 dark:bg-amber-950/40">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="min-w-0 flex-1 space-y-1.5 text-xs text-amber-900 dark:text-amber-200">
                <p className="font-bold">{t('scanner.duplicateTitle')}</p>
                <p className="text-[11px] leading-relaxed">
                  {t('scanner.duplicateDesc', {
                    name: duplicatePreview.item.name,
                  })}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    fillFromInventoryItem(duplicatePreview.item);
                    setScanResult({
                      kind: 'inventory_match',
                      rawCode: duplicatePreview.item.barcode || '',
                      inventoryItem: duplicatePreview.item,
                      noteKey: 'scanner.noteInventory',
                      noteParams: { name: duplicatePreview.item.name },
                    });
                  }}
                  className="rounded-lg bg-amber-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-amber-700"
                >
                  {t('scanner.openExisting')}
                </button>
              </div>
            </div>
          )}

          {/* Inventory match quick stock adjuster */}
          {isInventoryMatch && scanResult.inventoryItem && (
            <div className="space-y-3 rounded-2xl border border-blue-200 bg-blue-50/60 p-4 dark:border-blue-900 dark:bg-blue-950/30">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-blue-900 dark:text-blue-200">
                    {t('scanner.currentStock')}
                  </div>
                  <div className="text-2xl font-black text-slate-900 dark:text-white">
                    {formatQuantity(editStock)}{' '}
                    <span className="text-sm font-semibold text-slate-500">
                      {t(unitTranslationKey(editUnit))}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleQuickAdjust(-1)}
                    aria-label={t('scanner.decreaseStock')}
                    className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300 bg-white font-bold text-slate-800 shadow-sm active:scale-90 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <Minus className="h-5 w-5 stroke-[2.5px]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickAdjust(1)}
                    aria-label={t('scanner.increaseStock')}
                    className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-600 font-bold text-white shadow-md active:scale-90"
                  >
                    <Plus className="h-5 w-5 stroke-[2.5px]" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Product confirmation form */}
          {showProductForm && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                <CheckCircle className="h-3.5 w-3.5 text-emerald-600" />
                <span>{t('scanner.confirmHint')}</span>
              </div>

              <div>
                <label
                  htmlFor="scan-name"
                  className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300"
                >
                  {t('scanner.productName')}
                </label>
                <input
                  id="scan-name"
                  type="text"
                  value={editName}
                  onChange={(event) => setEditName(event.target.value)}
                  placeholder={t('scanner.productNamePlaceholder')}
                  className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-sm font-bold text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="scan-selling-price"
                    className="mb-1 flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300"
                  >
                    {t('scanner.sellingPrice')}
                    {isSuggestion && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-black normal-case text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        {t('provenance.suggestedShort')}
                      </span>
                    )}
                  </label>
                  <input
                    id="scan-selling-price"
                    type="number"
                    min="0"
                    step="0.01"
                    value={editPrice}
                    onChange={(event) =>
                      setEditPrice(Number(event.target.value))
                    }
                    className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-sm font-black text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="scan-cost-price"
                    className="mb-1 flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300"
                  >
                    {t('scanner.costPrice')}
                    {isSuggestion && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-black normal-case text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        {t('provenance.suggestedShort')}
                      </span>
                    )}
                  </label>
                  <input
                    id="scan-cost-price"
                    type="number"
                    min="0"
                    step="0.01"
                    value={editCostPrice}
                    onChange={(event) =>
                      setEditCostPrice(Number(event.target.value))
                    }
                    className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-sm font-black text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="scan-category"
                    className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300"
                  >
                    {t('scanner.category')}
                  </label>
                  <select
                    id="scan-category"
                    value={editCategory}
                    onChange={(event) => setEditCategory(event.target.value)}
                    className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {CATEGORIES.filter((category) => category !== 'All').map(
                      (category) => (
                        <option key={category} value={category}>
                          {t(categoryTranslationKey(category))}
                        </option>
                      )
                    )}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="scan-unit"
                    className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300"
                  >
                    {t('scanner.unit')}
                  </label>
                  <select
                    id="scan-unit"
                    value={editUnit}
                    onChange={(event) => setEditUnit(event.target.value)}
                    className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {UNIT_OPTIONS.map((unit) => (
                      <option key={unit} value={unit}>
                        {t(unitTranslationKey(unit))}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="scan-stock"
                    className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300"
                  >
                    {t('scanner.stockQuantity')}
                  </label>
                  <input
                    id="scan-stock"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={editStock}
                    onChange={(event) => setEditStock(event.target.value)}
                    className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-sm font-black text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="scan-min-stock"
                    className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300"
                  >
                    {t('scanner.minStock')}
                  </label>
                  <input
                    id="scan-min-stock"
                    type="number"
                    min="0"
                    step="1"
                    value={editMinStock}
                    onChange={(event) =>
                      setEditMinStock(Number(event.target.value))
                    }
                    className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-sm font-black text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="scan-expiry"
                  className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300"
                >
                  {t('scanner.expiryDate')}
                </label>
                <input
                  id="scan-expiry"
                  type="date"
                  value={editExpiry}
                  onChange={(event) => setEditExpiry(event.target.value)}
                  className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                {!editExpiry && (
                  <p className="mt-1 text-[11px] leading-relaxed text-amber-700 dark:text-amber-400">
                    {t('scanner.expiryMissingHint')}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="scan-barcode"
                    className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300"
                  >
                    {t('scanner.barcode')}
                  </label>
                  <input
                    id="scan-barcode"
                    type="text"
                    value={editBarcode}
                    onChange={(event) => setEditBarcode(event.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 font-mono text-xs text-slate-700 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  />
                </div>

                <div>
                  <label
                    htmlFor="scan-batch"
                    className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300"
                  >
                    {t('scanner.batchNumber')}
                  </label>
                  <input
                    id="scan-batch"
                    type="text"
                    value={editBatch}
                    onChange={(event) => setEditBatch(event.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 font-mono text-xs text-slate-700 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleSaveToInventory}
                  disabled={isSaving}
                  className="flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-black text-white shadow-md transition-all hover:bg-emerald-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Check className="h-5 w-5 stroke-[2.5px]" />
                  <span>
                    {isSaving
                      ? t('common.saving')
                      : isInventoryMatch
                      ? t('scanner.updateItem')
                      : t('scanner.addToStock')}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleResetScan}
                  className="min-h-[50px] rounded-xl bg-slate-100 px-4 text-xs font-bold text-slate-700 active:scale-95 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                >
                  {t('common.cancel')}
                </button>
              </div>

              {saveSuccess && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-400 bg-emerald-50 p-3 text-xs font-bold text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">
                  <span>{t('scanner.savedSuccess')}</span>
                  <button
                    type="button"
                    onClick={handleResetScan}
                    className="font-black text-emerald-800 underline dark:text-emerald-300"
                  >
                    {t('scanner.scanNext')} &rarr;
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
