'use client';

import React, { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useInventory } from '@/context/InventoryContext';
import { DualModeHeader } from './DualModeHeader';
import { Navigation } from './Navigation';
import { PwaInstallPrompt } from './PwaInstallPrompt';
import { setupBackButtonHandler, onAppStateChange, isNativePlatform } from '@/lib/capacitor-bridge';

export function ClientShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { urgentExpiryCount, lowStockCount } = useInventory();
  const totalUrgent = urgentExpiryCount + lowStockCount;

  const isPortal = pathname.startsWith('/portal');

  // Android back button & lifecycle handling
  useEffect(() => {
    if (!isNativePlatform()) return;

    // Back button: let browser history handle it, minimize at root
    const cleanupBack = setupBackButtonHandler(() => {
      // Return false = not handled, let default (history.back or minimize) run
      return false;
    });

    // App resume: re-sync inventory when app comes back to foreground
    const cleanupState = onAppStateChange((isActive) => {
      if (isActive) {
        // Trigger inventory refresh on resume
        window.dispatchEvent(new CustomEvent('kirana-app-resume'));
      }
    });

    return () => {
      cleanupBack();
      cleanupState();
    };
  }, []);

  if (isPortal) {
    return (
      <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex flex-col">
        <DualModeHeader />
        <div className="flex-1">
          {children}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-200 dark:bg-slate-900 flex flex-col">
      {/* Universal Dual-Mode Header with Branch Selector and Real-Time Sync Indicator */}
      <DualModeHeader />

      {/* Mobile Shell Container constrained to max-w-md */}
      <div className="max-w-md w-full mx-auto min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col shadow-2xl relative border-x border-slate-300 dark:border-slate-800">
        {/* PWA Install Banner */}
        <div className="px-3 pt-2">
          <PwaInstallPrompt />
        </div>

        {/* Main Page Content with bottom navigation spacing */}
        <main className="flex-1 pb-24 overflow-x-hidden">
          {children}
        </main>

        {/* Mobile Fixed Bottom Navigation */}
        <Navigation urgentCount={totalUrgent} />
      </div>
    </div>
  );
}
