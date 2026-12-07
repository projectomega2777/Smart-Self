'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Package,
  PackagePlus,
  Users,
  Truck,
  Settings,
  Store as StoreIcon,
  ChevronDown,
  Check,
  LogOut,
  LayoutDashboard,
  Receipt,
  UserPlus,
  LogIn,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { isStoreOwner } from '@/lib/member-permissions';
import { triggerHaptic } from '@/lib/utils';
import { isDesktopApp } from '@/lib/desktop-bridge';
import { PosPortalSwitcher } from '../PosPortalSwitcher';

interface PortalSidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  href: string;
  isActive: boolean;
  ownerOnly?: boolean;
  storeOwnerOnly?: boolean;
  nonStoreOwnerOnly?: boolean;
  showBadge?: boolean;
}

export function PortalSidebar({ isOpen, onClose }: PortalSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, currentStore, stores, switchStore, logout, hasResolvedStore } = useAuth();
  const { t } = useLanguage();
  const [showStoreDropdown, setShowStoreDropdown] = useState(false);
  const [desktopMode, setDesktopMode] = useState(false);

  useEffect(() => {
    setDesktopMode(isDesktopApp());
  }, []);

  // Strict ownership: only the store's primary owner (`stores.owner_id`
  // matched against the signed-in user). Managers and staff never receive
  // owner-portal chrome; `/portal`, `/members`, `/purchases` are additionally
  // route-guarded by OwnerRouteGuard.
  const isOwner = isStoreOwner(user, currentStore);
  const isStrictStoreOwner = isOwner;
  const displayName =
    user?.name ||
    currentStore.owner_name ||
    (user?.email ? user.email.split('@')[0] : 'Store Owner');
  const displayRole = user?.role ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : 'Owner';
  const displayStoreName = currentStore.name || 'Store';
  const displayBranch = currentStore.branch_name || currentStore.branch_code || 'Main Counter';

  const navItems: NavItem[] = [
    {
      // One-tap return to the POS billing surface for staff. The primary
      // owner already has the POS ⇄ Portal pill above, so this plain link is
      // shown only to non-owners (staff on /counter or /settings still get a
      // direct path back to billing).
      id: 'pos',
      label: t('nav.posBilling') || 'POS Billing',
      icon: Receipt,
      href: '/',
      isActive: false,
      nonStoreOwnerOnly: true,
    },
    {
      id: 'inventory',
      label: t('portal.inventoryManagement') || 'Inventory Management',
      icon: Package,
      href: '/portal',
      isActive: pathname === '/portal',
      storeOwnerOnly: true,
    },
    {
      id: 'add-stock',
      label: t('addStock.navLabel') || 'Add Stock via Photo',
      icon: PackagePlus,
      href: '/add-stock',
      isActive: pathname === '/add-stock' || pathname.startsWith('/add-stock/'),
      storeOwnerOnly: true,
    },
    {
      id: 'purchases',
      label: t('nav.purchases') || 'Purchases & Suppliers',
      icon: Truck,
      href: '/purchases',
      isActive: pathname === '/purchases',
      storeOwnerOnly: true,
    },
    {
      id: 'members',
      label: t('members.title') || 'Member Management',
      icon: LayoutDashboard,
      href: '/members',
      isActive: pathname === '/members',
      ownerOnly: true,
      storeOwnerOnly: true,
    },
    {
      id: 'join',
      label: t('nav.joinStore') || 'Join a store',
      icon: UserPlus,
      href: '/join',
      isActive: pathname === '/join',
      nonStoreOwnerOnly: true,
      showBadge: !hasResolvedStore,
    },
    {
      id: 'settings',
      label: t('nav.settings') || 'Settings',
      icon: Settings,
      href: '/settings',
      isActive: pathname === '/settings',
    },
  ];

  const handleNavClick = (href: string) => {
    triggerHaptic(15);
    router.push(href);
    onClose();
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40 lg:hidden transition-opacity"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      {/* Sidebar Container */}
      <aside
        className={`fixed left-0 z-50 w-64 bg-white dark:bg-slate-900 text-[#1E293B] dark:text-slate-100 flex flex-col justify-between transition-transform duration-200 ease-out border-r border-slate-200 dark:border-slate-800 shadow-sm lg:translate-x-0 ${
          desktopMode ? 'top-[34px] bottom-0' : 'inset-y-0'
        } ${isOpen ? 'translate-x-0' : '-translate-x-full'}`}
        aria-label={
          isOwner
            ? t('nav.ownerPortal') || 'Owner Portal Navigation'
            : t('nav.staffWorkspace') || 'Staff Workspace Navigation'
        }
      >
        {/* Top Header & Navigation Links */}
        <div className="flex flex-col flex-1 overflow-y-auto no-scrollbar px-3 py-4">
          {/* Logo Brand */}
          <div className="flex items-center justify-between pb-4 mb-3 border-b border-slate-100 dark:border-slate-800">
            <Link
              href={isOwner ? '/portal' : '/'}
              onClick={() => handleNavClick(isOwner ? '/portal' : '/')}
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
                  {isOwner ? (
                    <span className="text-[10px] font-mono px-1 py-0.2 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                      Portal
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono px-1 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-amber-300 dark:border-amber-700/60">
                      {t('nav.staffBadge') || 'Staff'}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate mt-0.5">
                  {isOwner
                    ? 'Owner Executive Portal'
                    : t('nav.staffWorkspace') || 'Staff Workspace'}
                </p>
              </div>
            </Link>

            {/* Mobile Close Button */}
            <button
              type="button"
              onClick={onClose}
              className="lg:hidden p-1.5 rounded-md text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Close menu"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Cross-surface pill: the primary owner can hop to the POS from
              the portal sidebar. Self-hides for staff (isStoreOwner gate). */}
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

              if (item.nonStoreOwnerOnly && isStrictStoreOwner) {
                return null;
              }

              const Icon = item.icon;
              if (item.id === 'pos') {
                // POS Billing: distinct cross-surface link — never active,
                // separated from portal nav by a thin divider.
                return (
                  <React.Fragment key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleNavClick(item.href)}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold text-emerald-800 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/40 transition-colors"
                    >
                      <Icon className="w-4 h-4 shrink-0 stroke-[1.5px] text-emerald-700 dark:text-emerald-400" />
                      <span className="truncate">{item.label}</span>
                    </button>
                    <div
                      className="my-1.5 border-b border-slate-100 dark:border-slate-800"
                      aria-hidden="true"
                    />
                  </React.Fragment>
                );
              }
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.href)}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                    item.isActive
                      ? 'bg-emerald-700 text-white font-semibold shadow-sm'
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
                  {item.showBadge && (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                      {!hasResolvedStore && '!'}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Store & Profile */}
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
                          ? 'bg-emerald-700/10 text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-[#64748B] dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700 hover:text-[#1E293B] dark:hover:text-white'
                      }`}
                    >
                      <div className="truncate">
                        <div className="truncate text-xs">{s.name}</div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {s.branch_name || s.branch_code}
                        </div>
                      </div>
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 ml-1 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* User Profile & Account Actions */}
          <div className="pt-1">
            <div className="flex items-center gap-2 min-w-0 mb-2">
              <div className="w-7 h-7 rounded-full bg-emerald-100 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-700 dark:text-emerald-400 text-xs font-mono shrink-0">
                {displayName.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#1E293B] dark:text-white truncate">
                  {displayName}
                </div>
                <div className="text-[10px] text-[#64748B] dark:text-slate-400 truncate">
                  {displayRole}
                </div>
                {user?.email && (
                  <div className="text-[10px] text-slate-400 dark:text-slate-500 truncate font-mono">
                    {user.email}
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  triggerHaptic(15);
                  await logout();
                  router.push('/auth');
                }}
                className="flex-1 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                title={t('auth.switchAccount') || 'Switch account'}
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{t('auth.switchAccount')}</span>
              </button>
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
        </div>
      </aside>
    </>
  );
}