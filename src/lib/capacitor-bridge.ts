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

// ─── OCR Processing (Client-side fallback for static APK) ────────────────────
// In the Android APK (static export), /api/scan doesn't exist.
// This function routes OCR requests appropriately.

export async function processOcrRequest(
  payload: { image?: string; sampleType?: string; textOverride?: string }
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
  
  // For image-based OCR:
  // 1. Try the server API endpoint (works when web server is running)
  // 2. Fall back to local OCR parser with a random sample (offline/APK mode)
  try {
    const res = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    
    if (res.ok) {
      return await res.json();
    }
    throw new Error(`API returned ${res.status}`);
  } catch (err) {
    console.warn('Server OCR unavailable:', err);
    return {
      success: false,
      error: 'Could not process image text. Please use the QR & Barcode Scanner or enter details manually.',
    };
  }
}

// ─── Native Android Speech Recognition ───────────────────────────────────────

interface NativeSpeechPluginInterface {
  listen(options: { lang?: string }): Promise<{
    ok: boolean;
    transcript?: string;
    confidence?: number;
    error?: string;
  }>;
}

const NativeSpeech = registerPlugin<NativeSpeechPluginInterface>('NativeSpeech');

/**
 * Provides a Web Speech API compatible adapter backed by Android's
 * NativeSpeechPlugin (requests RECORD_AUDIO permission and launches
 * RecognizerIntent.ACTION_RECOGNIZE_SPEECH).
 */
export function createAndroidSpeechRecognition() {
  if (!isNativePlatform() || getPlatform() !== 'android') return null;

  let active = false;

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
    lang: 'en-IN',
    continuous: false,
    interimResults: false,
    maxAlternatives: 1,
    onstart: null,
    onend: null,
    onerror: null,
    onresult: null,
    start() {
      if (active) return;
      active = true;
      adapter.onstart?.();

      NativeSpeech.listen({ lang: adapter.lang })
        .then((res) => {
          if (!active) return;
          active = false;
          if (res.ok && res.transcript) {
            const alt = {
              transcript: res.transcript,
              confidence: typeof res.confidence === 'number' ? res.confidence : 0.9,
            };
            const resultEntry = Object.assign([alt], { isFinal: true });
            adapter.onresult?.({
              resultIndex: 0,
              results: [resultEntry],
            });
          } else {
            adapter.onerror?.({ error: res.error || 'no-speech' });
          }
          adapter.onend?.();
        })
        .catch(() => {
          if (!active) return;
          active = false;
          adapter.onerror?.({ error: 'audio-capture' });
          adapter.onend?.();
        });
    },
    stop() {
      active = false;
      adapter.onend?.();
    },
    abort() {
      if (!active) return;
      active = false;
      adapter.onerror?.({ error: 'aborted' });
      adapter.onend?.();
    },
  };

  return adapter;
}
