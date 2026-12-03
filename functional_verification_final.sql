-- ============================================================================
-- KIRANAASSIST POSTGRESQL 17 FUNCTIONAL VERIFICATION (FULLY FIXED)
-- ============================================================================

-- Setup test roles with proper inheritance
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

-- Make test_auth inherit from authenticated (gets EXECUTE on private helpers)
GRANT authenticated TO test_auth;
-- Make test_anon inherit from anon
GRANT anon TO test_anon;
-- Make test_service inherit from service_role
GRANT service_role TO test_service;

-- ============================================================================
-- TEST 1: Verify baseline data preserved
-- ============================================================================
SELECT 'TEST 1: Baseline data preserved' AS test;
SELECT COUNT(*) AS stores FROM public.stores;
SELECT COUNT(*) AS members FROM public.store_members;

-- ============================================================================
-- TEST 2: Exercise invite_store_member_by_email RPC
-- ============================================================================
SELECT 'TEST 2: invite_store_member_by_email RPC' AS test;
SET kirana.auth.uid = '11111111-1111-1111-1111-111111111111';
SET kirana.auth.role = 'authenticated';

SELECT public.invite_store_member_by_email(
    'aaaaaaaa-aaaa-1111-1111-111111111111',
    'invited@teststore.in',
    'cashier'
) AS invite_result;

-- ============================================================================
-- TEST 3: Exercise inventory store_id immutability trigger
-- ============================================================================
SELECT 'TEST 3: Inventory store_id immutability trigger' AS test;

INSERT INTO public.inventory_items (id, store_id, name, unit, base_unit, stock_unit_factor, current_stock, current_stock_base, cost_price, selling_price, quantity_version)
VALUES ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-1111-1111-111111111111', 'Immutable Item', 'pcs', 'pcs', 1, 100, 100, 10.00, 15.00, 1)
RETURNING id, store_id;

-- Try to change store_id - should be blocked by trigger (42501)
UPDATE public.inventory_items 
SET store_id = '22222222-2222-2222-2222-222222222222' 
WHERE id = '11111111-1111-1111-1111-111111111111';

-- ============================================================================
-- TEST 4: Exercise RLS - anonymous access denied (as test_anon)
-- ============================================================================
SELECT 'TEST 4: Anonymous access denied' AS test;

SET ROLE test_anon;
RESET kirana.auth.uid;
RESET kirana.auth.role;

SELECT COUNT(*) AS stores_visible_to_anon FROM public.stores;

RESET ROLE;

-- ============================================================================
-- TEST 5: Exercise RLS - authenticated store isolation (as test_auth)
-- ============================================================================
SELECT 'TEST 5: Authenticated store isolation' AS test;

SET ROLE test_auth;
SET kirana.auth.uid = '11111111-1111-1111-1111-111111111111';
SET kirana.auth.role = 'authenticated';

SELECT COUNT(*) AS stores_visible_to_owner FROM public.stores;
SELECT COUNT(*) AS items_visible_to_owner FROM public.inventory_items;

RESET ROLE;

-- ============================================================================
-- TEST 6: Exercise RLS - cross-store access denial
-- ============================================================================
SELECT 'TEST 6: Cross-store access denial' AS test;

INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at, confirmed_at)
VALUES ('55555555-5555-5555-5555-555555555555', 'other@teststore.in', '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.stores (id, owner_id, name, owner_name, phone, address, currency)
VALUES ('22222222-2222-2222-2222-222222222222', '55555555-5555-5555-5555-555555555555', 'Other Store', 'Other Owner', '+91-0000000000', '456 Other St', '₹')
ON CONFLICT (id) DO NOTHING;

-- As other store owner, try to see first store
SET ROLE test_auth;
SET kirana.auth.uid = '55555555-5555-5555-5555-555555555555';
SET kirana.auth.role = 'authenticated';

SELECT COUNT(*) AS visible_to_other_owner FROM public.stores WHERE id = 'aaaaaaaa-aaaa-1111-1111-111111111111';

RESET ROLE;

-- ============================================================================
-- TEST 7: Exercise post_sale_atomic RPC
-- ============================================================================
SELECT 'TEST 7: post_sale_atomic RPC' AS test;

SET ROLE test_auth;
SET kirana.auth.uid = '33333333-3333-3333-3333-333333333333';
SET kirana.auth.role = 'authenticated';

-- Insert inventory item with stock
INSERT INTO public.inventory_items (id, store_id, name, unit, base_unit, stock_unit_factor, current_stock, current_stock_base, cost_price, selling_price, quantity_version)
VALUES ('33333333-3333-3333-3333-333333333333', 'aaaaaaaa-aaaa-1111-1111-111111111111', 'Sale Item', 'pcs', 'pcs', 1, 50, 50, 20.00, 30.00, 1)
ON CONFLICT (id) DO NOTHING;

-- Ensure pricing policy exists
INSERT INTO public.store_pricing_policies (store_id, max_manual_discount_percent, enforce_cost_price_floor, min_margin_percent, allow_cashier_override)
VALUES ('aaaaaaaa-aaaa-1111-1111-111111111111', 20.00, true, 0.00, true)
ON CONFLICT (store_id) DO NOTHING;

-- Post a sale
SELECT public.post_sale_atomic(
    'aaaaaaaa-aaaa-1111-1111-111111111111',
    '44444444-4444-4444-4444-444444444444',
    'SALE-001',
    'cash',
    '[{"inventory_item_id": "33333333-3333-3333-3333-333333333333", "product_name": "Sale Item", "quantity": 2, "unit_price": 30.00, "discount": 0, "total": 60.00, "unit": "pcs", "unit_factor": 1, "base_unit": "pcs", "stock_unit": "pcs", "stock_unit_factor": 1, "applied_price_type": "base"}]',
    NULL,
    '33333333-3333-3333-3333-333333333333',
    now(),
    NULL
) AS sale_result;

-- Check stock was deducted (50 - 2 = 48)
SELECT current_stock_base AS stock_after_sale FROM public.inventory_items WHERE id = '33333333-3333-3333-3333-333333333333';

RESET ROLE;

-- ============================================================================
-- TEST 8: Exercise cancel_sale_atomic RPC
-- ============================================================================
SELECT 'TEST 8: cancel_sale_atomic RPC' AS test;

SET ROLE test_auth;
SET kirana.auth.uid = '22222222-2222-2222-2222-222222222222';
SET kirana.auth.role = 'authenticated';

SELECT public.cancel_sale_atomic(
    'aaaaaaaa-aaaa-1111-1111-111111111111',
    '44444444-4444-4444-4444-444444444444',
    'Customer cancelled order',
    NULL
) AS cancel_result;

-- Check stock was restored (48 + 2 = 50)
SELECT current_stock_base AS stock_after_cancel FROM public.inventory_items WHERE id = '33333333-3333-3333-3333-333333333333';

RESET ROLE;

-- ============================================================================
-- TEST 9: Exercise issue_offline_authorization_ticket RPC
-- ============================================================================
SELECT 'TEST 9: issue_offline_authorization_ticket RPC' AS test;

SET ROLE test_auth;
SET kirana.auth.uid = '22222222-2222-2222-2222-222222222222';
SET kirana.auth.role = 'authenticated';

SELECT public.issue_offline_authorization_ticket(
    'aaaaaaaa-aaaa-1111-1111-111111111111',
    'test-device-001',
    24,
    'pos_offline_sale'
) AS ticket_result;

RESET ROLE;

-- ============================================================================
-- TEST 10: Verify CHECK constraints
-- ============================================================================
SELECT 'TEST 10: CHECK constraints' AS test;
SELECT conname FROM pg_constraint
WHERE conrelid = 'public.inventory_items'::regclass AND contype = 'c'
ORDER BY conname;

-- ============================================================================
-- END
-- ============================================================================
