-- ============================================================================
-- STAGING_C17_REGRESSION_TESTS.sql
-- C-17 Privilege Root Cause — Regression Tests
-- Disposable PostgreSQL 17 only. No staging or production access.
--
-- These tests verify that cancel_sale_atomic privilege behavior matches
-- the intended design after migration 20261128.
--
-- Root cause: service_role inherits EXECUTE from authenticated (role B).
-- Defense-in-depth: function body rejects service_role callers.
-- ============================================================================

-- Test setup assumptions:
--   - Disposable PostgreSQL 17.12 database
--   - All 15 migrations applied (including 20261128_phase_4_4_1_3)
--   - auth.uid() / auth.role() simulated via GUCs (not real Supabase Auth)
--   - Roles: test_anon (inherits anon), test_auth (inherits authenticated),
--     test_service (inherits service_role)
--   - test_service inherits from service_role which inherits from authenticated

-- ---------------------------------------------------------------------------
-- Setup: create test roles if not already present
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'test_anon') THEN
        CREATE ROLE test_anon LOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'test_auth') THEN
        CREATE ROLE test_auth LOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'test_service') THEN
        CREATE ROLE test_service LOGIN;
    END IF;
END $$;

GRANT anon TO test_anon;
GRANT authenticated TO test_auth;
GRANT service_role TO test_service;

-- ---------------------------------------------------------------------------
-- C17-T01: Direct ACL — only postgres and authenticated have EXECUTE
-- ---------------------------------------------------------------------------
SELECT 'C17-T01' AS test_id, 'Direct ACL — postgres + authenticated only' AS description;
SELECT (aclexplode(p.proacl)).grantee::regrole AS grantee,
       (aclexplode(p.proacl)).privilege_type
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'cancel_sale_atomic'
ORDER BY grantee;
-- Expected: postgres=EXECUTE, authenticated=EXECUTE. No service_role, no PUBLIC.

-- ---------------------------------------------------------------------------
-- C17-T02: Direct ACL — PUBLIC has zero entries
-- ---------------------------------------------------------------------------
SELECT 'C17-T02' AS test_id, 'Direct ACL — PUBLIC has zero entries' AS description;
SELECT COUNT(*) AS public_acl_entries
FROM aclexplode(
    (SELECT proacl FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname='cancel_sale_atomic')
) a
WHERE a.grantee = 0;
-- Expected: 0

-- ---------------------------------------------------------------------------
-- C17-T03: Role membership — service_role inherits from authenticated
-- ---------------------------------------------------------------------------
SELECT 'C17-T03' AS test_id, 'service_role inherits from authenticated' AS description;
SELECT COUNT(*) AS membership_count
FROM pg_auth_members g
JOIN pg_roles r1 ON r1.oid = g.member
JOIN pg_roles r2 ON r2.oid = g.roleid
WHERE r1.rolname = 'service_role'
  AND r2.rolname = 'authenticated';
-- Expected: 1

-- ---------------------------------------------------------------------------
-- C17-T04: Role membership — service_role inherits from anon
-- ---------------------------------------------------------------------------
SELECT 'C17-T04' AS test_id, 'service_role inherits from anon' AS description;
SELECT COUNT(*) AS membership_count
FROM pg_auth_members g
JOIN pg_roles r1 ON r1.oid = g.member
JOIN pg_roles r2 ON r2.oid = g.roleid
WHERE r1.rolname = 'service_role'
  AND r2.rolname = 'anon';
-- Expected: 1

-- ---------------------------------------------------------------------------
-- C17-T05: Effective EXECUTE — service_role has EXECUTE (inherited)
-- ---------------------------------------------------------------------------
SELECT 'C17-T05' AS test_id, 'service_role effective EXECUTE = true (inherited)' AS description;
SELECT has_function_privilege('service_role', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE') AS service_role_execute;
-- Expected: true (inherited from authenticated)

-- ---------------------------------------------------------------------------
-- C17-T06: Effective EXECUTE — authenticated has EXECUTE (direct)
-- ---------------------------------------------------------------------------
SELECT 'C17-T06' AS test_id, 'authenticated effective EXECUTE = true (direct)' AS description;
SELECT has_function_privilege('authenticated', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE') AS authenticated_execute;
-- Expected: true

-- ---------------------------------------------------------------------------
-- C17-T07: Effective EXECUTE — anon has NO EXECUTE
-- ---------------------------------------------------------------------------
SELECT 'C17-T07' AS test_id, 'anon effective EXECUTE = false' AS description;
SELECT has_function_privilege('anon', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE') AS anon_execute;
-- Expected: false

-- ---------------------------------------------------------------------------
-- C17-T08: Effective EXECUTE — test_service has EXECUTE (through inheritance chain)
-- ---------------------------------------------------------------------------
SELECT 'C17-T08' AS test_id, 'test_service effective EXECUTE = true (inherited)' AS description;
SELECT has_function_privilege('test_service', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE') AS test_service_execute;
-- Expected: true

-- ---------------------------------------------------------------------------
-- C17-T09: Function body rejects service_role callers (defense-in-depth)
-- ---------------------------------------------------------------------------
SELECT 'C17-T09' AS test_id, 'Function body rejects service_role caller' AS description;
SET ROLE test_service;
-- This should fail at the identity check inside the function, NOT at EXECUTE privilege
SELECT public.cancel_sale_atomic(
    'aaaaaaaa-aaaa-1111-1111-111111111111',
    '00000000-0000-0000-0000-000000000000',
    'test reason',
    NULL
) AS call_result;
RESET ROLE;
-- Expected: ERROR "Security Violation: Authenticated identity required to cancel sales"
-- (not a 42501 EXECUTE denial — the function is callable but rejects the context)

-- ---------------------------------------------------------------------------
-- C17-T10: Authenticated owner can execute cancel_sale_atomic (positive test)
-- ---------------------------------------------------------------------------
SELECT 'C17-T10' AS test_id, 'Authenticated owner can invoke cancel_sale_atomic' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '11111111-1111-1111-1111-111111111111';
SET kirana.auth.role = 'authenticated';
-- Will fail at "Sale not found" (02000), which proves EXECUTE permission exists
SELECT public.cancel_sale_atomic(
    'aaaaaaaa-aaaa-1111-1111-111111111111',
    '00000000-0000-0000-0000-000000000000',
    'test reason',
    NULL
) AS call_result;
RESET ROLE;
-- Expected: ERROR "Sale ... not found" (02000) — proves EXECUTE exists, sale doesn't

-- ---------------------------------------------------------------------------
-- C17-T11: Function has exactly one overload
-- ---------------------------------------------------------------------------
SELECT 'C17-T11' AS test_id, 'Exactly one cancel_sale_atomic overload' AS description;
SELECT COUNT(*) AS overload_count
FROM pg_proc
WHERE proname = 'cancel_sale_atomic';
-- Expected: 1

-- ---------------------------------------------------------------------------
-- C17-T12: Function is SECURITY DEFINER with pinned search_path
-- ---------------------------------------------------------------------------
SELECT 'C17-T12' AS test_id, 'SECURITY DEFINER with pinned search_path' AS description;
SELECT prosecdef AS security_definer,
       proconfig IS NOT NULL AND array_to_string(proconfig, ',') LIKE '%search_path=%' AS search_path_pinned
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'cancel_sale_atomic';
-- Expected: security_definer = true, search_path_pinned = true

-- ---------------------------------------------------------------------------
-- C17-T13: service_role has USAGE on public schema (not a blocker)
-- ---------------------------------------------------------------------------
SELECT 'C17-T13' AS test_id, 'service_role USAGE on public schema = true' AS description;
SELECT has_schema_privilege('service_role', 'public', 'USAGE') AS service_role_public_usage;
-- Expected: true (not a security issue — public schema USAGE is standard)

-- ---------------------------------------------------------------------------
-- C17-T14: authenticated does NOT have USAGE on private schema
-- ---------------------------------------------------------------------------
SELECT 'C17-T14' AS test_id, 'authenticated private schema USAGE = false' AS description;
SELECT has_schema_privilege('authenticated', 'private', 'USAGE') AS authenticated_private_usage;
-- Expected: false (correct — private schema isolated from authenticated)

-- ---------------------------------------------------------------------------
-- END
-- ---------------------------------------------------------------------------
