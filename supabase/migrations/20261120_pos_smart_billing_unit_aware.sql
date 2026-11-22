-- ============================================================================
-- 20261120_pos_smart_billing_unit_aware.sql
--
-- Phase 3 of Unit-Aware Inventory & Smart Billing:
-- POS & Smart Billing Unit-Aware Dispensation Flow.
--
-- Features:
--   1. Sales header and items tables (sales, sale_items) with RLS
--   2. Atomic sale posting procedure (post_sale_atomic)
--   3. Server-side idempotency protection against duplicate/replayed submissions
--   4. Optimistic concurrency control using quantity_version
--   5. Full transaction snapshots on sale items and stock movements
--   6. Strict tenant isolation (enforces parent store_id consistency)
--   7. Negative stock prevention at the database level
--   8. Snapshot immutability triggers on completed sales
--
-- Safety:
--   * Purely additive: creates tables, indexes, procedures, and RLS policies.
--   * Does not modify historical stock balances.
--   * Do NOT apply to hosted Supabase without explicit approval.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. SALES TABLES & INDEXES
-- ============================================================================

-- 1.1 Sales Header Table
CREATE TABLE IF NOT EXISTS public.sales (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id        UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    sale_number     TEXT NOT NULL,
    total_amount    NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    payment_method  TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi')),
    idempotency_key UUID UNIQUE,
    created_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    UNIQUE(store_id, sale_number)
);

-- 1.2 Sale Items Line Table
CREATE TABLE IF NOT EXISTS public.sale_items (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id            UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    sale_id             UUID NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
    inventory_item_id   UUID REFERENCES public.inventory_items(id) ON DELETE SET NULL,
    product_name        TEXT NOT NULL,
    quantity            NUMERIC(18, 3) NOT NULL CHECK (quantity > 0),
    unit_price          NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
    discount            NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
    total               NUMERIC(12, 2) NOT NULL CHECK (total >= 0),
    -- Transaction conversion snapshots
    unit                TEXT NOT NULL,
    unit_factor         NUMERIC(18, 6) NOT NULL DEFAULT 1 CHECK (unit_factor > 0),
    base_unit           TEXT NOT NULL CHECK (base_unit IN ('g', 'ml', 'pcs')),
    quantity_base       NUMERIC(18, 3) NOT NULL CHECK (quantity_base > 0),
    stock_unit          TEXT NOT NULL,
    stock_unit_factor   NUMERIC(18, 6) NOT NULL DEFAULT 1 CHECK (stock_unit_factor > 0),
    sale_unit           TEXT,
    sale_unit_factor    NUMERIC(18, 6) DEFAULT 1
);

-- Indexes for fast tenant queries and joins
CREATE INDEX IF NOT EXISTS idx_sales_store_id
    ON public.sales(store_id);
CREATE INDEX IF NOT EXISTS idx_sales_store_created
    ON public.sales(store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_idempotency_key
    ON public.sales(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sale_items_store_id
    ON public.sale_items(store_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale_id
    ON public.sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_inventory_item
    ON public.sale_items(inventory_item_id);

-- ============================================================================
-- 2. PARENT STORE CONSISTENCY & SNAPSHOT IMMUTABILITY TRIGGERS
-- ============================================================================

-- 2.1 Enforce parent-child store_id match on sale_items
CREATE OR REPLACE FUNCTION public.check_sale_item_store_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    parent_store_id UUID;
BEGIN
    SELECT store_id INTO parent_store_id
    FROM public.sales
    WHERE id = NEW.sale_id;

    IF parent_store_id IS NULL THEN
        RAISE EXCEPTION 'Parent sale % does not exist', NEW.sale_id USING ERRCODE = '02000';
    END IF;

    IF NEW.store_id IS DISTINCT FROM parent_store_id THEN
        RAISE EXCEPTION 'Security Violation: sale_items.store_id (%) does not match sales.store_id (%)',
            NEW.store_id, parent_store_id USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sale_items_store_consistency ON public.sale_items;
CREATE TRIGGER trg_sale_items_store_consistency
    BEFORE INSERT OR UPDATE ON public.sale_items
    FOR EACH ROW
    EXECUTE FUNCTION public.check_sale_item_store_consistency();

-- 2.2 Protect historical sale line snapshots from modification
CREATE OR REPLACE FUNCTION public.prevent_sale_snapshot_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF (OLD.unit IS DISTINCT FROM NEW.unit) OR
       (OLD.unit_factor IS DISTINCT FROM NEW.unit_factor) OR
       (OLD.base_unit IS DISTINCT FROM NEW.base_unit) OR
       (OLD.quantity_base IS DISTINCT FROM NEW.quantity_base) OR
       (OLD.stock_unit IS DISTINCT FROM NEW.stock_unit) OR
       (OLD.stock_unit_factor IS DISTINCT FROM NEW.stock_unit_factor) OR
       (OLD.quantity IS DISTINCT FROM NEW.quantity) OR
       (OLD.total IS DISTINCT FROM NEW.total) THEN
        RAISE EXCEPTION
            'Historical sale snapshots are immutable and cannot be updated once recorded (item %)',
            OLD.id
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sale_items_immutable_snapshot ON public.sale_items;
CREATE TRIGGER trg_sale_items_immutable_snapshot
    BEFORE UPDATE ON public.sale_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_sale_snapshot_modification();

-- ============================================================================
-- 3. ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================

ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;

-- 3.1 public.sales policies
DROP POLICY IF EXISTS "sales_select_policy" ON public.sales;
CREATE POLICY "sales_select_policy" ON public.sales
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

DROP POLICY IF EXISTS "sales_insert_policy" ON public.sales;
CREATE POLICY "sales_insert_policy" ON public.sales
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
    );

DROP POLICY IF EXISTS "sales_delete_policy" ON public.sales;
CREATE POLICY "sales_delete_policy" ON public.sales
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- 3.2 public.sale_items policies
DROP POLICY IF EXISTS "sale_items_select_policy" ON public.sale_items;
CREATE POLICY "sale_items_select_policy" ON public.sale_items
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

DROP POLICY IF EXISTS "sale_items_insert_policy" ON public.sale_items;
CREATE POLICY "sale_items_insert_policy" ON public.sale_items
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
    );

DROP POLICY IF EXISTS "sale_items_delete_policy" ON public.sale_items;
CREATE POLICY "sale_items_delete_policy" ON public.sale_items
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- ============================================================================
-- 4. ATOMIC POS SALE POSTING PROCEDURE
-- ============================================================================

CREATE OR REPLACE FUNCTION public.post_sale_atomic(
    p_store_id UUID,
    p_sale_id UUID,
    p_sale_number TEXT,
    p_payment_method TEXT,
    p_items JSONB,
    p_idempotency_key UUID DEFAULT NULL,
    p_created_by UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    store_row RECORD;
    item_elem JSONB;
    v_item_id UUID;
    v_inv_item_id UUID;
    v_product_name TEXT;
    v_quantity NUMERIC(18, 3);
    v_unit_price NUMERIC(10, 2);
    v_discount NUMERIC(10, 2);
    v_total NUMERIC(12, 2);
    v_unit TEXT;
    v_unit_factor NUMERIC(18, 6);
    v_base_unit TEXT;
    v_quantity_base NUMERIC(18, 3);
    v_stock_unit TEXT;
    v_stock_unit_factor NUMERIC(18, 6);
    v_stock_delta NUMERIC(18, 3);
    v_sale_unit TEXT;
    v_sale_unit_factor NUMERIC(18, 6);
    v_expected_ver INTEGER;
    inv_row RECORD;
    v_new_stock_base NUMERIC(18, 3);
    v_total_amount NUMERIC(12, 2) := 0;
    v_existing_id UUID;
    v_existing_number TEXT;
    v_existing_amount NUMERIC(12, 2);
BEGIN
    -- 1. Idempotency Check: if this sale_id or idempotency_key was already processed, return idempotent success
    IF EXISTS (
        SELECT 1 FROM public.sales
        WHERE id = p_sale_id
           OR (p_idempotency_key IS NOT NULL AND idempotency_key = p_idempotency_key)
    ) THEN
        SELECT id, sale_number, total_amount
        INTO v_existing_id, v_existing_number, v_existing_amount
        FROM public.sales
        WHERE id = p_sale_id
           OR (p_idempotency_key IS NOT NULL AND idempotency_key = p_idempotency_key)
        LIMIT 1;

        RETURN jsonb_build_object(
            'status', 'already_processed',
            'sale_id', v_existing_id,
            'sale_number', v_existing_number,
            'total_amount', v_existing_amount,
            'message', 'Sale has already been recorded'
        );
    END IF;

    -- 2. Verify Store Existence
    SELECT * INTO store_row
    FROM public.stores
    WHERE id = p_store_id;

    IF store_row IS NULL THEN
        RAISE EXCEPTION 'Store % not found', p_store_id USING ERRCODE = '02000';
    END IF;

    -- 3. Validate Payment Method
    IF p_payment_method NOT IN ('cash', 'upi') THEN
        RAISE EXCEPTION 'Invalid payment method: %. Expected cash or upi', p_payment_method
            USING ERRCODE = '23514';
    END IF;

    -- 4. Validate Items Array
    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Sale must contain at least one line item' USING ERRCODE = '23514';
    END IF;

    -- Calculate total amount from items
    FOR item_elem IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_total := COALESCE((item_elem->>'total')::numeric, 0);
        v_total_amount := v_total_amount + v_total;
    END LOOP;

    -- 5. Insert Sale Header
    INSERT INTO public.sales (
        id,
        store_id,
        sale_number,
        total_amount,
        payment_method,
        idempotency_key,
        created_by,
        created_at
    ) VALUES (
        p_sale_id,
        p_store_id,
        p_sale_number,
        v_total_amount,
        p_payment_method,
        p_idempotency_key,
        p_created_by,
        timezone('utc'::text, now())
    );

    -- 6. Process Each Line Item
    FOR item_elem IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_item_id := COALESCE((item_elem->>'id')::uuid, gen_random_uuid());
        v_inv_item_id := NULLIF(item_elem->>'inventory_item_id', '')::uuid;
        v_product_name := COALESCE(item_elem->>'product_name', 'Sale Item');
        v_quantity := (item_elem->>'quantity')::numeric;
        v_unit_price := COALESCE((item_elem->>'unit_price')::numeric, 0);
        v_discount := COALESCE((item_elem->>'discount')::numeric, 0);
        v_total := COALESCE((item_elem->>'total')::numeric, 0);
        v_unit := item_elem->>'unit';
        v_unit_factor := COALESCE((item_elem->>'unit_factor')::numeric, 1);
        v_base_unit := item_elem->>'base_unit';
        v_stock_unit := item_elem->>'stock_unit';
        v_stock_unit_factor := COALESCE((item_elem->>'stock_unit_factor')::numeric, 1);
        v_sale_unit := item_elem->>'sale_unit';
        v_sale_unit_factor := COALESCE((item_elem->>'sale_unit_factor')::numeric, 1);
        v_expected_ver := (item_elem->>'expected_version')::integer;

        -- Validations
        IF v_quantity IS NULL OR v_quantity <= 0 THEN
            RAISE EXCEPTION 'Sale quantity must be positive' USING ERRCODE = '23514';
        END IF;

        IF v_unit_price < 0 OR v_discount < 0 OR v_total < 0 THEN
            RAISE EXCEPTION 'Price, discount and total must be non-negative' USING ERRCODE = '23514';
        END IF;

        IF v_base_unit NOT IN ('g', 'ml', 'pcs') THEN
            RAISE EXCEPTION 'Invalid base unit: %', v_base_unit USING ERRCODE = '23514';
        END IF;

        IF v_unit_factor <= 0 OR v_stock_unit_factor <= 0 THEN
            RAISE EXCEPTION 'Conversion factors must be positive' USING ERRCODE = '23514';
        END IF;

        -- Canonical base quantity calculation
        v_quantity_base := ROUND((v_quantity * v_unit_factor)::numeric, 3);
        v_stock_delta := ROUND((v_quantity_base / NULLIF(v_stock_unit_factor, 0))::numeric, 3);

        -- If linked to inventory item, check stock, decrement, and record movement
        IF v_inv_item_id IS NOT NULL THEN
            SELECT * INTO inv_row
            FROM public.inventory_items
            WHERE id = v_inv_item_id
            FOR UPDATE;

            IF inv_row IS NULL THEN
                RAISE EXCEPTION 'Inventory item % not found', v_inv_item_id USING ERRCODE = '02000';
            END IF;

            IF inv_row.store_id IS DISTINCT FROM p_store_id THEN
                RAISE EXCEPTION 'Security Violation: inventory item belongs to another store'
                    USING ERRCODE = '42501';
            END IF;

            -- Optimistic Concurrency check
            IF v_expected_ver IS NOT NULL AND inv_row.quantity_version <> v_expected_ver THEN
                RAISE EXCEPTION 'Concurrency conflict: expected version %, found % for item %',
                    v_expected_ver, inv_row.quantity_version, v_inv_item_id USING ERRCODE = '40001';
            END IF;

            -- Prevent negative inventory
            IF inv_row.current_stock_base < v_quantity_base THEN
                RAISE EXCEPTION 'Insufficient stock for item %: available % base units, requested %',
                    inv_row.name, inv_row.current_stock_base, v_quantity_base USING ERRCODE = '23514';
            END IF;

            -- Deduct stock
            UPDATE public.inventory_items
            SET current_stock_base = current_stock_base - v_quantity_base,
                quantity_version = quantity_version + 1,
                updated_at = timezone('utc'::text, now())
            WHERE id = v_inv_item_id
            RETURNING current_stock_base INTO v_new_stock_base;

            -- Record stock movement
            INSERT INTO public.stock_movements (
                id,
                store_id,
                inventory_item_id,
                movement_type,
                quantity,
                quantity_base,
                unit,
                unit_factor,
                base_unit,
                stock_unit,
                stock_unit_factor,
                balance_after,
                reference_type,
                reference_id,
                notes,
                created_by,
                created_at
            ) VALUES (
                gen_random_uuid(),
                p_store_id,
                v_inv_item_id,
                'sale',
                -v_stock_delta,
                -v_quantity_base,
                v_unit,
                v_unit_factor,
                v_base_unit,
                v_stock_unit,
                v_stock_unit_factor,
                v_new_stock_base,
                'sale',
                p_sale_id,
                'POS Sale ' || p_sale_number,
                p_created_by,
                timezone('utc'::text, now())
            );
        END IF;

        -- Insert sale line item with immutable snapshot
        INSERT INTO public.sale_items (
            id,
            store_id,
            sale_id,
            inventory_item_id,
            product_name,
            quantity,
            unit_price,
            discount,
            total,
            unit,
            unit_factor,
            base_unit,
            quantity_base,
            stock_unit,
            stock_unit_factor,
            sale_unit,
            sale_unit_factor
        ) VALUES (
            v_item_id,
            p_store_id,
            p_sale_id,
            v_inv_item_id,
            v_product_name,
            v_quantity,
            v_unit_price,
            v_discount,
            v_total,
            v_unit,
            v_unit_factor,
            v_base_unit,
            v_quantity_base,
            v_stock_unit,
            v_stock_unit_factor,
            v_sale_unit,
            v_sale_unit_factor
        );
    END LOOP;

    RETURN jsonb_build_object(
        'status', 'success',
        'sale_id', p_sale_id,
        'sale_number', p_sale_number,
        'total_amount', v_total_amount
    );
END;
$$;

-- Grant execution to authenticated users if the role exists
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        GRANT EXECUTE ON FUNCTION public.post_sale_atomic TO authenticated;
    END IF;
END $$;

COMMIT;
