'use client';

import React, { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useInventory } from '@/context/InventoryContext';
import { Navigation } from './Navigation';
import { RemoteStatusBanner } from './RemoteStatusBanner';
import { AuthGate } from './AuthGate';
import { DesktopTitleBar } from './desktop/DesktopTitleBar';
import { QuickStockCheckModal } from './inventory/QuickStockCheckModal';
import { Sidebar } from './dashboard/Sidebar';
import { TopNav } from './dashboard/TopNav';
import { setupBackButtonHandler, onAppStateChange, isNativePlatform } from '@/lib/capacitor-bridge';
import { getDesktopBridge } from '@/lib/desktop-bridge';
import { PortalLayout } from './portal/PortalLayout';
import { OwnerRouteGuard } from './OwnerRouteGuard';

/** Routes reserved for the primary store owner (exact match or sub-path). */
const OWNER_ONLY_ROUTES = ['/portal', '/members', '/purchases', '/add-stock'] as const;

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
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [dashboardTab, setDashboardTab] = useState<'dashboard' | 'inventory'>('dashboard');

  // Sync dashboard tab state with DashboardPage when on '/'
  useEffect(() => {
    const tabHandler = (e: Event) => {
      const detail = (e as CustomEvent<'dashboard' | 'inventory'>).detail;
      if (detail === 'dashboard' || detail === 'inventory') {
        setDashboardTab(detail);
      }
    };
    window.addEventListener('smartself-dashboard-tab', tabHandler);
    return () => window.removeEventListener('smartself-dashboard-tab', tabHandler);
  }, []);

  // Close mobile sidebar drawer on route change
  useEffect(() => {
    setIsSidebarOpen(false);
    if (pathname !== '/') {
      setDashboardTab('dashboard');
    }
  }, [pathname]);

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

  // Routes that should use the Owner Portal layout (owner-only routes)
  const isPortalRoute =
    pathname.startsWith('/portal') ||
    pathname.startsWith('/members') ||
    pathname === '/purchases' ||
    pathname.startsWith('/purchases/') ||
    pathname === '/add-stock' ||
    pathname.startsWith('/add-stock/');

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

  // All main POS / staff / store routes share the unified Dashboard shell
  // (Sidebar + TopNav + mobile bottom Navigation)
  const handleTopSearch = (query: string) => {
    if (pathname === '/') {
      window.dispatchEvent(
        new CustomEvent('smartself-dashboard-search', { detail: query })
      );
    } else {
      router.push(`/inventory?q=${encodeURIComponent(query)}`);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-[#1E293B] dark:text-slate-100 flex flex-col">
      <DesktopTitleBar />

      <div className="flex flex-1 min-w-0">
        <Sidebar
          activeTab={dashboardTab}
          isOpenMobile={isSidebarOpen}
          onCloseMobile={() => setIsSidebarOpen(false)}
        />

        <div className="flex-1 min-w-0 lg:ml-64 flex flex-col min-h-screen">
          <TopNav
            onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
            onSearchSubmit={handleTopSearch}
            onOpenScanner={() => router.push('/scan')}
          />

          <RemoteStatusBanner />

          <div className="flex-1 w-full">
            <AuthGate>
              {isOwnerOnlyRoute(pathname) ? (
                <OwnerRouteGuard>{children}</OwnerRouteGuard>
              ) : (
                children
              )}
            </AuthGate>
          </div>
        </div>
      </div>

      {/* Mobile / tablet bottom navigation — hidden while the sidebar drawer
          is open so it does not overlay the drawer/backdrop */}
      {!isSidebarOpen && (
        <div className="lg:hidden">
          <Navigation urgentCount={totalUrgent} />
        </div>
      )}

      <QuickStockCheckModal
        isOpen={showStockCheck}
        onClose={() => setShowStockCheck(false)}
      />
    </div>
  );
}
