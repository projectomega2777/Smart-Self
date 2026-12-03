-- ============================================================================
-- DISPOSABLE POSTGRESQL 17 TEST ENVIRONMENT SETUP
-- KiranaAssist — Final PostgreSQL 17 Deployment Verification
-- ============================================================================
-- This script runs on the template1 database to set up the test environment.
-- It creates the auth schema, users table, and uid() function needed by
-- the KiranaAssist migrations, then creates the target database.
-- ============================================================================

-- Step 1: Create the target database
-- (createdb will be run separately via shell)

-- Step 2: Enable pgcrypto in template1 so new databases inherit it
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Step 3: Create the auth schema
CREATE SCHEMA IF NOT EXISTS auth;

-- Step 4: Create auth.users table (Supabase Auth schema subset)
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

-- Step 5: Create auth.uid() function -- returns the current authenticated user ID
-- In Supabase, this reads from a JWT claim. In our test env, we use a custom GUC.
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
    SELECT current_setting('kirana.auth.uid', true)::uuid;
$$;

-- Step 6: Create auth.role() function -- returns the current JWT role
CREATE OR REPLACE FUNCTION auth.role()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
    SELECT current_setting('kirana.auth.role', true);
$$;

COMMENT ON SCHEMA auth IS 'Supabase Auth schema subset for migration testing.';
COMMENT ON FUNCTION auth.uid() IS 'Returns the current authenticated user ID from a custom GUC (test simulation).';
COMMENT ON FUNCTION auth.role() IS 'Returns the current JWT role from a custom GUC (test simulation).';

-- Step 7: Create Supabase-specific roles (anon, authenticated, service_role)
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

-- Grant membership so service_role can inherit
GRANT anon TO service_role;
GRANT authenticated TO service_role;

-- Step 8: Create some test data (store, owner, members) will be done in the
-- baseline migration application script, not here.

-- ============================================================================
-- END OF SETUP SCRIPT
-- ============================================================================
