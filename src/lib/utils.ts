import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { ExpiryStatus, InventoryItem, ItemStatusInfo } from './types';
import { formatCurrency as formatCurrencyStandard, formatINR as formatINRStandard } from './currency';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const formatCurrency = formatCurrencyStandard;
export const formatINR = formatINRStandard;

export function calculateDaysUntilExpiry(expiryDateStr?: string): number {
  if (!expiryDateStr) return 999;
  const now = new Date();
  now.setHours(0, 0, 0, 0);

  const [year, month, day] = expiryDateStr.split('-').map(Number);
  if (!year || !month || !day) return 999;

  const targetDate = new Date(year, month - 1, day);
  targetDate.setHours(0, 0, 0, 0);

  const diffTime = targetDate.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  return diffDays;
}

export function getExpiryStatus(daysUntilExpiry: number): ExpiryStatus {
  if (daysUntilExpiry < 7) {
    return 'critical'; // Red
  } else if (daysUntilExpiry < 15) {
    return 'warning'; // Yellow
  }
  return 'ok'; // Green
}

export function getItemStatusInfo(item: InventoryItem): ItemStatusInfo {
  const daysUntilExpiry = calculateDaysUntilExpiry(item.expiry_date);
  const expiryStatus = getExpiryStatus(daysUntilExpiry);
  const isOutOfStock = item.current_stock <= 0;
  const isLowStock = !isOutOfStock && item.current_stock <= item.min_stock_threshold;

  let badgeColor = {
    bg: 'bg-emerald-100 dark:bg-emerald-950',
    text: 'text-emerald-900 dark:text-emerald-300 font-bold',
    border: 'border-emerald-500',
    label: `${daysUntilExpiry}d left`,
  };

  if (expiryStatus === 'critical') {
    badgeColor = {
      bg: 'bg-red-100 dark:bg-red-950',
      text: 'text-red-800 dark:text-red-300 font-black',
      border: 'border-red-600',
      label: daysUntilExpiry <= 0 ? 'EXPIRED' : `${daysUntilExpiry}d left (CRITICAL)`,
    };
  } else if (expiryStatus === 'warning') {
    badgeColor = {
      bg: 'bg-amber-100 dark:bg-amber-950',
      text: 'text-amber-900 dark:text-amber-300 font-bold',
      border: 'border-amber-500',
      label: `${daysUntilExpiry}d left (SOON)`,
    };
  }

  return {
    daysUntilExpiry,
    expiryStatus,
    isLowStock,
    isOutOfStock,
    statusBadgeColor: badgeColor,
  };
}

export function formatDateReadable(dateStr?: string): string {
  if (!dateStr) return 'N/A';
  try {
    const [year, month, day] = dateStr.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

export function triggerHaptic(duration = 25) {
  // Try Capacitor native haptics first (non-blocking)
  if (typeof window !== 'undefined') {
    import('./capacitor-bridge').then(({ nativeHaptic, isNativePlatform }) => {
      if (isNativePlatform()) {
        const style = duration <= 15 ? 'light' : duration <= 30 ? 'medium' : 'heavy';
        nativeHaptic(style);
      } else if ('vibrate' in navigator) {
        try { navigator.vibrate(duration); } catch {}
      }
    }).catch(() => {
      // Fallback if import fails
      if ('vibrate' in navigator) {
        try { navigator.vibrate(duration); } catch {}
      }
    });
  }
}
