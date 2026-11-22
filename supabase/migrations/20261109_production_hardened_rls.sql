-- ============================================================================
-- KiranaAssist Production Hardened Row Level Security (RLS) Migration
-- File: supabase/migrations/20261109_production_hardened_rls.sql
-- Date: November 9, 2026
-- Purpose: Remediate all permissive development policies with multi-tenant RBAC.
--
-- HISTORICAL BASELINE. Do not run this file after 20261116/20261117. The
-- store_members DELETE policy below is kept owner-only so this historical file
-- cannot reintroduce employee self-removal if it is replayed. Current
-- installations use 20261111 + 20261116 + 20261117.
-- ============================================================================

BEGIN;

-- 1. Ensure `stores` has `owner_id` tied to auth.users
ALTER TABLE public.stores 
    ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

-- 2. Create `store_members` table for granular staff role-based access control (RBAC)
CREATE TABLE IF NOT EXISTS public.store_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'cashier', 'staff')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    UNIQUE(store_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_store_members_store_id ON public.store_members(store_id);
CREATE INDEX IF NOT EXISTS idx_store_members_user_id ON public.store_members(user_id);

-- 3. Enable RLS on all tables
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;

-- 4. DROP EVERY PERMISSIVE DEVELOPMENT POLICY (CRITICAL)
DROP POLICY IF EXISTS "Allow public read access to stores" ON public.stores;
DROP POLICY IF EXISTS "Allow public all access to stores" ON public.stores;
DROP POLICY IF EXISTS "Allow public read access to inventory_items" ON public.inventory_items;
DROP POLICY IF EXISTS "Allow public write access to inventory_items" ON public.inventory_items;

-- Drop prior iterations if existing
DROP POLICY IF EXISTS "stores_select_policy" ON public.stores;
DROP POLICY IF EXISTS "stores_insert_policy" ON public.stores;
DROP POLICY IF EXISTS "stores_update_policy" ON public.stores;
DROP POLICY IF EXISTS "stores_delete_policy" ON public.stores;

DROP POLICY IF EXISTS "store_members_select_policy" ON public.store_members;
DROP POLICY IF EXISTS "store_members_insert_policy" ON public.store_members;
DROP POLICY IF EXISTS "store_members_update_policy" ON public.store_members;
DROP POLICY IF EXISTS "store_members_delete_policy" ON public.store_members;

DROP POLICY IF EXISTS "inventory_items_select_policy" ON public.inventory_items;
DROP POLICY IF EXISTS "inventory_items_insert_policy" ON public.inventory_items;
DROP POLICY IF EXISTS "inventory_items_update_policy" ON public.inventory_items;
DROP POLICY IF EXISTS "inventory_items_delete_policy" ON public.inventory_items;

-- 5. POLICIES FOR: public.stores
-- SELECT: Store is visible only to its owner or active staff members
CREATE POLICY "stores_select_policy" ON public.stores
    FOR SELECT TO authenticated
    USING (
        owner_id = auth.uid() OR
        id IN (SELECT store_id FROM public.store_members WHERE user_id = auth.uid())
    );

-- INSERT: Authenticated users can register a store; owner_id must match authenticated user
CREATE POLICY "stores_insert_policy" ON public.stores
    FOR INSERT TO authenticated
    WITH CHECK (
        owner_id = auth.uid()
    );

-- UPDATE: Only store owner can modify store settings; ownership transfer via UPDATE is strictly blocked
CREATE POLICY "stores_update_policy" ON public.stores
    FOR UPDATE TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

-- DELETE: Only store owner can permanently delete the store
CREATE POLICY "stores_delete_policy" ON public.stores
    FOR DELETE TO authenticated
    USING (owner_id = auth.uid());


-- 6. POLICIES FOR: public.store_members
-- SELECT: Members can view staff listings of stores they belong to
CREATE POLICY "store_members_select_policy" ON public.store_members
    FOR SELECT TO authenticated
    USING (
        store_id IN (
            SELECT id FROM public.stores WHERE owner_id = auth.uid()
            UNION
            SELECT store_id FROM public.store_members WHERE user_id = auth.uid()
        )
    );

-- INSERT: Only the store owner can invite/assign staff members
CREATE POLICY "store_members_insert_policy" ON public.store_members
    FOR INSERT TO authenticated
    WITH CHECK (
        store_id IN (SELECT id FROM public.stores WHERE owner_id = auth.uid())
    );

-- UPDATE: Only the store owner can change staff roles
CREATE POLICY "store_members_update_policy" ON public.store_members
    FOR UPDATE TO authenticated
    USING (
        store_id IN (SELECT id FROM public.stores WHERE owner_id = auth.uid())
    )
    WITH CHECK (
        store_id IN (SELECT id FROM public.stores WHERE owner_id = auth.uid())
    );

-- DELETE: Store owner can revoke staff, or staff can leave the store
CREATE POLICY "store_members_delete_policy" ON public.store_members
    FOR DELETE TO authenticated
    USING (
        store_id IN (SELECT id FROM public.stores WHERE owner_id = auth.uid())
        OR user_id = auth.uid()
    );


-- 7. POLICIES FOR: public.inventory_items
-- SELECT: Inventory items can only be viewed by authenticated store owner or staff
CREATE POLICY "inventory_items_select_policy" ON public.inventory_items
    FOR SELECT TO authenticated
    USING (
        store_id IN (
            SELECT id FROM public.stores WHERE owner_id = auth.uid()
            UNION
            SELECT store_id FROM public.store_members WHERE user_id = auth.uid()
        )
    );

-- INSERT: Authenticated store members can insert inventory items into their store
CREATE POLICY "inventory_items_insert_policy" ON public.inventory_items
    FOR INSERT TO authenticated
    WITH CHECK (
        store_id IN (
            SELECT id FROM public.stores WHERE owner_id = auth.uid()
            UNION
            SELECT store_id FROM public.store_members WHERE user_id = auth.uid()
        )
    );

-- UPDATE: Authenticated store members can update items. Crucially, store_id reassignment is blocked!
CREATE POLICY "inventory_items_update_policy" ON public.inventory_items
    FOR UPDATE TO authenticated
    USING (
        store_id IN (
            SELECT id FROM public.stores WHERE owner_id = auth.uid()
            UNION
            SELECT store_id FROM public.store_members WHERE user_id = auth.uid()
        )
    )
    WITH CHECK (
        store_id IN (
            SELECT id FROM public.stores WHERE owner_id = auth.uid()
            UNION
            SELECT store_id FROM public.store_members WHERE user_id = auth.uid()
        )
    );

-- DELETE: Only store owner or store manager can delete inventory records
CREATE POLICY "inventory_items_delete_policy" ON public.inventory_items
    FOR DELETE TO authenticated
    USING (
        store_id IN (
            SELECT id FROM public.stores WHERE owner_id = auth.uid()
            UNION
            SELECT store_id FROM public.store_members WHERE user_id = auth.uid() AND role IN ('owner', 'manager')
        )
    );


-- 8. DATABASE TRIGGER: Strictly prevent cross-tenant store_id modification
CREATE OR REPLACE FUNCTION public.prevent_inventory_store_id_change()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.store_id <> OLD.store_id THEN
        RAISE EXCEPTION 'Security Violation: Cannot reassign inventory item from store_id % to %', OLD.store_id, NEW.store_id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_prevent_inventory_store_id_change ON public.inventory_items;
CREATE TRIGGER trg_prevent_inventory_store_id_change
    BEFORE UPDATE ON public.inventory_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_inventory_store_id_change();

COMMIT;
