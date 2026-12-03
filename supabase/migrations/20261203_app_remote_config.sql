-- ============================================================================
-- Migration: 20261203_app_remote_config.sql
--
-- Global Remote Config & Feature Flags (`public.app_config`)
--   - Readable by all clients (`anon`, `authenticated`) when `is_active = true`
--   - Writable ONLY by `service_role` / Supabase Dashboard (no client DML)
--   - Allows instant remote toggles, announcements, maintenance banners,
--     and minimum-version notices across PC (.exe) and Android clients.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.app_config (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.app_config ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.app_config FROM PUBLIC;
REVOKE ALL ON public.app_config FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.app_config FROM authenticated;
GRANT SELECT ON public.app_config TO authenticated;
GRANT ALL ON public.app_config TO service_role;

DROP POLICY IF EXISTS "app_config_select_active" ON public.app_config;
CREATE POLICY "app_config_select_active" ON public.app_config
  FOR SELECT TO authenticated
  USING (is_active = true);

CREATE OR REPLACE FUNCTION public.touch_app_config_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_app_config_updated_at ON public.app_config;
CREATE TRIGGER trg_app_config_updated_at
  BEFORE UPDATE ON public.app_config
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_app_config_updated_at();

INSERT INTO public.app_config (key, value, description, is_active)
VALUES
  (
    'maintenance_mode',
    '{"enabled": false, "message_en": "", "message_hi": ""}'::jsonb,
    'Global maintenance banner/lock configuration',
    true
  ),
  (
    'announcement',
    '{"enabled": false, "title_en": "", "title_hi": "", "message_en": "", "message_hi": "", "variant": "info"}'::jsonb,
    'Global announcement banner shown to all users',
    true
  ),
  (
    'feature_flags',
    '{"voice_billing": true, "whatsapp_deals": true, "barcode_scanner": true}'::jsonb,
    'Global runtime feature toggles',
    true
  ),
  (
    'min_supported_version',
    '{"desktop": "1.0.0", "android": "1.0.0", "force_update": false}'::jsonb,
    'Minimum supported client versions for desktop and android',
    true
  )
ON CONFLICT (key) DO NOTHING;

COMMIT;
