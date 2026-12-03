-- ============================================================================
-- KIRANAASSIST BASELINE DATA INSERTION
-- Run after schema.sql + 3 baseline migrations have been applied.
-- Inserts 1 store and 4 memberships that must be preserved.
-- ============================================================================

INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at, confirmed_at)
VALUES
    ('11111111-1111-1111-1111-111111111111', 'owner@teststore.in', '{"full_name": "Store Owner"}'::jsonb, now(), now()),
    ('22222222-2222-2222-2222-222222222222', 'manager@teststore.in', '{"full_name": "Store Manager"}'::jsonb, now(), now()),
    ('33333333-3333-3333-3333-333333333333', 'cashier@teststore.in', '{"full_name": "Store Cashier"}'::jsonb, now(), now()),
    ('44444444-4444-4444-4444-444444444444', 'staff@teststore.in', '{"full_name": "Store Staff"}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.stores (id, owner_id, name, owner_name, phone, address, upi_id, currency)
VALUES
    ('aaaaaaaa-aaaa-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'Test Kirana Store', 'Store Owner', '+91-9876543210', '123 Main Street, Test City', 'owner@teststore.in@upi', '₹')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.store_members (id, store_id, user_id, role, email, status)
VALUES
    ('aaaaaaaa-0001-1111-1111-111111111111', 'aaaaaaaa-aaaa-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'owner', 'owner@teststore.in', 'active'),
    ('aaaaaaaa-0002-1111-1111-111111111111', 'aaaaaaaa-aaaa-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', 'manager', 'manager@teststore.in', 'active'),
    ('aaaaaaaa-0003-1111-1111-111111111111', 'aaaaaaaa-aaaa-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', 'cashier', 'cashier@teststore.in', 'active'),
    ('aaaaaaaa-0004-1111-1111-111111111111', 'aaaaaaaa-aaaa-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444', 'staff', 'staff@teststore.in', 'active')
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- END
-- ============================================================================
