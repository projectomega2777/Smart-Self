-- ============================================================================
-- KIRANAASSIST POSTGRESQL 17 FUNCTIONAL VERIFICATION (RLS-FOCUSED)
-- Tests RLS policies using SET ROLE to drop superuser privileges.
-- ============================================================================

-- Grant test_auth role the same privileges as 'authenticated' gets from migrations
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO test_auth;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO test_anon;

-- Also grant sequence usage
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO test_auth, test_anon;

-- ============================================================================
-- TEST: RLS - Anonymous access denied
-- ============================================================================
SELECT 'TEST RLS-A: Anonymous access denied' AS test;

SET ROLE test_anon;
RESET kirana.auth.uid;
RESET kirana.auth.role;

-- As anon, should not see any stores (no SELECT grant + RLS blocks)
SELECT COUNT(*) AS stores_visible_to_anon FROM public.stores;

RESET ROLE;

-- ============================================================================
-- TEST: RLS - Authenticated store isolation
-- ============================================================================
SELECT 'TEST RLS-B: Authenticated store isolation' AS test;

SET ROLE test_auth;
SET kirana.auth.uid = '11111111-1111-1111-1111-111111111111';
SET kirana.auth.role = 'authenticated';

-- Owner should see their own store
SELECT COUNT(*) AS stores_visible_to_owner FROM public.stores;

-- Owner should see their own inventory items
SELECT COUNT(*) AS items_visible_to_owner FROM public.inventory_items;

RESET ROLE;

-- ============================================================================
-- TEST: RLS - Cross-store access denial
-- ============================================================================
SELECT 'TEST RLS-C: Cross-store access denial' AS test;

-- Switch to other store owner (uid 55555555...)
SET ROLE test_auth;
SET kirana.auth.uid = '55555555-5555-5555-5555-555555555555';
SET kirana.auth.role = 'authenticated';

-- Other owner should NOT see first store's data
SELECT COUNT(*) AS stores_visible_to_other FROM public.stores WHERE id = 'aaaaaaaa-aaaa-1111-1111-111111111111';

RESET ROLE;

-- Switch back to first store owner
SET ROLE test_auth;
SET kirana.auth.uid = '11111111-1111-1111-1111-111111111111';
SET kirana.auth.role = 'authenticated';

-- First store owner should see their store
SELECT COUNT(*) AS stores_visible_to_first_owner FROM public.stores WHERE id = 'aaaaaaaa-aaaa-1111-1111-111111111111';

RESET ROLE;

-- ============================================================================
-- TEST: RLS - service_role has full access
-- ============================================================================
SELECT 'TEST RLS-D: Service role full access' AS test;

SET ROLE test_service;
SELECT COUNT(*) AS stores_visible_to_service FROM public.stores;
RESET ROLE;

-- ============================================================================
-- END
-- ============================================================================
