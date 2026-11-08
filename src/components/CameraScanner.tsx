'use client';

import React, { useState, useRef, useEffect } from 'react';
import {
  Camera,
  Upload,
  RefreshCw,
  CheckCircle,
  AlertTriangle,
  Sparkles,
  Zap,
  ArrowRight,
  RotateCcw,
  Tag,
  Calendar,
  Layers,
} from 'lucide-react';
import { OcrExtractionResult, InventoryItem } from '@/lib/types';
import { CATEGORIES } from '@/lib/sample-data';
import { formatCurrency, triggerHaptic } from '@/lib/utils';
import { StorageService } from '@/lib/storage';
import { isNativePlatform, takeNativePhoto, pickNativePhoto, processOcrRequest } from '@/lib/capacitor-bridge';

export function CameraScanner() {
  const [hasCamera, setHasCamera] = useState<boolean | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [extractedResult, setExtractedResult] = useState<OcrExtractionResult | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [useNativeCamera, setUseNativeCamera] = useState<boolean>(false);

  // Check if we're on native platform
  useEffect(() => {
    setUseNativeCamera(isNativePlatform());
  }, []);

  // Editable fields for review before saving
  const [editTitle, setEditTitle] = useState('');
  const [editQty, setEditQty] = useState<number>(1);
  const [editUnit, setEditUnit] = useState('pack');
  const [editExpiry, setEditExpiry] = useState('');
  const [editCategory, setEditCategory] = useState('Dairy & Bakery');
  const [editSellingPrice, setEditSellingPrice] = useState<number>(28);
  const [editCostPrice, setEditCostPrice] = useState<number>(25);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Initialize camera
  const startCamera = async () => {
    // On native platform, don't auto-start WebRTC (use native camera button instead)
    if (useNativeCamera) {
      setHasCamera(true);
      setCameraActive(false);
      return;
    }
    try {
      setErrorMessage(null);
      if (videoRef.current?.srcObject) {
        const stream = videoRef.current.srcObject as MediaStream;
        stream.getTracks().forEach((track) => track.stop());
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: facingMode,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
        setCameraActive(true);
        setHasCamera(true);
      }
    } catch (err: any) {
      console.warn('Camera access error:', err);
      setHasCamera(false);
      setCameraActive(false);
      setErrorMessage('Camera access was not permitted or is not available. You can upload an image or select a sample package below.');
    }
  };

  const stopCamera = () => {
    if (videoRef.current?.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    startCamera();
    return () => {
      stopCamera();
    };
  }, [facingMode]);

  // Capture photo from video stream
  const capturePhoto = () => {
    triggerHaptic(30);
    if (!videoRef.current) return;

    const video = videoRef.current;
    const canvas = canvasRef.current || document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      setCapturedImage(dataUrl);
      stopCamera();
      processOcr({ image: dataUrl });
    }
  };

  // Upload file handler
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    triggerHaptic(20);
    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string;
      setCapturedImage(dataUrl);
      stopCamera();
      processOcr({ image: dataUrl });
    };
    reader.readAsDataURL(file);
  };

  // Process sample package (Instant 1-tap testing)
  const handleSampleSelect = (sampleType: string) => {
    triggerHaptic(20);
    setCapturedImage(null);
    stopCamera();
    processOcr({ sampleType });
  };

  // Call OCR Service Route (with native APK fallback)
  const processOcr = async (payload: { image?: string; sampleType?: string; textOverride?: string }) => {
    setIsScanning(true);
    setErrorMessage(null);
    setSaveSuccess(false);

    try {
      const data = await processOcrRequest(payload);
      if (data.success && data.result) {
        setExtractedResult(data.result);
        setEditTitle(data.result.title);
        setEditQty(typeof data.result.quantity === 'number' ? data.result.quantity : 1);
        setEditUnit(data.result.unit || 'pack');
        setEditExpiry(data.result.expiry_date);
        setEditCategory(data.result.category || 'Dairy & Bakery');
        setEditSellingPrice(data.result.mrp || 28);
        setEditCostPrice(data.result.cost_price || 25);
      } else {
        throw new Error(data.error || 'Failed to parse text from scan');
      }
    } catch (err: any) {
      console.error('Scan processing error:', err);
      setErrorMessage('OCR processing could not read the text. Please retry or adjust lighting.');
    } finally {
      setIsScanning(false);
    }
  };

  // Save reviewed item to Inventory
  const handleSaveToInventory = async () => {
    if (!editTitle.trim()) return;
    triggerHaptic(40);

    const store = StorageService.getLocalStore();
    const newItem: Omit<InventoryItem, 'id'> = {
      store_id: store.id,
      name: editTitle.trim(),
      category: editCategory,
      current_stock: editQty,
      min_stock_threshold: Math.max(3, Math.round(editQty * 0.4)),
      unit: editUnit,
      cost_price: editCostPrice,
      selling_price: editSellingPrice,
      expiry_date: editExpiry,
      batch_number: extractedResult?.batch_number || `B-${Math.floor(1000 + Math.random() * 9000)}`,
    };

    await StorageService.addItem(newItem);
    setSaveSuccess(true);
  };

  const handleResetScan = () => {
    triggerHaptic(15);
    setExtractedResult(null);
    setCapturedImage(null);
    setSaveSuccess(false);
    setErrorMessage(null);
    if (!useNativeCamera) {
      startCamera();
    }
  };

  // Native camera capture handler (Android)
  const handleNativeCapture = async () => {
    triggerHaptic(30);
    setErrorMessage(null);
    try {
      const result = await takeNativePhoto();
      if (result) {
        setCapturedImage(result.dataUrl);
        processOcr({ image: result.dataUrl });
      }
    } catch (err: any) {
      setErrorMessage('Camera access was not permitted or is not available. You can upload an image or select a sample package below.');
    }
  };

  // Native gallery pick handler (Android)
  const handleNativePick = async () => {
    triggerHaptic(20);
    setErrorMessage(null);
    try {
      const result = await pickNativePhoto();
      if (result) {
        setCapturedImage(result.dataUrl);
        processOcr({ image: result.dataUrl });
      }
    } catch (err: any) {
      setErrorMessage('Could not access photos. Please check permissions.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Hidden file input */}
      <input
        type="file"
        ref={fileInputRef}
        accept="image/*"
        capture="environment"
        onChange={handleFileUpload}
        className="hidden"
      />
      <canvas ref={canvasRef} className="hidden" />

      {/* Main Viewfinder / Image Box */}
      <div className="relative w-full aspect-[4/3] bg-black rounded-3xl overflow-hidden shadow-xl border-2 border-slate-700 flex flex-col items-center justify-center">
        {/* Live Video */}
        {cameraActive && !capturedImage && (
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
          />
        )}

        {/* Captured Image Preview */}
        {capturedImage && (
          <img
            src={capturedImage}
            alt="Scanned Package"
            className="w-full h-full object-cover"
          />
        )}

        {/* Laser Scanning Animation */}
        {isScanning && (
          <div className="absolute inset-0 bg-emerald-950/40 backdrop-blur-[1px] flex flex-col items-center justify-center z-20">
            <div className="w-full h-1 bg-emerald-400 shadow-[0_0_15px_#4ade80] absolute animate-bounce" />
            <div className="bg-slate-900/90 text-white px-4 py-2.5 rounded-2xl flex items-center gap-2 border border-emerald-500 shadow-2xl">
              <Sparkles className="w-5 h-5 text-emerald-400 animate-spin" />
              <span className="text-sm font-bold">Scanning with Cloud Vision OCR...</span>
            </div>
          </div>
        )}

        {/* Target Guide Reticle */}
        {!isScanning && !extractedResult && (
          <div className="absolute inset-8 border-2 border-dashed border-emerald-400/70 rounded-2xl pointer-events-none flex flex-col justify-between p-3">
            <div className="flex justify-between">
              <div className="w-4 h-4 border-t-4 border-l-4 border-emerald-400" />
              <div className="w-4 h-4 border-t-4 border-r-4 border-emerald-400" />
            </div>
            <div className="text-center">
              <span className="bg-black/70 text-white text-[11px] font-bold px-3 py-1 rounded-full uppercase tracking-wider backdrop-blur-sm">
                Point at Expiry &amp; MRP (तारीख और भाव)
              </span>
            </div>
            <div className="flex justify-between">
              <div className="w-4 h-4 border-b-4 border-l-4 border-emerald-400" />
              <div className="w-4 h-4 border-b-4 border-r-4 border-emerald-400" />
            </div>
          </div>
        )}

        {/* Camera Flip Control */}
        {cameraActive && !capturedImage && (
          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
            }}
            className="absolute top-3 right-3 w-11 h-11 rounded-full bg-black/60 text-white flex items-center justify-center backdrop-blur-md active:scale-90 transition-transform z-10"
            aria-label="Switch camera"
          >
            <RotateCcw className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Camera Capture & Upload Buttons - Large 48px+ Touch Targets */}
      {!extractedResult && (
        <div className="flex items-center justify-center gap-4 py-2">
          {/* Native Camera: Show dedicated buttons */}
          {useNativeCamera ? (
            <>
              {/* Gallery Pick Button */}
              <button
                type="button"
                onClick={handleNativePick}
                className="min-h-[52px] px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-white font-bold text-xs flex items-center gap-2 border-2 border-slate-300 dark:border-slate-700 active:scale-95 transition-transform"
              >
                <Upload className="w-5 h-5" />
                <span>Gallery</span>
              </button>

              {/* Native Camera Capture Button (64px) */}
              <button
                type="button"
                onClick={handleNativeCapture}
                className="w-16 h-16 rounded-full bg-emerald-600 hover:bg-emerald-500 border-4 border-white shadow-xl flex items-center justify-center text-white active:scale-90 transition-transform ring-4 ring-emerald-300"
                aria-label="Take picture"
              >
                <Camera className="w-8 h-8 stroke-[2.4px]" />
              </button>

              {/* File Upload Fallback */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(15);
                  fileInputRef.current?.click();
                }}
                className="min-h-[52px] px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-white font-bold text-xs flex items-center gap-2 border-2 border-slate-300 dark:border-slate-700 active:scale-95 transition-transform"
              >
                <RefreshCw className="w-5 h-5" />
                <span>File</span>
              </button>
            </>
          ) : (
            <>
              {/* Web Camera: Original WebRTC buttons */}
              {/* File Upload Button (Min 48px) */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              fileInputRef.current?.click();
            }}
            className="min-h-[52px] px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-white font-bold text-xs flex items-center gap-2 border-2 border-slate-300 dark:border-slate-700 active:scale-95 transition-transform"
          >
            <Upload className="w-5 h-5" />
            <span>Upload Photo</span>
          </button>

          {/* Big Shutter / Capture Button (64px) */}
          {cameraActive ? (
            <button
              type="button"
              onClick={capturePhoto}
              className="w-16 h-16 rounded-full bg-emerald-600 hover:bg-emerald-500 border-4 border-white shadow-xl flex items-center justify-center text-white active:scale-90 transition-transform ring-4 ring-emerald-300"
              aria-label="Take picture"
            >
              <Camera className="w-8 h-8 stroke-[2.4px]" />
            </button>
          ) : (
            <button
              type="button"
              onClick={startCamera}
              className="w-16 h-16 rounded-full bg-emerald-600 hover:bg-emerald-500 border-4 border-white shadow-xl flex items-center justify-center text-white active:scale-90 transition-transform"
              aria-label="Start camera"
            >
              <Camera className="w-8 h-8" />
            </button>
          )}

          {/* Retry / Switch */}
          <button
            type="button"
            onClick={startCamera}
            className="min-h-[52px] px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-white font-bold text-xs flex items-center gap-2 border-2 border-slate-300 dark:border-slate-700 active:scale-95 transition-transform"
          >
            <RefreshCw className="w-5 h-5" />
            <span>Re-aim</span>
          </button>
            </>
          )}
        </div>
      )}

      {/* Error Message */}
      {errorMessage && (
        <div className="bg-amber-50 dark:bg-amber-950/50 border-2 border-amber-400 rounded-2xl p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <p>{errorMessage}</p>
        </div>
      )}

      {/* Quick 1-Tap Sample Packages (Essential for Testing without Camera!) */}
      {!extractedResult && (
        <div className="bg-slate-50 dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 uppercase tracking-wider">
              <Zap className="w-4 h-4 text-amber-500 inline" /> Quick 1-Tap Demo Samples:
            </span>
            <span className="text-[10px] text-slate-500 font-semibold">Test OCR Instantly</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={() => handleSampleSelect('milk')}
              className="min-h-[48px] px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border-2 border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-left active:scale-95 transition-transform"
            >
              <div className="text-xs font-black text-slate-900 dark:text-white leading-tight">🥛 Amul Milk</div>
              <div className="text-[10px] text-red-600 font-bold">Exp: 12 Nov (Urgent)</div>
            </button>
            <button
              type="button"
              onClick={() => handleSampleSelect('bread')}
              className="min-h-[48px] px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border-2 border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-left active:scale-95 transition-transform"
            >
              <div className="text-xs font-black text-slate-900 dark:text-white leading-tight">🍞 Brown Bread</div>
              <div className="text-[10px] text-red-600 font-bold">Exp: 11 Nov (Urgent)</div>
            </button>
            <button
              type="button"
              onClick={() => handleSampleSelect('oil')}
              className="min-h-[48px] px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border-2 border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-left active:scale-95 transition-transform"
            >
              <div className="text-xs font-black text-slate-900 dark:text-white leading-tight">🌻 Fortune Oil</div>
              <div className="text-[10px] text-amber-600 font-bold">Exp: 20 Nov</div>
            </button>
            <button
              type="button"
              onClick={() => handleSampleSelect('invoice')}
              className="min-h-[48px] px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border-2 border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-left active:scale-95 transition-transform"
            >
              <div className="text-xs font-black text-slate-900 dark:text-white leading-tight">📄 Tax Invoice</div>
              <div className="text-[10px] text-emerald-600 font-bold">Surf Excel 10 Pcs</div>
            </button>
          </div>
        </div>
      )}

      {/* Extracted Review & Save Sheet */}
      {extractedResult && (
        <div className="bg-white dark:bg-slate-900 border-2 border-emerald-500 rounded-3xl p-4 shadow-xl space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-950 flex items-center justify-center text-emerald-600">
                <CheckCircle className="w-5 h-5 stroke-[2.5px]" />
              </span>
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  OCR Extracted Successfully!
                </h3>
                <span className="text-[10px] text-emerald-700 font-bold uppercase tracking-wider">
                  Source: {extractedResult.source} ({Math.round(extractedResult.confidence * 100)}% match)
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleResetScan}
              className="min-h-[44px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Scan Another</span>
            </button>
          </div>

          {/* Form Fields for Instant Review */}
          <div className="space-y-3">
            {/* Title */}
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                Extracted Title (सामान का नाम)
              </label>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full min-h-[48px] px-3.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-base font-bold outline-none focus:border-emerald-600"
              />
            </div>

            {/* Quantity, Unit & Expiry Date */}
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                  Quantity
                </label>
                <input
                  type="number"
                  min="1"
                  value={editQty}
                  onChange={(e) => setEditQty(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-full min-h-[48px] px-3 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-base font-bold outline-none focus:border-emerald-600"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                  Unit
                </label>
                <select
                  value={editUnit}
                  onChange={(e) => setEditUnit(e.target.value)}
                  className="w-full min-h-[48px] px-2 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-bold outline-none focus:border-emerald-600"
                >
                  <option value="pack">pack</option>
                  <option value="pcs">pcs</option>
                  <option value="kg">kg</option>
                  <option value="g">g</option>
                  <option value="L">L</option>
                  <option value="ml">ml</option>
                  <option value="box">box</option>
                  <option value="cup">cup</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                  Category
                </label>
                <select
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="w-full min-h-[48px] px-2 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-bold outline-none focus:border-emerald-600"
                >
                  {CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Expiry Date (Crucial Extracted Field) */}
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                Extracted Expiry Date (खराब होने की तारीख) *
              </label>
              <input
                type="date"
                value={editExpiry}
                onChange={(e) => setEditExpiry(e.target.value)}
                className="w-full min-h-[48px] px-3.5 rounded-xl border-2 border-red-500 bg-red-50/40 dark:bg-red-950/20 text-red-950 dark:text-red-200 text-base font-black outline-none focus:border-red-600"
              />
            </div>

            {/* Pricing */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                  Cost Price (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={editCostPrice}
                  onChange={(e) => setEditCostPrice(parseFloat(e.target.value) || 0)}
                  className="w-full min-h-[48px] px-3 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-base font-bold outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                  Selling Price / MRP (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={editSellingPrice}
                  onChange={(e) => setEditSellingPrice(parseFloat(e.target.value) || 0)}
                  className="w-full min-h-[48px] px-3 rounded-xl border-2 border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-950 dark:text-emerald-200 text-base font-black outline-none"
                />
              </div>
            </div>
          </div>

          {/* Save Status / Success Message */}
          {saveSuccess ? (
            <div className="bg-emerald-100 border-2 border-emerald-500 rounded-2xl p-3 flex items-center justify-between text-emerald-950 font-black">
              <span className="flex items-center gap-2">
                <CheckCircle className="w-5 h-5 text-emerald-700" />
                Saved to Inventory! (स्टॉक में जोड़ दिया गया)
              </span>
              <button
                type="button"
                onClick={handleResetScan}
                className="px-3 py-1.5 bg-emerald-700 text-white rounded-xl text-xs font-bold"
              >
                Scan Next Item
              </button>
            </div>
          ) : (
            /* Big 48px Touch Target Save Button */
            <button
              type="button"
              onClick={handleSaveToInventory}
              className="w-full min-h-[52px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-base flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-transform"
            >
              <CheckCircle className="w-5 h-5 stroke-[2.8px]" />
              <span>Confirm &amp; Add to Inventory</span>
            </button>
          )}

          {/* Raw text preview accordion */}
          {extractedResult.raw_text && (
            <details className="text-[11px] text-slate-500 pt-2 border-t border-slate-200 dark:border-slate-800">
              <summary className="cursor-pointer font-bold hover:text-slate-800">
                View Raw OCR Extracted Text
              </summary>
              <pre className="mt-2 p-2.5 bg-slate-100 dark:bg-slate-800 rounded-xl overflow-x-auto text-[10px] text-slate-700 dark:text-slate-300 font-mono whitespace-pre-wrap">
                {extractedResult.raw_text}
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
