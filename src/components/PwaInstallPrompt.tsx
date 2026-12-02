'use client';

import React, { useState, useEffect } from 'react';
import { Download, X, Smartphone, WifiOff } from 'lucide-react';
import { triggerHaptic } from '@/lib/utils';
import { useToast } from '@/context/ToastContext';

export function PwaInstallPrompt() {
  const toast = useToast();
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    // Check if running in standalone mode (already installed)
    if (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true
    ) {
      setIsStandalone(true);
      return;
    }

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setShowPrompt(true);
    };

    window.addEventListener('beforeinstallprompt', handler);

    // Service worker handling: strictly disable & unregister on localhost/development
    if ('serviceWorker' in navigator) {
      const isLocalHost =
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1' ||
        window.location.hostname === '[::1]' ||
        process.env.NODE_ENV !== 'production';

      if (isLocalHost) {
        // Safely unregister any existing service worker on development host
        navigator.serviceWorker.getRegistrations().then((registrations) => {
          for (const registration of registrations) {
            registration.unregister();
          }
        }).catch(() => {});

        // Safely clear old PWA caches on development host
        if ('caches' in window) {
          caches.keys().then((names) => {
            for (const name of names) {
              if (name.startsWith('kirana-')) {
                caches.delete(name);
              }
            }
          }).catch(() => {});
        }
      } else {
        // Production registration on actual deployed domain
        navigator.serviceWorker.register('/sw.js').catch((err) => {
          console.warn('SW registration failed:', err);
        });
      }
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
    };
  }, []);

  const handleInstall = async () => {
    triggerHaptic(30);
    if (!deferredPrompt) {
      toast.info(
        'To install KiranaAssist: Open your browser menu (⋮) and tap "Install App" or "Add to Home Screen".'
      );
      return;
    }

    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setShowPrompt(false);
    }
    setDeferredPrompt(null);
  };

  if (isStandalone || !showPrompt) return null;

  return (
    <div className="bg-emerald-900 text-white rounded-2xl p-3 shadow-lg border border-emerald-700 flex items-center justify-between gap-3 animate-in fade-in slide-in-from-top duration-300">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-emerald-500 text-emerald-950 flex items-center justify-center shrink-0">
          <Smartphone className="w-5 h-5 stroke-[2.4px]" />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-black tracking-tight truncate">
            Install KiranaAssist App
          </div>
          <div className="text-[10px] text-emerald-200 flex items-center gap-1">
            <WifiOff className="w-3 h-3 inline" />
            Works 100% Offline on Phone
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={handleInstall}
          className="min-h-[40px] px-3 bg-white text-emerald-950 hover:bg-emerald-100 font-black text-xs rounded-xl shadow-md flex items-center gap-1 active:scale-95 transition-transform"
        >
          <Download className="w-3.5 h-3.5 stroke-[2.8px]" />
          <span>Install</span>
        </button>
        <button
          type="button"
          onClick={() => setShowPrompt(false)}
          className="w-9 h-9 rounded-xl hover:bg-white/10 flex items-center justify-center text-emerald-300"
          aria-label="Dismiss prompt"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
