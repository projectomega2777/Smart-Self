-- ============================================================================
-- STAGING ROLE AUTHORIZATION TEST REPORT — DISPOSABLE POSTGRESQL 17
-- KiranaAssist Phase 5 — Workstream C
-- Tests: Owner, Manager, Cashier, Staff, Anonymous, Service Role
-- ============================================================================

-- Setup test roles if they don't exist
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

-- Grant inherited roles
GRANT anon TO test_anon;
GRANT authenticated TO test_auth;
GRANT service_role TO test_service;

-- Grant table privileges matching migration final state
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO test_auth;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO test_anon;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO test_auth, test_anon;

-- ============================================================================
-- TEST C-01: Anonymous access — stores table (should be 0 rows, RLS denied)
-- ============================================================================
SELECT 'C-01' AS test_id, 'Anonymous access — stores' AS description;
SET ROLE test_anon;
RESET kirana.auth.uid;
RESET kirana.auth.role;
SELECT COUNT(*) AS actual_rows FROM public.stores;
RESET ROLE;

-- ============================================================================
-- TEST C-02: Anonymous access — inventory_items table (should be 0 rows)
-- ============================================================================
SELECT 'C-02' AS test_id, 'Anonymous access — inventory_items' AS description;
SET ROLE test_anon;
SELECT COUNT(*) AS actual_rows FROM public.inventory_items;
RESET ROLE;

-- ============================================================================
-- TEST C-03: Anonymous access — sales table (should be 0 rows)
-- ============================================================================
SELECT 'C-03' AS test_id, 'Anonymous access — sales' AS description;
SET ROLE test_anon;
SELECT COUNT(*) AS actual_rows FROM public.sales;
RESET ROLE;

-- ============================================================================
-- TEST C-04: Anonymous access — private schema USAGE (should be false)
-- ============================================================================
SELECT 'C-04' AS test_id, 'Anonymous — private schema USAGE' AS description;
SET ROLE test_anon;
SELECT has_schema_privilege('test_anon', 'private', 'USAGE') AS actual_anon_private_usage;
RESET ROLE;

-- ============================================================================
-- TEST C-05: Authenticated OWNER — own store access (should see 1 row)
-- ============================================================================
SELECT 'C-05' AS test_id, 'Authenticated OWNER — own store' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '11111111-1111-1111-1111-111111111111';
SET kirana.auth.role = 'authenticated';
SELECT COUNT(*) AS actual_rows FROM public.stores WHERE id = 'aaaaaaaa-aaaa-1111-1111-111111111111';
RESET ROLE;

-- ============================================================================
-- TEST C-06: Authenticated OWNER — cross-store access denial (should be 0)
-- ============================================================================
SELECT 'C-06' AS test_id, 'Authenticated OWNER — cross-store denial' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '11111111-1111-1111-1111-111111111111';
SET kirana.auth.role = 'authenticated';
SELECT COUNT(*) AS actual_rows FROM public.stores WHERE id = '22222222-2222-2222-2222-222222222222';
RESET ROLE;

-- ============================================================================
-- TEST C-07: Authenticated MANAGER — own store access (should see 1 row)
-- ============================================================================
SELECT 'C-07' AS test_id, 'Authenticated MANAGER — own store' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '22222222-2222-2222-2222-222222222222';
SET kirana.auth.role = 'authenticated';
SELECT COUNT(*) AS actual_rows FROM public.stores WHERE id = 'aaaaaaaa-aaaa-1111-1111-111111111111';
RESET ROLE;

-- ============================================================================
-- TEST C-08: Authenticated CASHIER — own store access (should see 1 row)
-- ============================================================================
SELECT 'C-08' AS test_id, 'Authenticated CASHIER — own store' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '33333333-3333-3333-3333-333333333333';
SET kirana.auth.role = 'authenticated';
SELECT COUNT(*) AS actual_rows FROM public.stores WHERE id = 'aaaaaaaa-aaaa-1111-1111-111111111111';
RESET ROLE;

-- ============================================================================
-- TEST C-09: Authenticated STAFF — own store access (should see 1 row)
-- ============================================================================
SELECT 'C-09' AS test_id, 'Authenticated STAFF — own store' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '44444444-4444-4444-4444-444444444444';
SET kirana.auth.role = 'authenticated';
SELECT COUNT(*) AS actual_rows FROM public.stores WHERE id = 'aaaaaaaa-aaaa-1111-1111-111111111111';
RESET ROLE;

-- ============================================================================
-- TEST C-10: Authenticated STAFF — cross-store access denial (should be 0)
-- ============================================================================
SELECT 'C-10' AS test_id, 'Authenticated STAFF — cross-store denial' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '44444444-4444-4444-4444-444444444444';
SET kirana.auth.role = 'authenticated';
SELECT COUNT(*) AS actual_rows FROM public.stores WHERE id = '22222222-2222-2222-2222-222222222222';
RESET ROLE;

-- ============================================================================
-- TEST C-11: Authenticated STAFF — inventory read (should see own store items)
-- ============================================================================
SELECT 'C-11' AS test_id, 'Authenticated STAFF — inventory read' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '44444444-4444-4444-4444-444444444444';
SET kirana.auth.role = 'authenticated';
SELECT COUNT(*) AS actual_rows FROM public.inventory_items WHERE store_id = 'aaaaaaaa-aaaa-1111-1111-111111111111';
RESET ROLE;

-- ============================================================================
-- TEST C-12: Authenticated STAFF — inventory update denial (staff cannot update)
-- ============================================================================
SELECT 'C-12' AS test_id, 'Authenticated STAFF — inventory update denial' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '44444444-4444-4444-4444-444444444444';
SET kirana.auth.role = 'authenticated';
-- Staff should NOT be able to directly UPDATE inventory (only via RPC)
UPDATE public.inventory_items SET current_stock = 999 WHERE id = '11111111-1111-1111-1111-111111111111';
RESET ROLE;

-- ============================================================================
-- TEST C-13: Authenticated OWNER — cancel_sale_atomic RPC execution
-- ============================================================================
SELECT 'C-13' AS test_id, 'Authenticated OWNER — cancel_sale_atomic RPC' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '11111111-1111-1111-1111-111111111111';
SET kirana.auth.role = 'authenticated';
-- Verify function is callable (will fail if sale doesn't exist, but EXECUTE permission should be present)
SELECT public.cancel_sale_atomic('aaaaaaaa-aaaa-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'test reason', NULL) AS actual_result;
RESET ROLE;

-- ============================================================================
-- TEST C-14: Authenticated MANAGER — cancel_sale_atomic RPC execution
-- ============================================================================
SELECT 'C-14' AS test_id, 'Authenticated MANAGER — cancel_sale_atomic RPC' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '22222222-2222-2222-2222-222222222222';
SET kirana.auth.role = 'authenticated';
SELECT public.cancel_sale_atomic('aaaaaaaa-aaaa-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'test reason', NULL) AS actual_result;
RESET ROLE;

-- ============================================================================
-- TEST C-15: Authenticated CASHIER — cancel_sale_atomic RPC denial
-- ============================================================================
SELECT 'C-15' AS test_id, 'Authenticated CASHIER — cancel_sale_atomic denial' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '33333333-3333-3333-3333-333333333333';
SET kirana.auth.role = 'authenticated';
SELECT public.cancel_sale_atomic('aaaaaaaa-aaaa-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'test reason', NULL) AS actual_result;
RESET ROLE;

-- ============================================================================
-- TEST C-16: Service role — private schema USAGE (should be true)
-- ============================================================================
SELECT 'C-16' AS test_id, 'Service role — private schema USAGE' AS description;
SET ROLE test_service;
SELECT has_schema_privilege('test_service', 'private', 'USAGE') AS actual_service_private_usage;
RESET ROLE;

-- ============================================================================
-- TEST C-17: Service role — cancel_sale_atomic EXECUTE (should be false — REVOKED)
-- ============================================================================
SELECT 'C-17' AS test_id, 'Service role — cancel_sale_atomic EXECUTE' AS description;
SET ROLE test_service;
SELECT has_function_privilege('test_service', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE') AS actual_service_cancel_exec;
RESET ROLE;

-- ============================================================================
-- TEST C-18: Service role — post_sale_atomic EXECUTE (should be true — GRANTED)
-- ============================================================================
SELECT 'C-18' AS test_id, 'Service role — post_sale_atomic EXECUTE' AS description;
SET ROLE test_service;
SELECT has_function_privilege('test_service', 'public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ, JSONB)', 'EXECUTE') AS actual_service_post_exec;
RESET ROLE;

-- ============================================================================
-- TEST C-19: Authenticated — private schema USAGE (should be false — REVOKED in 20261128)
-- ============================================================================
SELECT 'C-19' AS test_id, 'Authenticated — private schema USAGE' AS description;
SET ROLE test_auth;
SET kirana.auth.uid = '11111111-1111-1111-1111-111111111111';
SET kirana.auth.role = 'authenticated';
SELECT has_schema_privilege('test_auth', 'private', 'USAGE') AS actual_auth_private_usage;
RESET ROLE;

-- ============================================================================
-- TEST C-20: Anonymous — private.schema direct function call (should fail)
-- ============================================================================
SELECT 'C-20' AS test_id, 'Anonymous — private.is_store_owner direct call' AS description;
SET ROLE test_anon;
RESET kirana.auth.uid;
RESET kirana.auth.role;
SELECT private.is_store_owner('aaaaaaaa-aaaa-1111-1111-111111111111') AS actual_anon_private_call;
RESET ROLE;

-- ============================================================================
-- END
-- ============================================================================
