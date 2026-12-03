/**
 * Notification preferences shared by Settings and InventoryContext.
 *
 * Stored in localStorage so the choice survives reloads. Expiry and low-stock
 * alerts are only surfaced when their preference is enabled.
 */

export type NotificationKind = 'expiry' | 'lowStock';

const STORAGE_KEYS: Record<NotificationKind, string> = {
  expiry: 'smart_self_notify_expiry_alerts',
  lowStock: 'smart_self_notify_low_stock_alerts',
};

const isClient = typeof window !== 'undefined';

export function isNotificationEnabled(kind: NotificationKind): boolean {
  if (!isClient) return true;
  try {
    const stored = localStorage.getItem(STORAGE_KEYS[kind]);
    if (stored === null) return true;
    return stored === 'true';
  } catch {
    return true;
  }
}

export function setNotificationEnabled(
  kind: NotificationKind,
  enabled: boolean
): void {
  if (!isClient) return;
  try {
    localStorage.setItem(STORAGE_KEYS[kind], String(enabled));
  } catch (error) {
    console.warn('Could not persist notification preference:', error);
  }
}

export function getNotificationPreferences(): {
  expiry: boolean;
  lowStock: boolean;
} {
  return {
    expiry: isNotificationEnabled('expiry'),
    lowStock: isNotificationEnabled('lowStock'),
  };
}
