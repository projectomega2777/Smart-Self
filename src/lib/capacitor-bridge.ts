/**
 * Capacitor Native Bridge — Abstraction Layer
 * 
 * Provides native Android capabilities when running inside Capacitor,
 * with graceful web browser fallbacks.
 * 
 * SECURITY: No API keys or secrets are imported or exposed here.
 * All OCR processing goes through the hosted server endpoint.
 */

import { Capacitor, registerPlugin } from '@capacitor/core';

// ─── Platform Detection ──────────────────────────────────────────────────────

export const isNativePlatform = (): boolean => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

export const getPlatform = (): string => {
  try {
    return Capacitor.getPlatform(); // 'android' | 'ios' | 'web'
  } catch {
    return 'web';
  }
};

// ─── Haptic Feedback ─────────────────────────────────────────────────────────

export async function nativeHaptic(style: 'light' | 'medium' | 'heavy' = 'medium'): Promise<void> {
  if (isNativePlatform()) {
    try {
      const { Haptics, ImpactStyle } = await import('@capacitor/haptics');
      const styleMap: Record<string, any> = {
        light: ImpactStyle.Light,
        medium: ImpactStyle.Medium,
        heavy: ImpactStyle.Heavy,
      };
      await Haptics.impact({ style: styleMap[style] || ImpactStyle.Medium });
      return;
    } catch (e) {
      console.warn('Capacitor Haptics failed, falling back to navigator.vibrate:', e);
    }
  }
  // Web fallback
  if (typeof window !== 'undefined' && 'vibrate' in navigator) {
    const durationMap: Record<string, number> = { light: 15, medium: 25, heavy: 40 };
    try { navigator.vibrate(durationMap[style] || 25); } catch {}
  }
}

// ─── Camera (Native Capacitor Camera) ────────────────────────────────────────

export interface NativeCameraResult {
  dataUrl: string;
  format: string;
}

export async function takeNativePhoto(): Promise<NativeCameraResult | null> {
  if (!isNativePlatform()) return null;
  
  try {
    const { Camera, CameraResultType, CameraSource, CameraDirection } = await import('@capacitor/camera');
    
    const image = await Camera.getPhoto({
      quality: 85,
      allowEditing: false,
      resultType: CameraResultType.Base64,
      source: CameraSource.Camera,
      direction: CameraDirection.Rear,
      correctOrientation: true,
      width: 1280,
      height: 720,
      promptLabelHeader: 'Scan Package / Invoice',
      promptLabelPhoto: 'Choose from Gallery',
      promptLabelPicture: 'Take Photo',
    });

    if (image.base64String) {
      const format = image.format || 'jpeg';
      return {
        dataUrl: `data:image/${format};base64,${image.base64String}`,
        format,
      };
    }
    return null;
  } catch (err: any) {
    // User cancelled or permission denied
    if (err?.message?.includes('User cancelled') || err?.message?.includes('cancelled')) {
      console.log('Camera cancelled by user');
      return null;
    }
    console.warn('Native camera error:', err);
    throw err;
  }
}

export async function pickNativePhoto(): Promise<NativeCameraResult | null> {
  if (!isNativePlatform()) return null;
  
  try {
    const { Camera, CameraResultType, CameraSource } = await import('@capacitor/camera');
    
    const image = await Camera.getPhoto({
      quality: 85,
      allowEditing: false,
      resultType: CameraResultType.Base64,
      source: CameraSource.Photos,
      correctOrientation: true,
      width: 1280,
      height: 720,
    });

    if (image.base64String) {
      const format = image.format || 'jpeg';
      return {
        dataUrl: `data:image/${format};base64,${image.base64String}`,
        format,
      };
    }
    return null;
  } catch (err: any) {
    if (err?.message?.includes('cancelled')) return null;
    console.warn('Native photo picker error:', err);
    throw err;
  }
}

// ─── Network Status ──────────────────────────────────────────────────────────

export interface NetworkState {
  connected: boolean;
  connectionType: string;
}

export async function getNetworkStatus(): Promise<NetworkState> {
  if (isNativePlatform()) {
    try {
      const { Network } = await import('@capacitor/network');
      const status = await Network.getStatus();
      return {
        connected: status.connected,
        connectionType: status.connectionType,
      };
    } catch {}
  }
  // Web fallback
  return {
    connected: typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true,
    connectionType: 'unknown',
  };
}

export function onNetworkChange(callback: (state: NetworkState) => void): () => void {
  if (isNativePlatform()) {
    let removeListener: (() => void) | null = null;
    
    import('@capacitor/network').then(({ Network }) => {
      Network.addListener('networkStatusChange', (status) => {
        callback({
          connected: status.connected,
          connectionType: status.connectionType,
        });
      }).then((handle) => {
        removeListener = () => handle.remove();
      });
    }).catch(console.warn);
    
    return () => { removeListener?.(); };
  }
  
  // Web fallback
  const onOnline = () => callback({ connected: true, connectionType: 'unknown' });
  const onOffline = () => callback({ connected: false, connectionType: 'none' });
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
  };
}

// ─── App Lifecycle (Back Button, Foreground/Background) ──────────────────────

export function setupBackButtonHandler(handler: () => boolean): () => void {
  if (!isNativePlatform()) return () => {};
  
  let removeListener: (() => void) | null = null;
  
  import('@capacitor/app').then(({ App }) => {
    App.addListener('backButton', ({ canGoBack }) => {
      // handler returns true if it handled the event (e.g., closed a modal)
      const handled = handler();
      if (!handled) {
        if (canGoBack) {
          window.history.back();
        } else {
          // At root — minimize the app instead of exiting
          App.minimizeApp();
        }
      }
    }).then((handle) => {
      removeListener = () => handle.remove();
    });
  }).catch(console.warn);
  
  return () => { removeListener?.(); };
}

export function onAppStateChange(callback: (isActive: boolean) => void): () => void {
  if (!isNativePlatform()) return () => {};
  
  let removeListener: (() => void) | null = null;
  
  import('@capacitor/app').then(({ App }) => {
    App.addListener('appStateChange', ({ isActive }) => {
      callback(isActive);
    }).then((handle) => {
      removeListener = () => handle.remove();
    });
  }).catch(console.warn);
  
  return () => { removeListener?.(); };
}

// ─── Local Notifications ─────────────────────────────────────────────────────

export async function requestNotificationPermission(): Promise<boolean> {
  if (!isNativePlatform()) {
    // Web: use Notification API
    if (typeof Notification !== 'undefined') {
      const result = await Notification.requestPermission();
      return result === 'granted';
    }
    return false;
  }
  
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    const result = await LocalNotifications.requestPermissions();
    return result.display === 'granted';
  } catch {
    return false;
  }
}

export async function scheduleExpiryNotification(
  id: number,
  title: string,
  body: string,
  scheduledAt: Date,
): Promise<void> {
  if (!isNativePlatform()) return;
  
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    await LocalNotifications.schedule({
      notifications: [
        {
          id,
          title,
          body,
          schedule: { at: scheduledAt },
          sound: 'beep.wav',
          smallIcon: 'ic_stat_smartself_notification',
          actionTypeId: 'EXPIRY_ALERT',
          extra: { type: 'expiry_alert' },
        },
      ],
    });
  } catch (e) {
    console.warn('Failed to schedule notification:', e);
  }
}

export async function cancelAllNotifications(): Promise<void> {
  if (!isNativePlatform()) return;
  
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length > 0) {
      await LocalNotifications.cancel(pending);
    }
  } catch (e) {
    console.warn('Failed to cancel notifications:', e);
  }
}

// ─── OCR Processing (Native ML Kit + Web Fallback) ───────────────────────────
// Native Android: uses @capacitor-mlkit/text-recognition (fully offline).
// Web: POSTs to /api/scan (requires server). In static export/APK, server endpoint
// is not available, so native bridge is the primary path on Android.

export type OcrScript = 'latin' | 'devanagari';

/**
 * Recognizes text from a base64 data URL image using native ML Kit (Android)
 * or the server API (web). Never invents text — throws/returns clear failure
 * when recognition is unavailable.
 */
function preprocessImageForOcr(
  dataUrl: string,
  degrees: 0 | 90 | 180 | 270 = 0
): Promise<string> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(dataUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const swap = degrees === 90 || degrees === 270;
      const srcW = swap ? img.height : img.width;
      const srcH = swap ? img.width : img.height;
      // Upscale small/compressed phone photos so text height >= 20px for Tesseract
      const maxSide = Math.max(srcW, srcH);
      const scale = maxSide < 2200 ? Math.min(3, 2400 / maxSide) : 1;
      const outW = Math.round(srcW * scale);
      const outH = Math.round(srcH * scale);

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(outW / 2, outH / 2);
      if (degrees !== 0) {
        ctx.rotate((degrees * Math.PI) / 180);
      }
      ctx.drawImage(
        img,
        -(img.width * scale) / 2,
        -(img.height * scale) / 2,
        img.width * scale,
        img.height * scale
      );

      // Grayscale + contrast stretch so paper shadows whiten and ink sharpens
      try {
        const imgData = ctx.getImageData(0, 0, outW, outH);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          // Contrast stretch around midpoint 145
          const enhanced = Math.max(0, Math.min(255, (gray - 145) * 1.65 + 145));
          d[i] = enhanced;
          d[i + 1] = enhanced;
          d[i + 2] = enhanced;
        }
        ctx.putImageData(imgData, 0, 0);
      } catch {
        // Ignore if canvas is tainted
      }

      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function runBrowserTesseractWithAutoRotate(
  dataUrl: string,
  script: OcrScript
): Promise<string | null> {
  if (typeof window === 'undefined') return null;

  const { createWorker, PSM } = await import('tesseract.js');
  const { parsePurchaseBillLines } = await import('./ocr-parser');
  const lang = script === 'devanagari' ? 'hin+eng' : 'eng';
  const worker = await createWorker(lang);

  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      preserve_interword_spaces: '1',
    });

    const candidates: Array<{ text: string; itemCount: number; confidence: number }> = [];

    const firstImg = await preprocessImageForOcr(dataUrl, 0);
    const first = await worker.recognize(firstImg);
    const firstText = first.data?.text?.trim() || '';
    const firstItems = firstText ? parsePurchaseBillLines(firstText).length : 0;
    const firstConf = Number(first.data?.confidence || 0);

    if (firstText) {
      candidates.push({ text: firstText, itemCount: firstItems, confidence: firstConf });
    }

    // If 0° already yielded >= 2 structured bill items with solid confidence, return immediately.
    if (firstItems >= 2 && firstConf >= 55) {
      return firstText;
    }

    // Sideways portrait photos of landscape bills (90° or 270° rotated): test both.
    for (const deg of [270, 90] as const) {
      const rotated = await preprocessImageForOcr(dataUrl, deg);
      const res = await worker.recognize(rotated);
      const txt = res.data?.text?.trim() || '';
      if (!txt) continue;
      const itemCount = parsePurchaseBillLines(txt).length;
      const confidence = Number(res.data?.confidence || 0);
      candidates.push({ text: txt, itemCount, confidence });
      if (itemCount >= 3 && confidence >= 60) {
        break;
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      if (b.itemCount !== a.itemCount) return b.itemCount - a.itemCount;
      return b.confidence - a.confidence;
    });
    return candidates[0].text;
  } finally {
    await worker.terminate();
  }
}

function getScanApiUrl(): string {
  const base = (process.env.NEXT_PUBLIC_API_BASE_URL || '').trim().replace(/\/$/, '');
  return base ? `${base}/api/scan` : '/api/scan';
}

export async function recognizeTextFromImage(
  dataUrl: string,
  script: OcrScript = 'latin'
): Promise<string> {
  if (isNativePlatform()) {
    // Native Android path using ML Kit Text Recognition
    try {
      const { Filesystem, Directory } = await import('@capacitor/filesystem');
      const { TextRecognition, Script } = await import('@capacitor-mlkit/text-recognition');

      // Strip data URL header
      const base64Data = dataUrl.replace(/^data:image\/[a-zA-Z]+;base64,/, '');
      const fileName = `ocr_${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`;

      // Write to cache directory
      const writeResult = await Filesystem.writeFile({
        path: fileName,
        data: base64Data,
        directory: Directory.Cache,
        recursive: true,
      });

      // Get the file URI for ML Kit
      const uri = writeResult.uri;

      // Process with ML Kit
      const mlScript = script === 'devanagari' ? Script.Devanagari : Script.Latin;
      const result = await TextRecognition.processImage({ path: uri, script: mlScript });

      // Clean up temp file
      try {
        await Filesystem.deleteFile({ path: fileName, directory: Directory.Cache });
      } catch {
        // Ignore cleanup errors
      }

      if (result.text && result.text.trim()) {
        return result.text.trim();
      }
      throw new Error('No text recognized in image');
    } catch (err) {
      console.warn('Native ML Kit OCR failed:', err);
      throw new Error('Native OCR unavailable');
    }
  }

  // Web fallback: POST to /api/scan first, then fall back to local Tesseract.js
  // browser OCR so photo/bill extraction works even when Cloud Vision is
  // unavailable (e.g. 403/unconfigured key or static export).
  let serverError: string | undefined;
  try {
    const res = await fetch(getScanApiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: dataUrl }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.success && data.result?.raw_text) {
        return data.result.raw_text;
      }
      if (data.success && data.result?.title) {
        return data.result.title;
      }
      if (typeof data?.error === 'string' && data.error.trim()) {
        serverError = data.error;
      }
    } else {
      serverError = `Server OCR returned ${res.status}`;
    }
  } catch (err) {
    console.warn('Server OCR request failed, trying browser OCR:', err);
  }

  // Browser-side Tesseract.js fallback (with automatic 90°/270° rotation detection)
  if (typeof window !== 'undefined') {
    try {
      const text = await runBrowserTesseractWithAutoRotate(dataUrl, script);
      if (text) {
        return text;
      }
    } catch (tessErr) {
      console.warn('Browser Tesseract OCR failed:', tessErr);
    }
  }

  throw new Error(
    serverError ||
      'Could not read text from the photo. Try a clearer photo or paste the text below.'
  );
}

export async function processOcrRequest(
  payload: {
    image?: string;
    sampleType?: string;
    textOverride?: string;
    /** Native ML Kit script; defaults to Latin. Web falls back to /api/scan. */
    script?: OcrScript;
  }
): Promise<any> {
  // If we have a sampleType or textOverride, use the local parser directly
  if (payload.sampleType || payload.textOverride) {
    const { parseSmartSelfOcrText } = await import('./ocr-parser');
    const { SAMPLE_OCR_PAYLOADS } = await import('./ocr-samples');
    
    const text = payload.textOverride || 
      (payload.sampleType && SAMPLE_OCR_PAYLOADS[payload.sampleType]) || '';
    
    if (text) {
      const result = parseSmartSelfOcrText(text, 'smartself-ocr-engine');
      return { success: true, result };
    }
  }
  
  // For image-based OCR: on web, check if /api/scan returns pre-parsed billItems
  if (payload.image) {
    try {
      const { parseSmartSelfOcrText, parsePurchaseBillLines } = await import('./ocr-parser');

      let aiError: string | undefined;
      if (!isNativePlatform() || Boolean(process.env.NEXT_PUBLIC_API_BASE_URL)) {
        try {
          const res = await fetch(getScanApiUrl(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: payload.image }),
          });
          if (res.ok) {
            const serverData = await res.json();
            if (
              serverData?.success &&
              Array.isArray(serverData.billItems) &&
              serverData.billItems.length > 0
            ) {
              return {
                success: true,
                result: serverData.result,
                billItems: serverData.billItems,
                rawText: serverData.result?.raw_text || '',
                source: serverData.source || 'server-api',
              };
            }
            if (typeof serverData?.error === 'string' && serverData.error) {
              aiError = serverData.error;
            }
          } else {
            aiError = `Server returned HTTP ${res.status}`;
          }
        } catch (err) {
          aiError = err instanceof Error ? err.message : 'Could not reach /api/scan';
        }
      }

      const recognizedText = await recognizeTextFromImage(
        payload.image,
        payload.script ?? 'latin'
      );
      const result = parseSmartSelfOcrText(recognizedText, 'smartself-ocr-engine');
      const billItems = parsePurchaseBillLines(recognizedText);
      
      return { 
        success: true, 
        result, 
        billItems,
        rawText: recognizedText,
        aiError,
        source: isNativePlatform() ? 'mlkit-native' : 'ocr-engine'
      };
    } catch (err) {
      console.warn('Image OCR failed:', err);
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Could not process image text. Please use the QR & Barcode Scanner or enter details manually.',
      };
    }
  }

  return {
    success: false,
    error: 'No image, sample, or text provided for OCR.',
  };
}

// ─── Sherpa-ONNX Speech Recognition (SenseVoice-Small) ─────────────────────────

interface SherpaOnnxSpeechPluginInterface {
  hasModel(): Promise<{ bundled: boolean; loaded?: boolean; modelPath?: string }>;
  loadModel(options?: { lang?: string }): Promise<{ ok: boolean; message?: string; error?: string; modelPath?: string }>;
  listen(options: { lang?: string }): Promise<{
    ok: boolean;
    transcript?: string;
    confidence?: number;
    error?: string;
    isFinal?: boolean;
  }>;
  stop(): Promise<{ ok: boolean }>;
  recognizeFile(options: { path: string }): Promise<{
    ok: boolean;
    transcript?: string;
    confidence?: number;
    error?: string;
    isFinal?: boolean;
  }>;
  unloadModel(): Promise<{ ok: boolean }>;
}

const SherpaOnnxSpeech = registerPlugin<SherpaOnnxSpeechPluginInterface>('SherpaOnnxSpeech');

/**
 * Provides a Web Speech API compatible adapter backed by Sherpa-ONNX
 * SenseVoice-Small for fully offline, high-accuracy speech recognition.
 * 
 * Supports: English, Hindi, Hinglish (code-switching), Devanagari output
 * No internet required - fully on-device.
 */
export function createAndroidSpeechRecognition() {
  if (!isNativePlatform() || getPlatform() !== 'android') return null;

  let active = false;
  let modelLoaded = false;
  let pendingStart: (() => void) | null = null;

  const adapter: {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    maxAlternatives: number;
    start: () => void;
    stop: () => void;
    abort: () => void;
    onstart: (() => void) | null;
    onend: (() => void) | null;
    onerror: ((event: { error: string; message?: string }) => void) | null;
    onresult:
      | ((event: {
          resultIndex: number;
          results: ArrayLike<
            ArrayLike<{ transcript: string; confidence: number }> & {
              isFinal: boolean;
            }
          >;
        }) => void)
      | null;
  } = {
    lang: 'auto', // 'auto', 'en', 'hi', 'en-IN', 'hi-IN'
    continuous: false,
    interimResults: true, // Enable for partial results
    maxAlternatives: 1,
    onstart: null,
    onend: null,
    onerror: null,
    onresult: null,
    
    async start() {
      if (active) return;
      active = true;
      adapter.onstart?.();

      // Ensure model is loaded
      if (!modelLoaded) {
        try {
          const loadResult = await SherpaOnnxSpeech.loadModel({ lang: adapter.lang });
          if (!loadResult.ok) {
            throw new Error(loadResult.error || 'Model load failed');
          }
          modelLoaded = true;
        } catch (e) {
          if (!active) return;
          active = false;
          adapter.onerror?.({ error: 'model-load-failed', message: String(e) });
          adapter.onend?.();
          return;
        }
      }

      // Start listening
      try {
        const result = await SherpaOnnxSpeech.listen({ lang: adapter.lang });
        
        if (!active) return;
        active = false;
        
        if (result.ok && result.transcript) {
          const alt = {
            transcript: result.transcript,
            confidence: typeof result.confidence === 'number' ? result.confidence : 0.9,
          };
          const resultEntry = Object.assign([alt], { isFinal: result.isFinal ?? true });
          adapter.onresult?.({
            resultIndex: 0,
            results: [resultEntry],
          });
        } else {
          adapter.onerror?.({ error: result.error || 'no-speech' });
        }
        adapter.onend?.();
      } catch (e) {
        if (!active) return;
        active = false;
        adapter.onerror?.({ error: 'audio-capture', message: String(e) });
        adapter.onend?.();
      }
    },
    
    stop() {
      if (!active) return;
      // Let SherpaOnnxSpeech.listen() resolve with any flushed VAD speech before firing onend
      SherpaOnnxSpeech.stop().catch(console.warn);
    },
    
    abort() {
      if (!active) return;
      active = false;
      
      SherpaOnnxSpeech.stop().catch(console.warn);
      adapter.onerror?.({ error: 'aborted' });
      adapter.onend?.();
    },
  };

  // Check model availability on init
  SherpaOnnxSpeech.hasModel().then((res) => {
    modelLoaded = res.bundled;
    if (pendingStart && modelLoaded) {
      pendingStart();
      pendingStart = null;
    }
  }).catch(() => {
    modelLoaded = false;
  });

  return adapter;
}

/**
 * Initialize Sherpa-ONNX model (call on app startup)
 * Returns true if model is ready or successfully loaded
 */
export async function initializeSherpaOnnxModel(): Promise<boolean> {
  if (!isNativePlatform() || getPlatform() !== 'android') return false;
  
  try {
    const hasModel = await SherpaOnnxSpeech.hasModel();
    if (hasModel.bundled) {
      return true;
    }
    
    const result = await SherpaOnnxSpeech.loadModel();
    return result.ok;
  } catch (e) {
    console.warn('Sherpa-ONNX initialization failed:', e);
    return false;
  }
}

/**
 * Recognize speech from a pre-recorded audio file
 */
export async function recognizeAudioFile(filePath: string): Promise<{
  ok: boolean;
  transcript?: string;
  confidence?: number;
  error?: string;
}> {
  if (!isNativePlatform() || getPlatform() !== 'android') {
    return { ok: false, error: 'Not on Android' };
  }
  
  try {
    return await SherpaOnnxSpeech.recognizeFile({ path: filePath });
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// ─── Android Auto-Updater ──────────────────────────────────────────────────────

export interface AndroidUpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  downloadUrl?: string;
  releaseNotes?: string;
  versionCode?: number;
  latestVersionCode?: number;
}

export interface AndroidUpdateResult {
  success: boolean;
  error?: string;
}

/**
 * Checks for app updates via GitHub Releases API.
 * Returns current version, latest version, and download URL if update available.
 */
export async function checkAndroidUpdate(): Promise<AndroidUpdateInfo> {
  if (!isNativePlatform() || getPlatform() !== 'android') {
    return {
      hasUpdate: false,
      currentVersion: '1.0.0',
      latestVersion: '1.0.0',
    };
  }

  try {
    const AndroidUpdater = await import('@capacitor/core').then((m) =>
      m.registerPlugin<{
        checkForUpdate: () => Promise<AndroidUpdateInfo>;
        downloadAndInstall: () => Promise<AndroidUpdateResult>;
      }>('AndroidUpdater')
    );

    return await AndroidUpdater.checkForUpdate();
  } catch (err) {
    console.warn('Android update check failed:', err);
    // Get current version from capacitor config or fallback
    try {
      const { App } = await import('@capacitor/app');
      const info = await App.getInfo();
      return {
        hasUpdate: false,
        currentVersion: info.version || '1.0.0',
        latestVersion: info.version || '1.0.0',
      };
    } catch {
      return {
        hasUpdate: false,
        currentVersion: '1.0.0',
        latestVersion: '1.0.0',
      };
    }
  }
}

/**
 * Downloads and installs the Android update APK.
 * Requires user confirmation via system install dialog.
 */
export async function downloadAndInstallAndroidUpdate(): Promise<AndroidUpdateResult> {
  if (!isNativePlatform() || getPlatform() !== 'android') {
    return { success: false, error: 'Not on Android platform' };
  }

  try {
    const AndroidUpdater = await import('@capacitor/core').then((m) =>
      m.registerPlugin<{
        checkForUpdate: () => Promise<AndroidUpdateInfo>;
        downloadAndInstall: () => Promise<AndroidUpdateResult>;
      }>('AndroidUpdater')
    );

    return await AndroidUpdater.downloadAndInstall();
  } catch (err) {
    console.warn('Android update install failed:', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Update installation failed',
    };
  }
}
