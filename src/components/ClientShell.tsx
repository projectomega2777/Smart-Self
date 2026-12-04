'use client';

import React, { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useInventory } from '@/context/InventoryContext';
import { DualModeHeader } from './DualModeHeader';
import { Navigation } from './Navigation';
import { PwaInstallPrompt } from './PwaInstallPrompt';
import { RemoteStatusBanner } from './RemoteStatusBanner';
import { AuthGate } from './AuthGate';
import { DesktopTitleBar } from './desktop/DesktopTitleBar';
import { QuickStockCheckModal } from './inventory/QuickStockCheckModal';
import { setupBackButtonHandler, onAppStateChange, isNativePlatform } from '@/lib/capacitor-bridge';
import { getDesktopBridge } from '@/lib/desktop-bridge';
import { PortalLayout } from './portal/PortalLayout';
import { OwnerRouteGuard } from './OwnerRouteGuard';

/** Routes reserved for the primary store owner (exact match or sub-path). */
const OWNER_ONLY_ROUTES = ['/portal', '/members', '/purchases'] as const;

function isOwnerOnlyRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return OWNER_ONLY_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
}

export function ClientShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { urgentExpiryCount, lowStockCount } = useInventory();
  const totalUrgent = urgentExpiryCount + lowStockCount;
  const [showStockCheck, setShowStockCheck] = useState(false);

  // Global Quick Stock Check event & F2 shortcut across web, mobile, and desktop
  useEffect(() => {
    const openHandler = () => setShowStockCheck(true);
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        setShowStockCheck((prev) => !prev);
      }
    };
    window.addEventListener('smartself-open-stock-check', openHandler);
    window.addEventListener('keydown', keyHandler);
    return () => {
      window.removeEventListener('smartself-open-stock-check', openHandler);
      window.removeEventListener('keydown', keyHandler);
    };
  }, []);

  // PC Desktop application menu & keyboard shortcut bridge
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.onShortcut) return;
    return bridge.onShortcut((action) => {
      if (action.startsWith('navigate:')) {
        const target = action.slice('navigate:'.length);
        router.push(target);
      } else if (action === 'new-bill') {
        if (pathname !== '/') {
          router.push('/?bill=1');
        } else {
          window.dispatchEvent(new CustomEvent('smartself-open-billing'));
        }
      }
    });
  }, [pathname, router]);

  // Routes that should use the Owner Portal layout (with sidebar navigation)
  const isPortalRoute =
    pathname.startsWith('/portal') ||
    pathname.startsWith('/members') ||
    pathname === '/counter' ||
    pathname === '/purchases' ||
    pathname === '/settings' ||
    pathname.startsWith('/settings/');

  // Android back button & lifecycle handling
  useEffect(() => {
    if (!isNativePlatform()) return;

    const cleanupBack = setupBackButtonHandler(() => {
      return false;
    });

    const cleanupState = onAppStateChange((isActive) => {
      if (isActive) {
        window.dispatchEvent(new CustomEvent('smartself-app-resume'));
      }
    });

    return () => {
      cleanupBack();
      cleanupState();
    };
  }, []);

  // The auth screen owns its own branding, back link and language switcher.
  // Rendering the app chrome there is redundant and the header's controls can
  // overflow a narrow phone, so keep the sign-in screen standalone. The join
  // screen is also standalone: it is shown before a user has a store.
  if (
    pathname === '/auth' ||
    pathname.startsWith('/auth/') ||
    pathname === '/join'
  ) {
    return (
      <div className="min-h-screen flex flex-col">
        <DesktopTitleBar />
        <div className="flex-1">
          <AuthGate>{children}</AuthGate>
        </div>
      </div>
    );
  }

  // Owner Portal routes use the new PortalLayout with sidebar navigation.
  // `/portal`, `/members` and `/purchases` are additionally gated to the
  // primary store owner; `/counter` and `/settings` stay accessible to staff.
  if (isPortalRoute) {
    return (
      <>
        <PortalLayout>
          {isOwnerOnlyRoute(pathname) ? (
            <OwnerRouteGuard>{children}</OwnerRouteGuard>
          ) : (
            children
          )}
        </PortalLayout>
        <QuickStockCheckModal
          isOpen={showStockCheck}
          onClose={() => setShowStockCheck(false)}
        />
      </>
    );
  }

  // Main Dashboard has its dedicated high-fidelity layout with sidebar and topnav
  if (pathname === '/') {
    return (
      <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-[#1E293B] dark:text-slate-100 flex flex-col">
        <DesktopTitleBar />
        <RemoteStatusBanner />
        <div className="flex-1">
          <AuthGate>{children}</AuthGate>
        </div>
        <div className="md:hidden">
          <Navigation urgentCount={totalUrgent} />
        </div>
        <QuickStockCheckModal
          isOpen={showStockCheck}
          onClose={() => setShowStockCheck(false)}
        />
      </div>
    );
  }

  // Other pages (scan, etc.) use the DualModeHeader layout
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <DesktopTitleBar />
      {/* Universal Top Header with Branch Selector and Real-Time Sync Indicator */}
      <DualModeHeader />

      {/* Main Content Area - Full width responsive container */}
      <div className="w-full flex-1 flex flex-col">
        <RemoteStatusBanner />
        {/* PWA Install Banner */}
        <div className="max-w-7xl mx-auto w-full px-3 sm:px-6 lg:px-8 pt-2">
          <PwaInstallPrompt />
        </div>

        {/* Page Content with bottom navigation spacing on mobile */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-3 sm:py-5 pb-24 md:pb-12">
          <AuthGate>{children}</AuthGate>
        </main>
      </div>

      {/* Bottom Navigation - Only visible on mobile screens */}
      <div className="md:hidden">
        <Navigation urgentCount={totalUrgent} />
      </div>

      <QuickStockCheckModal
        isOpen={showStockCheck}
        onClose={() => setShowStockCheck(false)}
      />
    </div>
  );
}
