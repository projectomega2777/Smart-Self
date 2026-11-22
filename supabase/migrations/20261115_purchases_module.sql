-- ============================================================================
-- KiranaAssist — Purchases Module Schema & Row Level Security
-- File: supabase/migrations/20261115_purchases_module.sql
-- Date: 2026-11-15
--
-- Purpose
--   Create all purchases-related tables with hardened RLS policies following
--   the existing authorization model established in
--   20261111_secure_rls_remediation.sql.
--
-- Tables created (10):
--   suppliers, purchase_orders, purchase_order_items,
--   goods_received_notes, grn_items, purchase_invoices,
--   purchase_payments, purchase_returns, purchase_return_items,
--   stock_movements
--
-- Safety
--   * Purely additive — does NOT alter, drop, or modify any existing table,
--     policy, trigger, index, or function.
--   * Reuses the existing private.is_store_owner, private.is_store_member,
--     and private.has_store_role helper functions for RLS evaluation.
--   * Safe to run repeatedly: CREATE TABLE IF NOT EXISTS, CREATE INDEX IF
--     NOT EXISTS, DROP POLICY IF EXISTS before CREATE POLICY.
--   * Child tables (purchase_order_items, grn_items, purchase_return_items)
--     carry a denormalized store_id so RLS policies remain simple and
--     performant — no cross-table joins in policy expressions.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. TABLES
-- ============================================================================

-- 1.1 suppliers
-- Replaces the hardcoded DISTRIBUTORS array in src/lib/sample-data.ts with
-- a multi-tenant, database-backed supplier registry.
CREATE TABLE IF NOT EXISTS public.suppliers (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id        UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    contact_person  TEXT,
    phone           TEXT,
    email           TEXT,
    address         TEXT,
    gst_number      TEXT,
    categories      TEXT[] NOT NULL DEFAULT '{}',
    payment_terms   TEXT,
    notes           TEXT,
    is_active       BOOLEAN NOT NULL DEFAULT true,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 1.2 purchase_orders
CREATE TABLE IF NOT EXISTS public.purchase_orders (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id                UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    supplier_id             UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
    po_number               TEXT NOT NULL,
    status                  TEXT NOT NULL DEFAULT 'draft'
                                CHECK (status IN ('draft', 'submitted', 'partially_received', 'completed', 'cancelled')),
    subtotal                NUMERIC(12, 2) NOT NULL DEFAULT 0,
    tax_amount              NUMERIC(12, 2) NOT NULL DEFAULT 0,
    discount_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0,
    total_amount            NUMERIC(12, 2) NOT NULL DEFAULT 0,
    delivery_notes          TEXT,
    expected_delivery_date  DATE,
    created_by              UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    submitted_at            TIMESTAMPTZ,
    completed_at            TIMESTAMPTZ,
    UNIQUE(store_id, po_number)
);

-- 1.3 purchase_order_items
-- store_id is denormalized from purchase_orders for RLS simplicity.
CREATE TABLE IF NOT EXISTS public.purchase_order_items (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id            UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    po_id               UUID NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
    inventory_item_id   UUID REFERENCES public.inventory_items(id) ON DELETE SET NULL,
    product_name        TEXT NOT NULL,
    sku                 TEXT,
    quantity            NUMERIC(10, 2) NOT NULL,
    unit                TEXT NOT NULL DEFAULT 'pcs',
    unit_price          NUMERIC(10, 2) NOT NULL,
    discount            NUMERIC(10, 2) NOT NULL DEFAULT 0,
    total               NUMERIC(12, 2) NOT NULL,
    received_qty        NUMERIC(10, 2) NOT NULL DEFAULT 0
);

-- 1.4 goods_received_notes
CREATE TABLE IF NOT EXISTS public.goods_received_notes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id        UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    po_id           UUID NOT NULL REFERENCES public.purchase_orders(id) ON DELETE RESTRICT,
    grn_number      TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'completed'
                        CHECK (status IN ('completed', 'partial')),
    received_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    received_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    notes           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    UNIQUE(store_id, grn_number)
);

-- 1.5 grn_items
-- store_id denormalized from goods_received_notes for RLS.
CREATE TABLE IF NOT EXISTS public.grn_items (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id            UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    grn_id              UUID NOT NULL REFERENCES public.goods_received_notes(id) ON DELETE CASCADE,
    po_item_id          UUID NOT NULL REFERENCES public.purchase_order_items(id) ON DELETE RESTRICT,
    inventory_item_id   UUID REFERENCES public.inventory_items(id) ON DELETE SET NULL,
    received_qty        NUMERIC(10, 2) NOT NULL,
    damaged_qty         NUMERIC(10, 2) NOT NULL DEFAULT 0,
    notes               TEXT
);

-- 1.6 purchase_invoices
CREATE TABLE IF NOT EXISTS public.purchase_invoices (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id        UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    supplier_id     UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
    po_id           UUID REFERENCES public.purchase_orders(id) ON DELETE SET NULL,
    invoice_number  TEXT NOT NULL,
    invoice_date    DATE NOT NULL,
    due_date        DATE,
    subtotal        NUMERIC(12, 2) NOT NULL DEFAULT 0,
    tax_amount      NUMERIC(12, 2) NOT NULL DEFAULT 0,
    total_amount    NUMERIC(12, 2) NOT NULL,
    status          TEXT NOT NULL DEFAULT 'unpaid'
                        CHECK (status IN ('unpaid', 'partially_paid', 'paid')),
    amount_paid     NUMERIC(12, 2) NOT NULL DEFAULT 0,
    notes           TEXT,
    created_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    UNIQUE(store_id, supplier_id, invoice_number)
);

-- 1.7 purchase_payments
CREATE TABLE IF NOT EXISTS public.purchase_payments (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id        UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    invoice_id      UUID NOT NULL REFERENCES public.purchase_invoices(id) ON DELETE RESTRICT,
    amount          NUMERIC(12, 2) NOT NULL,
    payment_method  TEXT NOT NULL
                        CHECK (payment_method IN ('cash', 'upi', 'bank_transfer', 'cheque')),
    payment_date    DATE NOT NULL,
    reference       TEXT,
    notes           TEXT,
    created_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 1.8 purchase_returns
CREATE TABLE IF NOT EXISTS public.purchase_returns (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id        UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    supplier_id     UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
    po_id           UUID REFERENCES public.purchase_orders(id) ON DELETE SET NULL,
    return_number   TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'completed', 'credited')),
    total_amount    NUMERIC(12, 2) NOT NULL DEFAULT 0,
    notes           TEXT,
    created_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    UNIQUE(store_id, return_number)
);

-- 1.9 purchase_return_items
-- store_id denormalized from purchase_returns for RLS.
CREATE TABLE IF NOT EXISTS public.purchase_return_items (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id            UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    return_id           UUID NOT NULL REFERENCES public.purchase_returns(id) ON DELETE CASCADE,
    inventory_item_id   UUID REFERENCES public.inventory_items(id) ON DELETE SET NULL,
    product_name        TEXT NOT NULL,
    quantity            NUMERIC(10, 2) NOT NULL,
    unit_price          NUMERIC(10, 2) NOT NULL,
    reason              TEXT
                            CHECK (reason IS NULL OR reason IN (
                                'damaged', 'expired', 'wrong_item', 'quality', 'other'
                            ))
);

-- 1.10 stock_movements
-- Immutable audit log of every stock change. No UPDATE or DELETE policies.
CREATE TABLE IF NOT EXISTS public.stock_movements (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id            UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    inventory_item_id   UUID NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
    movement_type       TEXT NOT NULL
                            CHECK (movement_type IN (
                                'purchase_received', 'purchase_return', 'sale', 'adjustment', 'damage'
                            )),
    quantity            NUMERIC(10, 2) NOT NULL,   -- positive = stock in, negative = stock out
    reference_type      TEXT
                            CHECK (reference_type IS NULL OR reference_type IN (
                                'grn', 'return', 'sale', 'manual'
                            )),
    reference_id        UUID,                       -- FK to the source record (untyped for flexibility)
    notes               TEXT,
    created_by          UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);


-- ============================================================================
-- 2. INDEXES
-- ============================================================================

-- suppliers
CREATE INDEX IF NOT EXISTS idx_suppliers_store_id
    ON public.suppliers(store_id);
CREATE INDEX IF NOT EXISTS idx_suppliers_store_active
    ON public.suppliers(store_id, is_active);

-- purchase_orders
CREATE INDEX IF NOT EXISTS idx_purchase_orders_store_id
    ON public.purchase_orders(store_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier_id
    ON public.purchase_orders(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_store_status
    ON public.purchase_orders(store_id, status);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_store_created
    ON public.purchase_orders(store_id, created_at DESC);

-- purchase_order_items
CREATE INDEX IF NOT EXISTS idx_po_items_store_id
    ON public.purchase_order_items(store_id);
CREATE INDEX IF NOT EXISTS idx_po_items_po_id
    ON public.purchase_order_items(po_id);
CREATE INDEX IF NOT EXISTS idx_po_items_inventory_item
    ON public.purchase_order_items(inventory_item_id);

-- goods_received_notes
CREATE INDEX IF NOT EXISTS idx_grn_store_id
    ON public.goods_received_notes(store_id);
CREATE INDEX IF NOT EXISTS idx_grn_po_id
    ON public.goods_received_notes(po_id);

-- grn_items
CREATE INDEX IF NOT EXISTS idx_grn_items_store_id
    ON public.grn_items(store_id);
CREATE INDEX IF NOT EXISTS idx_grn_items_grn_id
    ON public.grn_items(grn_id);

-- purchase_invoices
CREATE INDEX IF NOT EXISTS idx_purchase_invoices_store_id
    ON public.purchase_invoices(store_id);
CREATE INDEX IF NOT EXISTS idx_purchase_invoices_supplier_id
    ON public.purchase_invoices(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchase_invoices_store_status
    ON public.purchase_invoices(store_id, status);
CREATE INDEX IF NOT EXISTS idx_purchase_invoices_store_date
    ON public.purchase_invoices(store_id, invoice_date DESC);

-- purchase_payments
CREATE INDEX IF NOT EXISTS idx_purchase_payments_store_id
    ON public.purchase_payments(store_id);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_invoice_id
    ON public.purchase_payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_store_date
    ON public.purchase_payments(store_id, payment_date DESC);

-- purchase_returns
CREATE INDEX IF NOT EXISTS idx_purchase_returns_store_id
    ON public.purchase_returns(store_id);
CREATE INDEX IF NOT EXISTS idx_purchase_returns_supplier_id
    ON public.purchase_returns(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchase_returns_store_status
    ON public.purchase_returns(store_id, status);

-- purchase_return_items
CREATE INDEX IF NOT EXISTS idx_purchase_return_items_store_id
    ON public.purchase_return_items(store_id);
CREATE INDEX IF NOT EXISTS idx_purchase_return_items_return_id
    ON public.purchase_return_items(return_id);

-- stock_movements
CREATE INDEX IF NOT EXISTS idx_stock_movements_store_id
    ON public.stock_movements(store_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_item
    ON public.stock_movements(inventory_item_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_store_type
    ON public.stock_movements(store_id, movement_type);
CREATE INDEX IF NOT EXISTS idx_stock_movements_store_created
    ON public.stock_movements(store_id, created_at DESC);


-- ============================================================================
-- 3. ENABLE ROW LEVEL SECURITY
--
--    FORCE RLS is deliberately NOT used, consistent with existing tables:
--    the SECURITY DEFINER helpers run as the table owner and must read
--    membership tables without RLS.
-- ============================================================================

ALTER TABLE public.suppliers              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_orders        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goods_received_notes   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grn_items              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_invoices      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_payments      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_returns       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_return_items  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements        ENABLE ROW LEVEL SECURITY;


-- ============================================================================
-- 4. DROP EXISTING POLICIES (idempotent re-run safety)
--
--    Same catalog-sweep pattern as the existing RLS remediation migration.
-- ============================================================================
DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT schemaname, tablename, policyname
        FROM pg_catalog.pg_policies
        WHERE schemaname = 'public'
          AND tablename IN (
              'suppliers', 'purchase_orders', 'purchase_order_items',
              'goods_received_notes', 'grn_items', 'purchase_invoices',
              'purchase_payments', 'purchase_returns', 'purchase_return_items',
              'stock_movements'
          )
    LOOP
        EXECUTE format(
            'DROP POLICY IF EXISTS %I ON %I.%I',
            pol.policyname,
            pol.schemaname,
            pol.tablename
        );
    END LOOP;
END
$$;


-- ============================================================================
-- 5. RLS POLICIES
--
--    Permission matrix (from approved audit):
--
--    suppliers:          SELECT=all | INSERT/UPDATE=owner,manager | DELETE=owner
--    purchase_orders:    SELECT=all | INSERT/UPDATE=owner,manager | DELETE=owner
--    purchase_order_items: same as purchase_orders
--    goods_received_notes: SELECT=all | INSERT=owner,manager,cashier | UPDATE=owner,manager | DELETE=owner
--    grn_items:          same as goods_received_notes
--    purchase_invoices:  SELECT=owner,manager,cashier | INSERT/UPDATE=owner,manager | DELETE=owner
--    purchase_payments:  same as purchase_invoices
--    purchase_returns:   same as purchase_invoices
--    purchase_return_items: same as purchase_returns
--    stock_movements:    SELECT=all | INSERT=owner,manager,cashier | NO UPDATE/DELETE (immutable)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 5.1 suppliers
-- ---------------------------------------------------------------------------
CREATE POLICY "suppliers_select_policy" ON public.suppliers
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

CREATE POLICY "suppliers_insert_policy" ON public.suppliers
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "suppliers_update_policy" ON public.suppliers
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    )
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "suppliers_delete_policy" ON public.suppliers
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- ---------------------------------------------------------------------------
-- 5.2 purchase_orders
-- ---------------------------------------------------------------------------
CREATE POLICY "purchase_orders_select_policy" ON public.purchase_orders
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

CREATE POLICY "purchase_orders_insert_policy" ON public.purchase_orders
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "purchase_orders_update_policy" ON public.purchase_orders
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    )
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "purchase_orders_delete_policy" ON public.purchase_orders
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- ---------------------------------------------------------------------------
-- 5.3 purchase_order_items
-- ---------------------------------------------------------------------------
CREATE POLICY "po_items_select_policy" ON public.purchase_order_items
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

CREATE POLICY "po_items_insert_policy" ON public.purchase_order_items
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "po_items_update_policy" ON public.purchase_order_items
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    )
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "po_items_delete_policy" ON public.purchase_order_items
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

-- ---------------------------------------------------------------------------
-- 5.4 goods_received_notes
--     Cashiers can INSERT (record received goods at the counter).
-- ---------------------------------------------------------------------------
CREATE POLICY "grn_select_policy" ON public.goods_received_notes
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

CREATE POLICY "grn_insert_policy" ON public.goods_received_notes
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
    );

CREATE POLICY "grn_update_policy" ON public.goods_received_notes
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    )
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "grn_delete_policy" ON public.goods_received_notes
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- ---------------------------------------------------------------------------
-- 5.5 grn_items
--     Same permissions as goods_received_notes.
-- ---------------------------------------------------------------------------
CREATE POLICY "grn_items_select_policy" ON public.grn_items
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

CREATE POLICY "grn_items_insert_policy" ON public.grn_items
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
    );

CREATE POLICY "grn_items_update_policy" ON public.grn_items
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    )
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "grn_items_delete_policy" ON public.grn_items
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- ---------------------------------------------------------------------------
-- 5.6 purchase_invoices
--     Staff cannot view financial records. SELECT restricted to
--     owner, manager, cashier.
-- ---------------------------------------------------------------------------
CREATE POLICY "purchase_invoices_select_policy" ON public.purchase_invoices
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
    );

CREATE POLICY "purchase_invoices_insert_policy" ON public.purchase_invoices
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "purchase_invoices_update_policy" ON public.purchase_invoices
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    )
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "purchase_invoices_delete_policy" ON public.purchase_invoices
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- ---------------------------------------------------------------------------
-- 5.7 purchase_payments
--     Same visibility as invoices (owner, manager, cashier).
-- ---------------------------------------------------------------------------
CREATE POLICY "purchase_payments_select_policy" ON public.purchase_payments
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
    );

CREATE POLICY "purchase_payments_insert_policy" ON public.purchase_payments
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "purchase_payments_update_policy" ON public.purchase_payments
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    )
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "purchase_payments_delete_policy" ON public.purchase_payments
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- ---------------------------------------------------------------------------
-- 5.8 purchase_returns
--     Same visibility as invoices (owner, manager, cashier).
-- ---------------------------------------------------------------------------
CREATE POLICY "purchase_returns_select_policy" ON public.purchase_returns
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
    );

CREATE POLICY "purchase_returns_insert_policy" ON public.purchase_returns
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "purchase_returns_update_policy" ON public.purchase_returns
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    )
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "purchase_returns_delete_policy" ON public.purchase_returns
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- ---------------------------------------------------------------------------
-- 5.9 purchase_return_items
--     Same visibility as purchase_returns.
-- ---------------------------------------------------------------------------
CREATE POLICY "purchase_return_items_select_policy" ON public.purchase_return_items
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
    );

CREATE POLICY "purchase_return_items_insert_policy" ON public.purchase_return_items
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "purchase_return_items_update_policy" ON public.purchase_return_items
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    )
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

CREATE POLICY "purchase_return_items_delete_policy" ON public.purchase_return_items
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- ---------------------------------------------------------------------------
-- 5.10 stock_movements (immutable audit log)
--      SELECT: all members | INSERT: owner, manager, cashier
--      No UPDATE or DELETE policies — movements are append-only.
-- ---------------------------------------------------------------------------
CREATE POLICY "stock_movements_select_policy" ON public.stock_movements
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

CREATE POLICY "stock_movements_insert_policy" ON public.stock_movements
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
    );

-- No UPDATE or DELETE policies: stock_movements is an immutable audit log.


-- ============================================================================
-- 6. TENANT-REASSIGNMENT GUARDS (store_id immutability)
--
--    Generic trigger function applied to every purchases table that has
--    store_id. Prevents cross-tenant reassignment via UPDATE.
--    Matches the pattern of prevent_inventory_store_id_change() but as a
--    reusable function with TG_TABLE_NAME for clear error messages.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.prevent_purchases_store_id_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF NEW.store_id IS DISTINCT FROM OLD.store_id THEN
        RAISE EXCEPTION
            'Security Violation: Cannot reassign % record from store_id % to %',
            TG_TABLE_NAME, OLD.store_id, NEW.store_id
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

-- Apply to every purchases table that has store_id and supports UPDATE.
-- stock_movements has no UPDATE policy, but the trigger is defence-in-depth.

DROP TRIGGER IF EXISTS trg_prevent_suppliers_store_id_change
    ON public.suppliers;
CREATE TRIGGER trg_prevent_suppliers_store_id_change
    BEFORE UPDATE ON public.suppliers
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_purchases_store_id_change();

DROP TRIGGER IF EXISTS trg_prevent_po_store_id_change
    ON public.purchase_orders;
CREATE TRIGGER trg_prevent_po_store_id_change
    BEFORE UPDATE ON public.purchase_orders
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_purchases_store_id_change();

DROP TRIGGER IF EXISTS trg_prevent_po_items_store_id_change
    ON public.purchase_order_items;
CREATE TRIGGER trg_prevent_po_items_store_id_change
    BEFORE UPDATE ON public.purchase_order_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_purchases_store_id_change();

DROP TRIGGER IF EXISTS trg_prevent_grn_store_id_change
    ON public.goods_received_notes;
CREATE TRIGGER trg_prevent_grn_store_id_change
    BEFORE UPDATE ON public.goods_received_notes
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_purchases_store_id_change();

DROP TRIGGER IF EXISTS trg_prevent_grn_items_store_id_change
    ON public.grn_items;
CREATE TRIGGER trg_prevent_grn_items_store_id_change
    BEFORE UPDATE ON public.grn_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_purchases_store_id_change();

DROP TRIGGER IF EXISTS trg_prevent_purchase_invoices_store_id_change
    ON public.purchase_invoices;
CREATE TRIGGER trg_prevent_purchase_invoices_store_id_change
    BEFORE UPDATE ON public.purchase_invoices
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_purchases_store_id_change();

DROP TRIGGER IF EXISTS trg_prevent_purchase_payments_store_id_change
    ON public.purchase_payments;
CREATE TRIGGER trg_prevent_purchase_payments_store_id_change
    BEFORE UPDATE ON public.purchase_payments
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_purchases_store_id_change();

DROP TRIGGER IF EXISTS trg_prevent_purchase_returns_store_id_change
    ON public.purchase_returns;
CREATE TRIGGER trg_prevent_purchase_returns_store_id_change
    BEFORE UPDATE ON public.purchase_returns
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_purchases_store_id_change();

DROP TRIGGER IF EXISTS trg_prevent_purchase_return_items_store_id_change
    ON public.purchase_return_items;
CREATE TRIGGER trg_prevent_purchase_return_items_store_id_change
    BEFORE UPDATE ON public.purchase_return_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_purchases_store_id_change();

DROP TRIGGER IF EXISTS trg_prevent_stock_movements_store_id_change
    ON public.stock_movements;
CREATE TRIGGER trg_prevent_stock_movements_store_id_change
    BEFORE UPDATE ON public.stock_movements
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_purchases_store_id_change();


-- ============================================================================
-- 7. TABLE PRIVILEGES
--
--    Matches existing pattern: REVOKE ALL from PUBLIC/anon/authenticated,
--    GRANT only DML to authenticated, GRANT ALL to service_role.
--    RLS does not protect TRUNCATE, so we never grant it to authenticated.
-- ============================================================================

REVOKE ALL ON TABLE
    public.suppliers,
    public.purchase_orders,
    public.purchase_order_items,
    public.goods_received_notes,
    public.grn_items,
    public.purchase_invoices,
    public.purchase_payments,
    public.purchase_returns,
    public.purchase_return_items,
    public.stock_movements
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.suppliers,
    public.purchase_orders,
    public.purchase_order_items,
    public.goods_received_notes,
    public.grn_items,
    public.purchase_invoices,
    public.purchase_payments,
    public.purchase_returns,
    public.purchase_return_items,
    public.stock_movements
TO authenticated;

GRANT ALL ON TABLE
    public.suppliers,
    public.purchase_orders,
    public.purchase_order_items,
    public.goods_received_notes,
    public.grn_items,
    public.purchase_invoices,
    public.purchase_payments,
    public.purchase_returns,
    public.purchase_return_items,
    public.stock_movements
TO service_role;


COMMIT;
