'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Receipt, LayoutDashboard } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { isStoreOwner } from '@/lib/member-permissions';
import { triggerHaptic } from '@/lib/utils';

/** Route prefixes that belong to the owner-portal surface (incl. sub-paths). */
const PORTAL_ROUTE_PREFIXES = [
  '/portal',
  '/purchases',
  '/members',
  '/counter',
  '/settings',
] as const;

function isPortalPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return PORTAL_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

interface PosPortalSwitcherProps {
  /** `light` sits on white/page surfaces, `dark` on slate-900 headers. */
  variant?: 'light' | 'dark';
  className?: string;
  compact?: boolean;
}

/**
 * Two-segment pill that lets the primary store owner jump between the POS
 * billing surface (`/`) and the Owner Portal (`/portal`).
 *
 * Renders nothing unless the signed-in user is the store's primary owner —
 * the same rule the server enforces via `stores.owner_id` (see
 * `isStoreOwner`). Managers, cashiers and guests never see it.
 */
export function PosPortalSwitcher({
  variant = 'light',
  className = '',
  compact = false,
}: PosPortalSwitcherProps) {
  const pathname = usePathname();
  const { user, currentStore } = useAuth();
  const { t } = useLanguage();

  // Owner accounts only. Mirrors the authoritative PostgreSQL ownership rule;
  // it gates visibility only and never substitutes for server-side checks.
  if (!isStoreOwner(user, currentStore)) return null;

  const onPortal = isPortalPath(pathname);
  const segmentPadding = compact ? 'px-1.5' : 'px-2.5';

  const posFullLabel = t('nav.posBilling') || 'POS Billing';
  const portalFullLabel = t('nav.portal') || 'Owner Portal';

  const shellClasses =
    variant === 'light'
      ? 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
      : 'bg-slate-800/90 border-slate-700/60';

  const activeClasses =
    variant === 'light'
      ? 'bg-emerald-800 text-white shadow-sm'
      : 'bg-white text-emerald-900 shadow-sm';

  const inactiveClasses =
    variant === 'light'
      ? 'text-slate-600 dark:text-slate-300 hover:text-emerald-800 dark:hover:text-emerald-300'
      : 'text-slate-400 hover:text-white';

  const segments = [
    {
      href: '/',
      label: t('nav.pos') || 'POS',
      fullLabel: posFullLabel,
      Icon: Receipt,
      active: !onPortal,
    },
    {
      href: '/portal',
      label: t('nav.portalShort') || 'Portal',
      fullLabel: portalFullLabel,
      Icon: LayoutDashboard,
      active: onPortal,
    },
  ];

  return (
    <div
      className={`inline-flex items-stretch p-0.5 rounded-lg border ${shellClasses} ${className}`}
      role="group"
      aria-label={`${posFullLabel} / ${portalFullLabel}`}
    >
      {segments.map(({ href, label, fullLabel, Icon, active }) => (
        <Link
          key={href}
          href={href}
          onClick={() => triggerHaptic(15)}
          aria-current={active ? 'page' : undefined}
          title={fullLabel}
          aria-label={fullLabel}
          className={`min-h-[36px] max-w-full min-w-0 ${segmentPadding} py-1 rounded-lg text-[11px] font-bold flex flex-1 items-center justify-center gap-1.5 transition-all active:scale-95 ${
            active ? activeClasses : inactiveClasses
          }`}
        >
          <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </Link>
      ))}
    </div>
  );
}
