-- ============================================================================
-- audit_rls_and_grants.sql
--
-- KiranaAssist — Phase 4.4.1.2 Database Security Catalog Audit Script
--
-- Performs complete catalog inspection across:
--   1. Table RLS enablement and FORCE ROW LEVEL SECURITY configuration (pg_class)
--   2. Effective RLS policies, commands, roles, and expressions (pg_policies)
--   3. Effective table-level permissions and privilege delegations (table_privileges)
--   4. Routine / Function execution privileges and SECURITY DEFINER attributes
--   5. Function search_path pinning and schema qualification (pg_proc)
--   6. Default ACL configuration (pg_default_acl)
-- ============================================================================

-- ============================================================================
-- 1. ROW LEVEL SECURITY (RLS) STATUS & FORCE CONFIGURATION
-- ============================================================================
SELECT 
    n.nspname AS schema_name,
    c.relname AS table_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'private')
  AND c.relkind = 'r'
ORDER BY n.nspname, c.relname;

-- ============================================================================
-- 2. COMPLETE POLICIES INSPECTION (PERMISSIVE VS RESTRICTIVE)
-- ============================================================================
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
ORDER BY tablename, cmd, policyname;

-- ============================================================================
-- 3. EFFECTIVE TABLE PRIVILEGES ACROSS ROLES
-- ============================================================================
SELECT 
    grantee,
    table_schema,
    table_name,
    string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.table_privileges
WHERE table_schema IN ('public', 'private')
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
GROUP BY grantee, table_schema, table_name
ORDER BY table_name, grantee;

-- ============================================================================
-- 4. SECURITY DEFINER FUNCTIONS & SEARCH_PATH PINNING
-- ============================================================================
SELECT 
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS identity_arguments,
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

-- ============================================================================
-- 5. FUNCTION EXECUTION PRIVILEGES (ROUTINE_PRIVILEGES)
-- ============================================================================
SELECT 
    routine_schema,
    routine_name,
    grantee,
    privilege_type
FROM information_schema.routine_privileges
WHERE routine_schema IN ('public', 'private')
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
ORDER BY routine_name, grantee;

-- ============================================================================
-- 6. DEFAULT PRIVILEGES (PG_DEFAULT_ACL)
-- ============================================================================
SELECT 
    defaclrole::regrole AS grantor,
    defaclnsp::regnamespace AS target_schema,
    defaclobjtype AS object_type,
    defaclacl AS default_acl
FROM pg_default_acl
ORDER BY grantor, target_schema;
