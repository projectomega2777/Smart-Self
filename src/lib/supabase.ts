import { createClient, SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = Boolean(
  supabaseUrl && 
  supabaseAnonKey && 
  !supabaseUrl.includes('your-supabase-project')
);

let supabaseInstance: SupabaseClient | null = null;

export function setSupabaseInstance(client: any): void {
  supabaseInstance = client;
}

export function getSupabase(): SupabaseClient | null {
  if (supabaseInstance) {
    return supabaseInstance;
  }
  if (!isSupabaseConfigured) {
    return null;
  }
  if (!supabaseInstance) {
    supabaseInstance = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
    });
  }
  return supabaseInstance;
}

/**
 * Reads the project's public auth settings to check whether the Google
 * provider is enabled. Returns null when the setting cannot be determined
 * (for example, offline), in which case the caller may still start OAuth.
 * This is a UX preflight only; it never authenticates a user.
 */
export async function isGoogleOAuthEnabled(): Promise<boolean | null> {
  if (!isSupabaseConfigured) return false;

  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: supabaseAnonKey },
    });
    if (!response.ok) return null;

    const settings = (await response.json()) as {
      external?: { google?: boolean };
    };
    return typeof settings.external?.google === 'boolean'
      ? settings.external.google
      : null;
  } catch {
    return null;
  }
}
