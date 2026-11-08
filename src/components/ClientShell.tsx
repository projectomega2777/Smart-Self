'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { useInventory } from '@/context/InventoryContext';
import { DualModeHeader } from './DualModeHeader';
import { Navigation } from './Navigation';
import { PwaInstallPrompt } from './PwaInstallPrompt';

export function ClientShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { urgentExpiryCount, lowStockCount } = useInventory();
  const totalUrgent = urgentExpiryCount + lowStockCount;

  const isPortal = pathname.startsWith('/portal');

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
