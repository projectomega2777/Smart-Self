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

    const cleanupBack = setupBackButtonHandler(() => {
      return false;
    });

    const cleanupState = onAppStateChange((isActive) => {
      if (isActive) {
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
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Universal Top Header with Branch Selector and Real-Time Sync Indicator */}
      <DualModeHeader />

      {/* Main Content Area - Full width responsive container */}
      <div className="w-full flex-1 flex flex-col">
        {/* PWA Install Banner */}
        <div className="max-w-7xl mx-auto w-full px-3 sm:px-6 lg:px-8 pt-2">
          <PwaInstallPrompt />
        </div>

        {/* Page Content with bottom navigation spacing on mobile */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-3 sm:py-5 pb-24 md:pb-12">
          {children}
        </main>
      </div>

      {/* Bottom Navigation - Only visible on mobile screens */}
      <div className="md:hidden">
        <Navigation urgentCount={totalUrgent} />
      </div>
    </div>
  );
}
