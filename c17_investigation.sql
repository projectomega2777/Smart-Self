-- C-17 Root Cause Investigation — Disposable PostgreSQL 17
-- Investigating why service_role appears to have EXECUTE on cancel_sale_atomic
-- despite the migration REVOKE.

-- 1. Direct ACL
SELECT '1. DIRECT ACL' AS check_type;
SELECT (aclexplode(p.proacl)).grantee::regrole AS grantee, (aclexplode(p.proacl)).privilege_type
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'cancel_sale_atomic';

-- 2. PUBLIC privilege — check if PUBLIC (oid=0) has an ACL entry
SELECT '2. PUBLIC PRIVILEGE (ACL)' AS check_type;
SELECT COUNT(*) AS public_acl_entries
FROM aclexplode(
    (SELECT proacl FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace 
     WHERE n.nspname='public' AND p.proname='cancel_sale_atomic')
) a
WHERE a.grantee = 0;

-- 3. Role membership for service_role
SELECT '3. SERVICE_ROLE MEMBERSHIP' AS check_type;
SELECT 
    r1.rolname AS member_role,
    r2.rolname AS parent_role
FROM pg_auth_members g
JOIN pg_roles r1 ON r1.oid = g.member
JOIN pg_roles r2 ON r2.oid = g.roleid
WHERE r1.rolname = 'service_role'
ORDER BY r2.rolname;

-- 4. Effective EXECUTE privileges
SELECT '4. EFFECTIVE EXECUTE PRIVILEGES' AS check_type;
SELECT 
    has_function_privilege('service_role', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE') AS service_role_execute,
    has_function_privilege('authenticated', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE') AS authenticated_execute,
    has_function_privilege('anon', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE') AS anon_execute;

-- 5. Schema USAGE
SELECT '5. SCHEMA USAGE' AS check_type;
SELECT 
    has_schema_privilege('service_role', 'public', 'USAGE') AS service_role_public_usage,
    has_schema_privilege('authenticated', 'public', 'USAGE') AS authenticated_public_usage,
    has_schema_privilege('anon', 'public', 'USAGE') AS anon_public_usage,
    has_schema_privilege('service_role', 'private', 'USAGE') AS service_role_private_usage,
    has_schema_privilege('authenticated', 'private', 'USAGE') AS authenticated_private_usage;

-- 6. Effective callable access as test_service (inherits service_role)
SELECT '6. ACTUAL CALLABLE AS test_service' AS check_type;
SET ROLE test_service;
SELECT has_function_privilege('current_user', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE') AS test_service_execute;
RESET ROLE;

-- 7. Function overloads
SELECT '7. FUNCTION OVERLOADS' AS check_type;
SELECT proname, pg_get_function_identity_arguments(oid) AS signature
FROM pg_proc 
WHERE proname = 'cancel_sale_atomic';

-- 8. Default privileges
SELECT '8. DEFAULT PRIVILEGES' AS check_type;
SELECT defaclrole::regrole AS grantor, defaclnamespace::regnamespace AS namespace, defaclobjtype AS objtype, defaclacl AS acl
FROM pg_default_acl;

-- 9. Function details
SELECT '9. FUNCTION DETAILS' AS check_type;
SELECT 
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS signature,
    pg_get_userbyid(p.proowner) AS function_owner,
    p.prosecdef AS security_definer,
    p.proacl AS raw_acl
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'cancel_sale_atomic';
