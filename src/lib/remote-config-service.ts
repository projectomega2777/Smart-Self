import { getSupabase, isSupabaseConfigured } from './supabase.ts';

export interface MaintenanceConfig {
  enabled: boolean;
  message_en: string;
  message_hi: string;
}

export interface AnnouncementConfig {
  enabled: boolean;
  title_en: string;
  title_hi: string;
  message_en: string;
  message_hi: string;
  variant: 'info' | 'warning' | 'success';
}

export interface FeatureFlagsConfig {
  voice_billing: boolean;
  whatsapp_deals: boolean;
  barcode_scanner: boolean;
  [key: string]: boolean;
}

export interface MinVersionConfig {
  desktop: string;
  android: string;
  force_update: boolean;
}

export interface RemoteAppConfig {
  maintenance_mode: MaintenanceConfig;
  announcement: AnnouncementConfig;
  feature_flags: FeatureFlagsConfig;
  min_supported_version: MinVersionConfig;
  fetchedAt: string | null;
}

const REMOTE_CONFIG_CACHE_KEY = 'kirana_assist_remote_config';

export const DEFAULT_REMOTE_CONFIG: RemoteAppConfig = {
  maintenance_mode: {
    enabled: false,
    message_en: '',
    message_hi: '',
  },
  announcement: {
    enabled: false,
    title_en: '',
    title_hi: '',
    message_en: '',
    message_hi: '',
    variant: 'info',
  },
  feature_flags: {
    voice_billing: true,
    whatsapp_deals: true,
    barcode_scanner: true,
  },
  min_supported_version: {
    desktop: '1.0.0',
    android: '1.0.0',
    force_update: false,
  },
  fetchedAt: null,
};

function mergeRemoteConfig(rawMap: Record<string, unknown>): RemoteAppConfig {
  const maint = rawMap.maintenance_mode as Partial<MaintenanceConfig> | undefined;
  const ann = rawMap.announcement as Partial<AnnouncementConfig> | undefined;
  const rawFlags = rawMap.feature_flags as Record<string, unknown> | undefined;
  const minVer = rawMap.min_supported_version as Partial<MinVersionConfig> | undefined;

  const feature_flags: FeatureFlagsConfig = { ...DEFAULT_REMOTE_CONFIG.feature_flags };
  if (rawFlags && typeof rawFlags === 'object') {
    for (const [k, v] of Object.entries(rawFlags)) {
      if (typeof v === 'boolean') {
        feature_flags[k] = v;
      }
    }
  }

  return {
    maintenance_mode: {
      ...DEFAULT_REMOTE_CONFIG.maintenance_mode,
      ...(maint && typeof maint === 'object' ? maint : {}),
    },
    announcement: {
      ...DEFAULT_REMOTE_CONFIG.announcement,
      ...(ann && typeof ann === 'object' ? ann : {}),
    },
    feature_flags,
    min_supported_version: {
      ...DEFAULT_REMOTE_CONFIG.min_supported_version,
      ...(minVer && typeof minVer === 'object' ? minVer : {}),
    },
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Reads the last cached remote configuration from localStorage for instant
 * offline-first startup.
 */
export function getCachedRemoteConfig(): RemoteAppConfig {
  if (typeof window === 'undefined') {
    return DEFAULT_REMOTE_CONFIG;
  }
  try {
    const raw = window.localStorage.getItem(REMOTE_CONFIG_CACHE_KEY);
    if (!raw) return DEFAULT_REMOTE_CONFIG;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      ...mergeRemoteConfig(parsed),
      fetchedAt: typeof parsed.fetchedAt === 'string' ? parsed.fetchedAt : null,
    };
  } catch {
    return DEFAULT_REMOTE_CONFIG;
  }
}

/**
 * Fetches active remote configuration rows from Supabase `app_config`, caches
 * them locally, and falls back to the cached/default config when offline.
 */
export async function fetchRemoteConfig(): Promise<RemoteAppConfig> {
  const cached = getCachedRemoteConfig();
  if (!isSupabaseConfigured) {
    return cached;
  }

  const supabase = getSupabase();
  if (!supabase) {
    return cached;
  }

  try {
    const { data, error } = await supabase
      .from('app_config')
      .select('key, value')
      .eq('is_active', true);

    if (error || !Array.isArray(data)) {
      return cached;
    }

    const rawMap: Record<string, unknown> = {};
    for (const row of data) {
      if (row && typeof row.key === 'string') {
        rawMap[row.key] = row.value;
      }
    }

    const merged = mergeRemoteConfig(rawMap);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(REMOTE_CONFIG_CACHE_KEY, JSON.stringify(merged));
      } catch {
        // Ignore storage quota errors
      }
    }
    return merged;
  } catch {
    return cached;
  }
}
