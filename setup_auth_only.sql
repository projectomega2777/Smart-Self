-- ============================================================================
-- KIRANAASSIST COMPLETE BASELINE SETUP FOR POSTGRESQL 17 TEST
-- Run on a fresh kirana_test database.
-- ============================================================================

-- 1. Supabase-specific roles
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN;
    END IF;
END $$;
GRANT anon TO service_role;
GRANT authenticated TO service_role;

-- 2. Auth schema
CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE IF NOT EXISTS auth.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT,
    encrypted_password TEXT,
    raw_user_meta_data JSONB DEFAULT '{}'::jsonb,
    raw_app_meta_data JSONB DEFAULT '{}'::jsonb,
    email_confirmed_at TIMESTAMPTZ,
    confirmed_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    banned_until TIMESTAMPTZ,
    is_anonymous BOOLEAN DEFAULT false,
    email_change TEXT,
    confirmation_sent_at TIMESTAMPTZ,
    recovery_sent_at TIMESTAMPTZ,
    email_change_sent_at TIMESTAMPTZ,
    invited_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
    SELECT current_setting('kirana.auth.uid', true)::uuid;
$$;

CREATE OR REPLACE FUNCTION auth.role()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
    SELECT current_setting('kirana.auth.role', true);
$$;

-- 3. Baseline data (store + 4 memberships)
INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at, confirmed_at)
VALUES
    ('11111111-1111-1111-1111-111111111111', 'owner@teststore.in', '{"full_name": "Store Owner"}'::jsonb, now(), now()),
    ('22222222-2222-2222-2222-222222222222', 'manager@teststore.in', '{"full_name": "Store Manager"}'::jsonb, now(), now()),
    ('33333333-3333-3333-3333-333333333333', 'cashier@teststore.in', '{"full_name": "Store Cashier"}'::jsonb, now(), now()),
    ('44444444-4444-4444-4444-444444444444', 'staff@teststore.in', '{"full_name": "Store Staff"}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- END
-- ============================================================================
