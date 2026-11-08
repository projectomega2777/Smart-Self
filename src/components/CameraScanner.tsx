'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  Upload,
  RefreshCw,
  CheckCircle,
  AlertCircle,
  QrCode,
  Barcode,
  Search,
  Plus,
  Minus,
  Sparkles,
  ArrowRight,
  Layers,
  Check,
  RotateCcw,
  Tag,
  Calendar,
  Zap,
  Info,
} from 'lucide-react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { useInventory } from '@/context/InventoryContext';
import { useLanguage } from '@/context/LanguageContext';
import { InventoryItem } from '@/lib/types';
import { CATEGORIES } from '@/lib/sample-data';
import { formatCurrency, triggerHaptic } from '@/lib/utils';
import { StorageService } from '@/lib/storage';
import { analyzeDecodedCode, DecodedScanResult } from '@/lib/barcode-lookup';
import { isNativePlatform, takeNativePhoto } from '@/lib/capacitor-bridge';

// Simple pleasant audio beep on successful scan using Web Audio API
function playScanBeep() {
  try {
    const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime); // A5 note
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch {
    // ignore audio block
  }
}

export function CameraScanner() {
  const { items, store, adjustStock, addItem, updateItem } = useInventory();
  const { t } = useLanguage();

  // Mode: 'camera' | 'manual' | 'ocr'
  const [activeTab, setActiveTab] = useState<'camera' | 'manual' | 'ocr'>('camera');
  const [useNativeCamera, setUseNativeCamera] = useState<boolean>(false);

  useEffect(() => {
    setUseNativeCamera(isNativePlatform());
  }, []);

  // Scanner state
  const [isScanning, setIsScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<Array<{ id: string; label: string }>>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');

  // Scanned result state
  const [scanResult, setScanResult] = useState<DecodedScanResult | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Editable item form for new/matched item
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('Packaged Foods');
  const [editPrice, setEditPrice] = useState<number>(30);
  const [editCostPrice, setEditCostPrice] = useState<number>(25);
  const [editQty, setEditQty] = useState<number>(1);
  const [editUnit, setEditUnit] = useState('pack');
  const [editExpiry, setEditExpiry] = useState('');
  const [editBarcode, setEditBarcode] = useState('');

  // Manual code input
  const [manualCode, setManualCode] = useState('');

  // OCR state for Tab 3
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [capturedOcrImage, setCapturedOcrImage] = useState<string | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ocrFileInputRef = useRef<HTMLInputElement | null>(null);
  const isStartingRef = useRef(false);

  // Initialize camera list
  useEffect(() => {
    let isMounted = true;

    async function loadCameras() {
      try {
        const devices = await Html5Qrcode.getCameras();
        if (isMounted && devices && devices.length > 0) {
          setCameras(devices);
          // Prefer environment / back camera if labeled
          const backCam = devices.find(
            (d) =>
              d.label.toLowerCase().includes('back') ||
              d.label.toLowerCase().includes('environment') ||
              d.label.toLowerCase().includes('rear')
          );
          setSelectedCameraId(backCam ? backCam.id : devices[0].id);
        }
      } catch (err: any) {
        console.warn('Could not enumerate cameras:', err);
      }
    }

    loadCameras();

    return () => {
      isMounted = false;
      stopScanner();
    };
  }, []);

  // Auto-start scanner when tab is 'camera' and camera is selected
  useEffect(() => {
    if (activeTab === 'camera' && !scanResult) {
      startScanner();
    } else {
      stopScanner();
    }

    return () => {
      stopScanner();
    };
  }, [activeTab, selectedCameraId, scanResult]);

  const startCamera = async () => {
    await startScanner();
  };

  const handleNativeCapture = async () => {
    triggerHaptic(30);
    setCameraError(null);
    try {
      const result = await takeNativePhoto();
      if (result && result.dataUrl) {
        if (!scannerRef.current) {
          scannerRef.current = new Html5Qrcode('kirana-qr-reader', { verbose: false });
        }
        const res = await fetch(result.dataUrl);
        const blob = await res.blob();
        const file = new File([blob], 'native-scan.jpg', { type: 'image/jpeg' });
        const decodedText = await scannerRef.current.scanFile(file, true);
        handleSuccessfulScan(decodedText);
      }
    } catch (err: any) {
      console.warn('Native camera capture error:', err);
      setCameraError('No barcode or QR code detected in the captured photo. Please try again.');
    }
  };

  const startScanner = async () => {
    if (scannerRef.current?.isScanning || isStartingRef.current) return;
    isStartingRef.current = true;
    setCameraError(null);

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
          // Frame scan error - ignore frame by frame
        }
      );

      setIsScanning(true);
    } catch (err: any) {
      console.warn('Failed to start camera scanner:', err);
      setIsScanning(false);
      setCameraError(
        'Unable to access camera. Please allow camera permissions in your browser, or upload an image file below.'
      );
    } finally {
      isStartingRef.current = false;
    }
  };

  const stopScanner = async () => {
    if (scannerRef.current && scannerRef.current.isScanning) {
      try {
        await scannerRef.current.stop();
      } catch (e) {
        // already stopped
      }
    }
    setIsScanning(false);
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

    if (analysis.kind === 'inventory_match' && analysis.inventoryItem) {
      const it = analysis.inventoryItem;
      setEditName(it.name);
      setEditCategory(it.category);
      setEditPrice(it.selling_price);
      setEditCostPrice(it.cost_price);
      setEditQty(it.current_stock);
      setEditUnit(it.unit);
      setEditExpiry(it.expiry_date);
      setEditBarcode(it.batch_number || it.id);
    } else if (analysis.item) {
      const it = analysis.item;
      setEditName(it.name);
      setEditCategory(it.category);
      setEditPrice(it.selling_price);
      setEditCostPrice(it.cost_price);
      setEditQty(it.current_stock);
      setEditUnit(it.unit);
      setEditExpiry(it.expiry_date);
      setEditBarcode(it.batch_number);
    }
  };

  // Upload barcode/QR image file
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    triggerHaptic(20);
    setCameraError(null);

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
    } catch (err: any) {
      console.warn('File QR/Barcode scan failed:', err);
      setCameraError('No barcode or QR code was detected in that image. Please ensure the code is clear and well-lit.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Manual code submit
  const handleManualLookup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    handleSuccessfulScan(manualCode.trim());
  };

  // Save reviewed item to Inventory
  const handleSaveToInventory = async () => {
    if (!editName.trim()) return;
    setIsSaving(true);
    triggerHaptic(35);

    try {
      if (scanResult?.kind === 'inventory_match' && scanResult.inventoryItem) {
        // Update existing item
        await updateItem({
          ...scanResult.inventoryItem,
          name: editName.trim(),
          category: editCategory,
          selling_price: editPrice,
          cost_price: editCostPrice,
          current_stock: editQty,
          unit: editUnit,
          expiry_date: editExpiry || scanResult.inventoryItem.expiry_date,
          batch_number: editBarcode || scanResult.inventoryItem.batch_number,
        });
      } else {
        // Add new item
        await addItem({
          store_id: store.id,
          name: editName.trim(),
          category: editCategory,
          current_stock: editQty,
          min_stock_threshold: Math.max(3, Math.round(editQty * 0.3)),
          unit: editUnit,
          cost_price: editCostPrice,
          selling_price: editPrice,
          expiry_date: editExpiry || new Date(Date.now() + 90 * 86400000).toISOString().split('T')[0],
          batch_number: editBarcode || `B-${Date.now().toString().slice(-6)}`,
        });
      }

      setSaveSuccess(true);
    } catch (e: any) {
      console.error('Error saving item:', e);
    } finally {
      setIsSaving(false);
    }
  };

  // Quick stock adjuster for matched inventory item
  const handleQuickAdjust = async (delta: number) => {
    if (!scanResult?.inventoryItem) return;
    triggerHaptic(25);
    await adjustStock(scanResult.inventoryItem.id, delta);
    setEditQty((prev) => Math.max(0, prev + delta));
  };

  const handleResetScan = () => {
    triggerHaptic(15);
    setScanResult(null);
    setSaveSuccess(false);
    setCameraError(null);
    setManualCode('');
    setCapturedOcrImage(null);
    setOcrError(null);
  };

  // OCR handler for Tab 3 (real photo OCR without random fake fallback)
  const handleOcrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    triggerHaptic(20);
    setOcrLoading(true);
    setOcrError(null);

    const reader = new FileReader();
    reader.onload = async (event) => {
      const dataUrl = event.target?.result as string;
      setCapturedOcrImage(dataUrl);

      try {
        const res = await fetch('/api/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: dataUrl }),
        });

        const data = await res.json();
        if (data.success && data.result) {
          setEditName(data.result.title);
          setEditQty(data.result.quantity || 1);
          setEditUnit(data.result.unit || 'pack');
          setEditExpiry(data.result.expiry_date);
          setEditCategory(data.result.category || 'Dairy & Bakery');
          setEditPrice(data.result.mrp || 30);
          setEditCostPrice(data.result.cost_price || 25);
          setEditBarcode(data.result.batch_number || '');
          setScanResult({
            kind: 'generic',
            rawCode: 'OCR Image',
            note: 'Text recognized from packaging label',
          });
        } else {
          setOcrError(
            data.error ||
              'Could not extract text automatically. You can switch to the Barcode / QR Scanner or enter details manually.'
          );
        }
      } catch (err: any) {
        setOcrError('OCR processing failed. Please use QR / Barcode scanning or enter item manually.');
      } finally {
        setOcrLoading(false);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-4">
      {/* Hidden file inputs */}
      <input
        type="file"
        ref={fileInputRef}
        accept="image/*"
        onChange={handleFileUpload}
        className="hidden"
      />
      <input
        type="file"
        ref={ocrFileInputRef}
        accept="image/*"
        onChange={handleOcrUpload}
        className="hidden"
      />

      {/* Mode Navigation Tabs */}
      <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-2xl border border-slate-200 dark:border-slate-700">
        <button
          type="button"
          onClick={() => {
            triggerHaptic(15);
            setActiveTab('camera');
            handleResetScan();
          }}
          className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'camera'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Camera className="w-4 h-4 text-emerald-600" />
          <span>QR &amp; Barcode Camera</span>
        </button>

        <button
          type="button"
          onClick={() => {
            triggerHaptic(15);
            setActiveTab('manual');
            handleResetScan();
          }}
          className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'manual'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Barcode className="w-4 h-4 text-blue-600" />
          <span>Manual / Gun</span>
        </button>

        <button
          type="button"
          onClick={() => {
            triggerHaptic(15);
            setActiveTab('ocr');
            handleResetScan();
          }}
          className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'ocr'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Sparkles className="w-4 h-4 text-purple-600" />
          <span>Label OCR</span>
        </button>
      </div>

      {/* TAB 1: Live QR & Barcode Camera */}
      {activeTab === 'camera' && !scanResult && (
        <div className="space-y-3">
          {/* Viewfinder Card */}
          <div className="relative w-full bg-slate-950 rounded-3xl overflow-hidden border-2 border-slate-700 shadow-2xl flex flex-col items-center justify-center min-h-[320px]">
            {/* Target element for html5-qrcode */}
            <div
              id="kirana-qr-reader"
              className="w-full h-full max-h-[380px] overflow-hidden"
              style={{ minHeight: '300px' }}
            />

            {/* Camera Controls Overlay */}
            <div className="absolute top-3 inset-x-3 flex items-center justify-between pointer-events-auto z-10">
              <span className="text-[11px] font-bold text-white bg-slate-900/80 backdrop-blur-md px-3 py-1 rounded-full border border-slate-700/80 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                Live QR &amp; Barcode Reader
              </span>

              {cameras.length > 1 && (
                <select
                  value={selectedCameraId}
                  onChange={(e) => setSelectedCameraId(e.target.value)}
                  className="text-[11px] font-semibold bg-slate-900/90 text-white rounded-xl px-2.5 py-1 border border-slate-700 outline-none backdrop-blur-md"
                >
                  {cameras.map((c, i) => (
                    <option key={c.id} value={c.id}>
                      {c.label || `Camera ${i + 1}`}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Center Reticle Box */}
            <div className="absolute pointer-events-none inset-0 flex items-center justify-center">
              <div className="w-64 h-64 border-2 border-dashed border-emerald-400/80 rounded-2xl relative flex flex-col justify-between p-2">
                <div className="flex justify-between">
                  <div className="w-5 h-5 border-t-4 border-l-4 border-emerald-400" />
                  <div className="w-5 h-5 border-t-4 border-r-4 border-emerald-400" />
                </div>
                <div className="text-center">
                  <span className="bg-slate-950/80 text-emerald-300 text-[10px] font-extrabold px-3 py-1 rounded-full uppercase tracking-wider backdrop-blur-sm border border-emerald-500/30">
                    Align QR / Barcode
                  </span>
                </div>
                <div className="flex justify-between">
                  <div className="w-5 h-5 border-b-4 border-l-4 border-emerald-400" />
                  <div className="w-5 h-5 border-b-4 border-r-4 border-emerald-400" />
                </div>
              </div>
            </div>
          </div>

          {/* Action Row */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                fileInputRef.current?.click();
              }}
              className="flex-1 min-h-[48px] px-4 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-slate-800 dark:text-white font-bold text-xs flex items-center justify-center gap-2 border border-slate-200 dark:border-slate-700 shadow-sm active:scale-95 transition-all"
            >
              <Upload className="w-4 h-4 text-emerald-600" />
              <span>Scan Barcode / QR from Image</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                stopScanner().then(() => startScanner());
              }}
              className="min-h-[48px] px-4 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center justify-center gap-1.5 border border-slate-200 dark:border-slate-700 shadow-sm active:scale-95 transition-all"
              title="Restart Camera"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Restart</span>
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: Manual Code Input / Laser Gun Entry */}
      {activeTab === 'manual' && !scanResult && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Barcode className="w-4 h-4 text-blue-600" />
              <span>Barcode &amp; Code Lookup</span>
            </h3>
            <p className="text-xs text-slate-500">
              Type or scan with a USB/Bluetooth barcode gun. Press Enter to lookup instantly.
            </p>
          </div>

          <form onSubmit={handleManualLookup} className="space-y-3">
            <div className="relative">
              <input
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Enter Barcode / Batch Number (e.g. 8901030382345)"
                className="w-full min-h-[50px] pl-4 pr-12 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-mono text-sm outline-none focus:border-blue-600"
                autoFocus
              />
              <button
                type="submit"
                className="absolute inset-y-1.5 right-1.5 px-3 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-lg flex items-center gap-1 active:scale-95"
              >
                <span>Lookup</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>

          {/* Quick Barcode Testing Buttons */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="text-[11px] font-semibold text-slate-500">Quick FMCG Barcode Test:</div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { code: '8901030382345', label: 'Tata Salt' },
                { code: '8901063012110', label: 'Parle-G' },
                { code: '8901030383120', label: 'Maggi' },
                { code: '8901262010106', label: 'Amul Butter' },
              ].map((b) => (
                <button
                  key={b.code}
                  type="button"
                  onClick={() => {
                    setManualCode(b.code);
                    handleSuccessfulScan(b.code);
                  }}
                  className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:text-blue-600 border border-slate-200 dark:border-slate-700"
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Real Packaging Label OCR */}
      {activeTab === 'ocr' && !scanResult && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-purple-600" />
              <span>Label &amp; Expiry Photo OCR</span>
            </h3>
            <p className="text-xs text-slate-500">
              Upload a clear photo of printed text (e.g. USE BY 15/12/2026, MRP Rs. 50).
            </p>
          </div>

          <div
            onClick={() => ocrFileInputRef.current?.click()}
            className="border-2 border-dashed border-purple-300 dark:border-purple-800/80 hover:border-purple-500 rounded-2xl p-8 text-center cursor-pointer bg-purple-50/30 dark:bg-purple-950/20 transition-all space-y-2"
          >
            {ocrLoading ? (
              <div className="flex flex-col items-center gap-2 py-4">
                <RefreshCw className="w-8 h-8 text-purple-600 animate-spin" />
                <span className="text-xs font-bold text-purple-900 dark:text-purple-200">
                  Reading packaging text...
                </span>
              </div>
            ) : (
              <>
                <div className="w-12 h-12 rounded-2xl bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300 flex items-center justify-center mx-auto shadow-sm">
                  <Upload className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Select or Take a Packaging Photo
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Click to browse or use your phone camera
                  </div>
                </div>
              </>
            )}
          </div>

          {ocrError && (
            <div className="bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">{ocrError}</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('manual')}
                  className="mt-1 text-purple-700 dark:text-purple-400 font-bold hover:underline block"
                >
                  Enter item details manually &rarr;
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Camera / Scan Errors */}
      {cameraError && !scanResult && (
        <div className="bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-2xl p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">{cameraError}</p>
            <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
              Tip: You can use the &quot;Scan from Image&quot; button to select a picture, or switch to the &quot;Manual / Gun&quot; tab.
            </p>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* SCANNED RESULT SHEET (MATCHED OR NEW)                     */}
      {/* ========================================================= */}
      {scanResult && (
        <div className="bg-white dark:bg-slate-900 border-2 border-emerald-500 rounded-3xl p-5 shadow-xl space-y-4 animate-in fade-in duration-200">
          {/* Header Row */}
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <span className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                <CheckCircle className="w-6 h-6 stroke-[2.2px]" />
              </span>
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {scanResult.kind === 'inventory_match'
                    ? 'Found in Store Inventory!'
                    : scanResult.kind === 'catalog_match'
                    ? 'FMCG Product Identified'
                    : scanResult.kind === 'upi_qr'
                    ? 'UPI Merchant QR Code'
                    : 'Scanned Code Ready'}
                </h3>
                <span className="text-xs text-slate-500 font-medium">
                  {scanResult.note || `Code: ${scanResult.rawCode}`}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleResetScan}
              className="min-h-[42px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1 active:scale-95"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Scan Next</span>
            </button>
          </div>

          {/* UPI QR Display Card */}
          {scanResult.kind === 'upi_qr' && scanResult.upi && (
            <div className="p-4 bg-emerald-50 dark:bg-emerald-950/40 rounded-2xl border border-emerald-200 dark:border-emerald-800 space-y-2">
              <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                UPI Payee: <strong className="text-base">{scanResult.upi.pn}</strong>
              </div>
              <div className="text-xs font-mono text-slate-600 dark:text-slate-300">
                VPA: {scanResult.upi.pa}
              </div>
              {scanResult.upi.am && (
                <div className="text-sm font-bold text-emerald-700">
                  Amount: ₹{scanResult.upi.am}
                </div>
              )}
            </div>
          )}

          {/* If Found in Inventory: Show Quick Stock Adjuster */}
          {scanResult.kind === 'inventory_match' && scanResult.inventoryItem && (
            <div className="p-4 bg-blue-50/60 dark:bg-blue-950/30 rounded-2xl border border-blue-200 dark:border-blue-900 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-blue-900 dark:text-blue-200">
                    Current Stock in Store
                  </div>
                  <div className="text-2xl font-black text-slate-900 dark:text-white">
                    {editQty}{' '}
                    <span className="text-sm font-semibold text-slate-500">{editUnit}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleQuickAdjust(-1)}
                    className="w-11 h-11 rounded-xl bg-white dark:bg-slate-800 text-slate-800 dark:text-white font-bold flex items-center justify-center border border-slate-300 dark:border-slate-700 shadow-sm active:scale-90"
                    title="Decrease Stock by 1"
                  >
                    <Minus className="w-5 h-5 stroke-[2.5px]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickAdjust(1)}
                    className="w-11 h-11 rounded-xl bg-emerald-600 text-white font-bold flex items-center justify-center shadow-md active:scale-90"
                    title="Increase Stock by 1"
                  >
                    <Plus className="w-5 h-5 stroke-[2.5px]" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Product Details Form */}
          {scanResult.kind !== 'upi_qr' && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-1">
                  Product Name (सामान का नाम)
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="e.g. Tata Salt 1kg"
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-bold text-sm outline-none focus:border-emerald-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-1">
                    Selling Price / MRP (₹)
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={editPrice}
                    onChange={(e) => setEditPrice(Number(e.target.value))}
                    className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-black text-sm outline-none focus:border-emerald-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-1">
                    Cost Price (₹)
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={editCostPrice}
                    onChange={(e) => setEditCostPrice(Number(e.target.value))}
                    className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-black text-sm outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-1">
                    Category (श्रेणी)
                  </label>
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-bold text-xs outline-none focus:border-emerald-600"
                  >
                    {CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-1">
                    Expiry Date (तारीख)
                  </label>
                  <input
                    type="date"
                    value={editExpiry}
                    onChange={(e) => setEditExpiry(e.target.value)}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-bold text-xs outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-1">
                  Barcode / Batch Code
                </label>
                <input
                  type="text"
                  value={editBarcode}
                  onChange={(e) => setEditBarcode(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-mono text-xs outline-none focus:border-emerald-600"
                />
              </div>

              {/* Action Buttons */}
              <div className="pt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveToInventory}
                  disabled={isSaving || !editName.trim()}
                  className="flex-1 min-h-[50px] bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm rounded-xl shadow-md flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50"
                >
                  <Check className="w-5 h-5 stroke-[2.5px]" />
                  <span>
                    {isSaving
                      ? 'Saving...'
                      : scanResult.kind === 'inventory_match'
                      ? 'Update Item in Inventory'
                      : 'Add to Store Stock'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleResetScan}
                  className="min-h-[50px] px-4 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs rounded-xl active:scale-95"
                >
                  Cancel
                </button>
              </div>

              {saveSuccess && (
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-400 rounded-xl text-emerald-900 dark:text-emerald-200 text-xs font-bold flex items-center justify-between">
                  <span>✅ Saved to inventory successfully!</span>
                  <button
                    type="button"
                    onClick={handleResetScan}
                    className="underline text-emerald-800 dark:text-emerald-300 font-black"
                  >
                    Scan Next &rarr;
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
