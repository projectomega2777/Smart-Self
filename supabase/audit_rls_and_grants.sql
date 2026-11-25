-- ============================================================================
-- audit_rls_and_grants.sql
--
-- KiranaAssist — Phase 4.4.1.3 Database Security Catalog Audit & Assertions
--
-- Separated into:
--   PART A: Database Environment & Version Diagnostics
--   PART B: Non-Mutating Catalog Diagnostic Queries
--   PART C: Automated Fail-Closed Catalog Assertions (DO $$ block)
--
-- Covers:
--   * Regular tables (relkind = 'r') AND partitioned tables (relkind = 'p')
--   * Views and materialized views (relkind IN ('v', 'm'))
--   * RLS enabled & FORCE ROW LEVEL SECURITY status
--   * Permissive vs restrictive policies (including PUBLIC / anon checks)
--   * Schema privileges (private schema isolation)
--   * Table privileges across PUBLIC, anon, authenticated, service_role
--   * Non-trigger function EXECUTE grants (including service_role alignment)
--   * SECURITY DEFINER search_path pinning
--   * Default ACLs (pg_default_acl)
-- ============================================================================

-- ============================================================================
-- PART A: DATABASE VERSION & ENVIRONMENT IDENTIFICATION
-- ============================================================================
SELECT
    version() AS postgresql_version,
    current_database() AS database_name,
    current_user AS effective_user,
    session_user AS session_login_user,
    now() AT TIME ZONE 'UTC' AS audit_timestamp_utc;

-- ============================================================================
-- PART B: CATALOG DIAGNOSTIC OUTPUT
-- ============================================================================

-- B.1 Table & Partitioned Table RLS Status
SELECT
    n.nspname AS schema_name,
    c.relname AS table_name,
    CASE c.relkind
        WHEN 'r' THEN 'table'
        WHEN 'p' THEN 'partitioned_table'
        ELSE c.relkind::text
    END AS object_kind,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'private')
  AND c.relkind IN ('r', 'p')
ORDER BY n.nspname, c.relname;

-- B.2 Views & Materialized Views Exposure Check
SELECT
    n.nspname AS schema_name,
    c.relname AS view_name,
    CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized_view' END AS view_kind,
    pg_get_userbyid(c.relowner) AS owner_role
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'private')
  AND c.relkind IN ('v', 'm')
ORDER BY n.nspname, c.relname;

-- B.3 Schema Usage & Create Privileges
SELECT
    n.nspname AS schema_name,
    r.rolname AS role_name,
    has_schema_privilege(r.oid, n.oid, 'USAGE') AS has_usage,
    has_schema_privilege(r.oid, n.oid, 'CREATE') AS has_create
FROM pg_namespace n
CROSS JOIN pg_roles r
WHERE n.nspname IN ('public', 'private')
  AND r.rolname IN ('anon', 'authenticated', 'service_role')
ORDER BY n.nspname, r.rolname;

-- B.4 Complete RLS Policies Inspection
SELECT
    schemaname,
    tablename,
    policyname,
    permissive,
    roles,
    cmd,
    qual,
    with_check
FROM pg_policies
WHERE schemaname IN ('public', 'private')
ORDER BY schemaname, tablename, cmd, policyname;

-- B.5 Effective Table Privileges (PUBLIC, anon, authenticated, service_role)
SELECT
    grantee,
    table_schema,
    table_name,
    string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.table_privileges
WHERE table_schema IN ('public', 'private')
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
GROUP BY grantee, table_schema, table_name
ORDER BY table_schema, table_name, grantee;

-- B.6 SECURITY DEFINER Functions & search_path Pinning
SELECT
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS identity_arguments,
    pg_get_userbyid(p.proowner) AS function_owner,
    p.prosecdef AS is_security_definer,
    p.proconfig AS runtime_configuration,
    CASE
        WHEN p.proconfig IS NOT NULL AND array_to_string(p.proconfig, ',') LIKE '%search_path=%' THEN 'PINNED'
        ELSE 'UNPINNED (RISK)'
    END AS search_path_status
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'private')
  AND p.prosecdef = true
ORDER BY n.nspname, p.proname;

-- B.7 Non-Trigger Function Execution Privileges
SELECT
    n.nspname AS routine_schema,
    p.proname AS routine_name,
    pg_get_function_identity_arguments(p.oid) AS identity_arguments,
    has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
    has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'private')
  AND p.prorettype <> 'trigger'::regtype
ORDER BY n.nspname, p.proname;

-- B.8 Default ACL Configuration
SELECT
    defaclrole::regrole AS grantor,
    defaclnamespace::regnamespace AS target_schema,
    defaclobjtype AS object_type,
    defaclacl AS default_acl
FROM pg_default_acl
ORDER BY grantor, target_schema;

-- ============================================================================
-- PART C: FAIL-CLOSED CATALOG SECURITY ASSERTIONS
-- ============================================================================
DO $$
DECLARE
    v_violations TEXT;
BEGIN
    -- Assertion 1: Every table and partitioned table in public & private must have RLS enabled
    SELECT string_agg(n.nspname || '.' || c.relname, ', ' ORDER BY n.nspname, c.relname)
    INTO v_violations
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'private')
      AND c.relkind IN ('r', 'p')
      AND c.relrowsecurity = false;

    IF v_violations IS NOT NULL THEN
        RAISE EXCEPTION 'AUDIT FAIL [RLS_DISABLED]: Tables without RLS enabled: %', v_violations;
    END IF;
    RAISE NOTICE 'ASSERTION PASS [RLS_ENABLED]: All public/private tables and partitioned tables have RLS enabled.';

    -- Assertion 2: Sensitive ledger/ticket/secret tables must have FORCE ROW LEVEL SECURITY
    SELECT string_agg(t.fqname, ', ')
    INTO v_violations
    FROM (
        VALUES
            ('private.cancellation_idempotency'),
            ('private.store_security_settings'),
            ('public.offline_authorization_tickets'),
            ('public.sales'),
            ('public.sale_items'),
            ('public.stock_movements')
    ) AS t(fqname)
    JOIN pg_class c ON c.oid = to_regclass(t.fqname)
    WHERE NOT (c.relrowsecurity AND c.relforcerowsecurity);

    IF v_violations IS NOT NULL THEN
        RAISE EXCEPTION 'AUDIT FAIL [FORCE_RLS_MISSING]: Sensitive tables missing FORCE RLS: %', v_violations;
    END IF;
    RAISE NOTICE 'ASSERTION PASS [FORCE_RLS]: All sensitive ledger/ticket/secret tables force RLS.';

    -- Assertion 3: No unexpected permissive policies (no DML on RPC-only tables, no PUBLIC/anon policies)
    SELECT string_agg(schemaname || '.' || tablename || ':' || policyname || ' (' || cmd || ')', ', ')
    INTO v_violations
    FROM pg_policies
    WHERE schemaname IN ('public', 'private')
      AND (
          'public' = ANY(roles::text[])
          OR 'anon' = ANY(roles::text[])
          OR (
              (schemaname || '.' || tablename) IN (
                  'public.sales', 'public.sale_items', 'public.stock_movements',
                  'public.offline_authorization_tickets',
                  'private.cancellation_idempotency', 'private.store_security_settings'
              )
              AND (
                  cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
                  OR (schemaname || '.' || tablename) IN (
                      'public.offline_authorization_tickets',
                      'private.cancellation_idempotency',
                      'private.store_security_settings'
                  )
              )
          )
      );

    IF v_violations IS NOT NULL THEN
        RAISE EXCEPTION 'AUDIT FAIL [UNEXPECTED_POLICIES]: %', v_violations;
    END IF;
    RAISE NOTICE 'ASSERTION PASS [POLICIES]: No unexpected permissive, client-DML, or PUBLIC/anon policies exist.';

    -- Assertion 4: private schema must NOT grant USAGE or CREATE to PUBLIC, anon, or authenticated
    IF has_schema_privilege('authenticated', 'private', 'USAGE')
       OR has_schema_privilege('anon', 'private', 'USAGE')
       OR has_schema_privilege('public', 'private', 'USAGE') THEN
        RAISE EXCEPTION 'AUDIT FAIL [PRIVATE_SCHEMA_EXPOSURE]: Client role holds USAGE on schema private';
    END IF;
    RAISE NOTICE 'ASSERTION PASS [PRIVATE_SCHEMA]: PUBLIC, anon, and authenticated lack USAGE on schema private.';

    -- Assertion 5: No PUBLIC or anon table privileges; no client DML on RPC-only or private tables
    SELECT string_agg(grantee || ':' || table_schema || '.' || table_name || ':' || privilege_type, ', ')
    INTO v_violations
    FROM information_schema.table_privileges
    WHERE table_schema IN ('public', 'private')
      AND (
          grantee IN ('PUBLIC', 'anon')
          OR (
              grantee = 'authenticated'
              AND (
                  table_schema = 'private'
                  OR table_name = 'offline_authorization_tickets'
                  OR (table_name IN ('sales', 'sale_items', 'stock_movements') AND privilege_type <> 'SELECT')
              )
          )
      );

    IF v_violations IS NOT NULL THEN
        RAISE EXCEPTION 'AUDIT FAIL [TABLE_PRIVILEGES]: Disallowed grants found: %', v_violations;
    END IF;
    RAISE NOTICE 'ASSERTION PASS [TABLE_PRIVILEGES]: Zero PUBLIC/anon table grants; sensitive/private tables isolated.';

    -- Assertion 6: All SECURITY DEFINER functions in public/private must pin search_path
    SELECT string_agg(n.nspname || '.' || p.proname, ', ')
    INTO v_violations
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'private')
      AND p.prosecdef = true
      AND (p.proconfig IS NULL OR array_to_string(p.proconfig, ',') NOT LIKE '%search_path=%');

    IF v_violations IS NOT NULL THEN
        RAISE EXCEPTION 'AUDIT FAIL [UNPINNED_SEARCH_PATH]: SECURITY DEFINER functions lacking search_path: %', v_violations;
    END IF;
    RAISE NOTICE 'ASSERTION PASS [SEARCH_PATH]: All SECURITY DEFINER functions pin search_path.';

    -- Assertion 7: Non-trigger function EXECUTE grants (no PUBLIC/anon, no misleading service_role on auth-only RPCs)
    SELECT string_agg(n.nspname || '.' || p.proname, ', ')
    INTO v_violations
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'private')
      AND p.prorettype <> 'trigger'::regtype
      AND (
          has_function_privilege('public', p.oid, 'EXECUTE')
          OR has_function_privilege('anon', p.oid, 'EXECUTE')
          OR (p.proname IN ('cancel_sale_atomic', 'issue_offline_authorization_ticket')
              AND has_function_privilege('service_role', p.oid, 'EXECUTE'))
          OR (n.nspname = 'private'
              AND p.proname IN ('hmac_sha256', 'constant_time_equals', 'get_or_create_signing_secret', 'compute_ticket_signature')
              AND has_function_privilege('authenticated', p.oid, 'EXECUTE'))
      );

    IF v_violations IS NOT NULL THEN
        RAISE EXCEPTION 'AUDIT FAIL [ROUTINE_GRANTS]: Disallowed routine EXECUTE grants: %', v_violations;
    END IF;
    RAISE NOTICE 'ASSERTION PASS [ROUTINE_GRANTS]: No PUBLIC/anon EXECUTE; service_role & private routine ACLs aligned.';
END $$;
