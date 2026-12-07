'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { isDesktopApp } from '@/lib/desktop-bridge';
import {
  LayoutDashboard,
  Receipt,
  Package,
  Truck,
  Users,
  Settings,
  LifeBuoy,
  Store as StoreIcon,
  ChevronDown,
  LogOut,
  X,
  Check,
  PackagePlus,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { isStoreOwner } from '@/lib/member-permissions';
import { triggerHaptic } from '@/lib/utils';
import { PosPortalSwitcher } from '../PosPortalSwitcher';

interface SidebarProps {
  activeTab?: 'dashboard' | 'inventory';
  onSelectTab?: (tab: 'dashboard' | 'inventory') => void;
  onOpenBilling?: () => void;
  onOpenHelp?: () => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

interface SidebarNavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  action: () => void;
  isActive: boolean;
  badge?: string;
  ownerOnly?: boolean;
  /** Member management is reserved for the primary store owner. */
  storeOwnerOnly?: boolean;
}

export function Sidebar({
  activeTab = 'dashboard',
  onSelectTab,
  onOpenBilling,
  onOpenHelp,
  isOpenMobile,
  onCloseMobile,
}: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, currentStore, stores, switchStore, logout } = useAuth();
  const { t } = useLanguage();
  const [showStoreDropdown, setShowStoreDropdown] = useState(false);
  const [desktopMode, setDesktopMode] = useState(false);

  useEffect(() => {
    setDesktopMode(isDesktopApp());
  }, []);

  // Strict ownership: only the store's primary owner (`stores.owner_id`
  // matched against the signed-in user). Managers and staff never receive
  // owner-only navigation items.
  const isOwner = isStoreOwner(user, currentStore);
  const isStrictStoreOwner = isOwner;
  const displayName =
    user?.name ||
    currentStore.owner_name ||
    (user?.email ? user.email.split('@')[0] : 'Store Owner');
  const displayRole = user?.role ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : 'Owner';
  const displayStoreName = currentStore.name || 'Store';
  const displayBranch = currentStore.branch_name || currentStore.branch_code || 'Main Counter';

  const handleNavClick = (action: () => void) => {
    triggerHaptic(15);
    action();
    onCloseMobile();
  };

  const handleSelectDashboard = () => {
    if (onSelectTab) {
      onSelectTab('dashboard');
    } else if (pathname === '/') {
      window.dispatchEvent(new CustomEvent('smartself-dashboard-tab', { detail: 'dashboard' }));
    } else {
      router.push('/');
    }
  };

  const handleSelectInventory = () => {
    if (onSelectTab) {
      onSelectTab('inventory');
    } else if (pathname === '/') {
      window.dispatchEvent(new CustomEvent('smartself-dashboard-tab', { detail: 'inventory' }));
    } else {
      router.push('/inventory');
    }
  };

  const handleBilling = () => {
    if (onOpenBilling) {
      onOpenBilling();
    } else if (pathname === '/') {
      window.dispatchEvent(new CustomEvent('smartself-open-billing'));
    } else {
      router.push('/?bill=1');
    }
  };

  const handleHelp = () => {
    if (onOpenHelp) {
      onOpenHelp();
    } else {
      router.push('/settings');
    }
  };

  const navItems: SidebarNavItem[] = [
    {
      id: 'dashboard',
      label: t('dashboard.navDashboard') || 'Dashboard',
      icon: LayoutDashboard,
      action: handleSelectDashboard,
      isActive: (pathname === '/' && activeTab === 'dashboard') || pathname === '/mobile',
    },
    {
      id: 'billing',
      label: t('dashboard.navBilling') || 'Billing / POS',
      icon: Receipt,
      action: handleBilling,
      isActive: false,
      badge: 'F1',
    },
    {
      id: 'live-counter',
      label: t('counter.navLabel') || 'Live Counter',
      icon: Users,
      action: () => router.push('/counter'),
      isActive: pathname === '/counter' || pathname.startsWith('/counter/'),
      badge: 'F3',
    },
    {
      id: 'add-stock',
      label: t('addStock.navLabel') || 'Add Stock',
      icon: PackagePlus,
      action: () => router.push('/add-stock'),
      isActive: pathname === '/add-stock' || pathname.startsWith('/add-stock/'),
      storeOwnerOnly: true,
    },
    {
      id: 'inventory',
      label: t('nav.inventory') || 'Inventory',
      icon: Package,
      action: handleSelectInventory,
      isActive:
        pathname === '/inventory' ||
        pathname.startsWith('/inventory/') ||
        (pathname === '/' && activeTab === 'inventory'),
    },
    {
      id: 'purchases',
      label: t('dashboard.navPurchases') || 'Purchases',
      icon: Truck,
      action: () => router.push('/purchases'),
      isActive: pathname.startsWith('/purchases'),
      storeOwnerOnly: true,
    },
    {
      // Owner Portal — primary store owner only. Replaces the old
      // "Analytics" item that silently routed everyone to /portal.
      id: 'owner-portal',
      label: t('nav.ownerPortal') || 'Owner Portal',
      icon: LayoutDashboard,
      action: () => router.push('/portal'),
      isActive: pathname.startsWith('/portal'),
      storeOwnerOnly: true,
      badge: 'OWNER',
    },
    {
      id: 'members',
      label: t('dashboard.navMembers') || 'Member Management',
      icon: Users,
      action: () => router.push('/members'),
      isActive: pathname.startsWith('/members'),
      ownerOnly: true,
      storeOwnerOnly: true,
    },
    {
      id: 'settings',
      label: t('nav.settings') || 'Settings',
      icon: Settings,
      action: () => router.push('/settings'),
      isActive: pathname.startsWith('/settings'),
    },
    {
      id: 'help',
      label: t('dashboard.navHelp') || 'Help & Support',
      icon: LifeBuoy,
      action: handleHelp,
      isActive: false,
    },
  ];

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpenMobile && (
        <div
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40 lg:hidden transition-opacity"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      {/* Sidebar Container - Clean White & Dark Theme */}
      <aside
        className={`fixed left-0 z-50 w-64 bg-white dark:bg-slate-900 text-[#1E293B] dark:text-slate-100 flex flex-col justify-between transition-transform duration-200 ease-out border-r border-slate-200 dark:border-slate-800 shadow-sm lg:translate-x-0 ${
          desktopMode ? 'top-[34px] bottom-0' : 'inset-y-0'
        } ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Sidebar Navigation"
      >
        {/* Top Header & Navigation Links */}
        <div className="flex flex-col flex-1 overflow-y-auto no-scrollbar px-3 py-4">
          {/* Logo Brand */}
          <div className="flex items-center justify-between pb-4 mb-3 border-b border-slate-100 dark:border-slate-800">
            <Link
              href="/"
              onClick={() => handleNavClick(handleSelectDashboard)}
              className="flex items-center gap-2.5 group"
            >
              <img
                src="/images/smartself-logo.png"
                alt="SmartSelf"
                className="h-9 w-auto max-w-[136px] rounded-lg object-contain bg-white px-1.5 py-0.5 transition-opacity group-hover:opacity-90 shadow-sm border border-slate-200 dark:border-slate-700"
              />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#1E293B] dark:text-white tracking-tight leading-tight flex items-center gap-1.5">
                  <span>Smart Self</span>
                  <span className="text-[10px] font-mono px-1 py-0.2 rounded bg-orange-50 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400 border border-orange-200 dark:border-orange-800">
                    POS
                  </span>
                </div>
                <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate mt-0.5">
                  किराना स्टोर रजिस्टर
                </p>
              </div>
            </Link>

            {/* Mobile Close Button */}
            <button
              type="button"
              onClick={onCloseMobile}
              className="lg:hidden p-1.5 rounded-md text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Close menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Cross-surface pill: the primary owner can hop to the Owner
              Portal from the POS sidebar. Self-hides for staff. */}
          <PosPortalSwitcher variant="light" className="w-full mb-3" />

          {/* Nav List */}
          <div className="px-2 mb-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Navigation
          </div>
          <nav className="space-y-0.5" role="navigation">
            {navItems.map((item) => {
              if (item.storeOwnerOnly && !isStrictStoreOwner) {
                return null;
              }

              if (item.ownerOnly && !isOwner) {
                return null;
              }

              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.action)}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                    item.isActive
                      ? 'bg-emerald-800 text-white font-semibold shadow-sm'
                      : 'text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 stroke-[1.5px] ${
                        item.isActive ? 'text-white' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </div>
                  {item.badge && (
                    <kbd
                      className={`px-1.5 py-0.5 text-[10px] font-mono rounded border ${
                        item.isActive
                          ? 'bg-emerald-700 text-white border-white/20'
                          : 'bg-slate-100 dark:bg-slate-800 text-[#64748B] dark:text-slate-400 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {item.badge}
                    </kbd>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Store & Profile - Clean White & Dark Card */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 bg-slate-50/60 dark:bg-slate-800/50">
          {/* Store Branch Switcher */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowStoreDropdown(!showStoreDropdown)}
              className="w-full flex items-center justify-between p-2 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 shadow-sm transition-colors text-left"
              aria-expanded={showStoreDropdown}
              aria-haspopup="listbox"
            >
              <div className="min-w-0 pr-1">
                <div className="text-xs font-medium text-[#1E293B] dark:text-white truncate">
                  {displayStoreName}
                </div>
                <div className="text-[10px] text-[#64748B] dark:text-slate-400 truncate font-mono">
                  {displayBranch}
                </div>
              </div>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                  showStoreDropdown ? 'rotate-180' : ''
                }`}
              />
            </button>

            {/* Store Dropdown Popup */}
            {showStoreDropdown && (
              <div
                className="absolute bottom-full mb-1.5 left-0 right-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg p-1 z-50 text-xs"
                role="listbox"
              >
                <div className="px-2 py-1 text-[10px] text-slate-400 dark:text-slate-500 font-medium">
                  {t('header.switchBranch') || 'Switch Branch'}
                </div>
                {stores.map((s) => {
                  const isSelected = s.id === currentStore.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        triggerHaptic(15);
                        switchStore(s.id);
                        setShowStoreDropdown(false);
                      }}
                      className={`w-full flex items-center justify-between px-2 py-1.5 rounded-md text-left transition-colors ${
                        isSelected
                          ? 'bg-emerald-800/10 text-emerald-800 dark:text-emerald-400 font-medium'
                          : 'text-[#64748B] dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700 hover:text-[#1E293B] dark:hover:text-white'
                      }`}
                    >
                      <div className="truncate">
                        <div className="truncate text-xs">{s.name}</div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {s.branch_name || s.branch_code}
                        </div>
                      </div>
                      {isSelected && <Check className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400 ml-1 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* User Profile & Logout */}
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-[#1E293B] dark:text-white text-xs font-mono shrink-0">
                {displayName.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#1E293B] dark:text-white truncate">
                  {displayName}
                </div>
                <div className="text-[10px] text-[#64748B] dark:text-slate-400 truncate">
                  {displayRole}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                triggerHaptic(15);
                await logout();
              }}
              className="p-1.5 rounded-md text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title={t('dashboard.logout') || 'Logout'}
              aria-label={t('dashboard.logout') || 'Logout'}
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
