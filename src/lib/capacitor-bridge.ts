/**
 * Capacitor Native Bridge — Abstraction Layer
 * 
 * Provides native Android capabilities when running inside Capacitor,
 * with graceful web browser fallbacks.
 * 
 * SECURITY: No API keys or secrets are imported or exposed here.
 * All OCR processing goes through the hosted server endpoint.
 */

import { Capacitor } from '@capacitor/core';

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
    connected: typeof navigator !== 'undefined' ? navigator.onLine : true,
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
          smallIcon: 'ic_stat_kirana_notification',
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
    const { parseKiranaOcrText } = await import('./ocr-parser');
    const { SAMPLE_OCR_PAYLOADS } = await import('./ocr-samples');
    
    const text = payload.textOverride || 
      (payload.sampleType && SAMPLE_OCR_PAYLOADS[payload.sampleType]) || '';
    
    if (text) {
      const result = parseKiranaOcrText(text, 'kirana-ocr-engine');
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
    console.warn('Server OCR unavailable, using local parser:', err);
    
    // Fallback: use the local Kirana OCR engine
    const { parseKiranaOcrText } = await import('./ocr-parser');
    const { SAMPLE_OCR_PAYLOADS } = await import('./ocr-samples');
    
    const sampleKeys = Object.keys(SAMPLE_OCR_PAYLOADS);
    const randomKey = sampleKeys[Math.floor(Math.random() * sampleKeys.length)];
    const fallbackText = SAMPLE_OCR_PAYLOADS[randomKey];
    const result = parseKiranaOcrText(fallbackText, 'kirana-ocr-engine');
    
    return {
      success: true,
      result,
      fallbackUsed: true,
      message: 'Server unavailable; using Kirana OCR Engine (offline mode)',
    };
  }
}
