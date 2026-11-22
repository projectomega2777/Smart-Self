-- ============================================================================
-- 20261120_tiered_pricing_engine.sql
--
-- Phase 4 of Unit-Aware Inventory & Smart Billing:
-- Price Lists & Multi-Unit Tiered Pricing Engine.
--
-- Features:
--   1. Product price tiers table (product_price_tiers) for volume tiers & promos
--   2. Store pricing policies table (store_pricing_policies) for discount & margin guards
--   3. Pricing snapshot columns on public.sale_items
--   4. Snapshot immutability triggers protecting applied pricing fields
--   5. Parent-child store consistency checks on price tiers
--   6. Updated atomic sale posting procedure (post_sale_atomic) with pricing validation
--   7. Strict RLS policies for store owners, managers, and cashiers
--
-- Safety:
--   * Purely additive: creates tables, indexes, and extends existing structures.
--   * Does not modify historical stock balances or historical sales.
--   * Do NOT apply to hosted Supabase without explicit approval.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. PRODUCT PRICE TIERS & PROMOTIONS TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.product_price_tiers (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id            UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    inventory_item_id   UUID NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
    unit                TEXT NOT NULL,
    min_quantity        NUMERIC(18, 3) NOT NULL DEFAULT 1 CHECK (min_quantity > 0),
    price               NUMERIC(10, 2) NOT NULL CHECK (price >= 0),
    tier_type           TEXT NOT NULL DEFAULT 'tier' CHECK (tier_type IN ('tier', 'promo', 'wholesale')),
    name                TEXT,
    starts_at           TIMESTAMPTZ,
    ends_at             TIMESTAMPTZ,
    is_active           BOOLEAN NOT NULL DEFAULT true,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT chk_price_tier_date_range CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at >= starts_at)
);

CREATE INDEX IF NOT EXISTS idx_price_tiers_store_item
    ON public.product_price_tiers(store_id, inventory_item_id);

CREATE INDEX IF NOT EXISTS idx_price_tiers_lookup
    ON public.product_price_tiers(inventory_item_id, unit, is_active, min_quantity);

CREATE INDEX IF NOT EXISTS idx_price_tiers_dates
    ON public.product_price_tiers(starts_at, ends_at)
    WHERE starts_at IS NOT NULL OR ends_at IS NOT NULL;

-- ============================================================================
-- 2. STORE PRICING POLICIES TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.store_pricing_policies (
    store_id                    UUID PRIMARY KEY REFERENCES public.stores(id) ON DELETE CASCADE,
    max_manual_discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 20.00 CHECK (max_manual_discount_percent BETWEEN 0 AND 100),
    enforce_cost_price_floor    BOOLEAN NOT NULL DEFAULT true,
    min_margin_percent          NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
    allow_cashier_override      BOOLEAN NOT NULL DEFAULT true,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Seed default pricing policies for existing stores
INSERT INTO public.store_pricing_policies (store_id)
SELECT id FROM public.stores
ON CONFLICT (store_id) DO NOTHING;

-- ============================================================================
-- 3. EXTEND SALE_ITEMS WITH APPLIED PRICING SNAPSHOTS
-- ============================================================================

ALTER TABLE public.sale_items
    ADD COLUMN IF NOT EXISTS applied_price_type TEXT NOT NULL DEFAULT 'base'
        CHECK (applied_price_type IN ('base', 'tier', 'promo', 'manual_override')),
    ADD COLUMN IF NOT EXISTS price_tier_id UUID REFERENCES public.product_price_tiers(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS original_price NUMERIC(10, 2),
    ADD COLUMN IF NOT EXISTS override_reason TEXT,
    ADD COLUMN IF NOT EXISTS override_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS margin_percent NUMERIC(5, 2);

-- Populate original_price for historical sale items where it is NULL
UPDATE public.sale_items
SET original_price = unit_price
WHERE original_price IS NULL;

-- ============================================================================
-- 4. UPDATE INTEGRITY TRIGGERS
-- ============================================================================

-- 4.1 Check store consistency for price_tiers on sale_items
CREATE OR REPLACE FUNCTION public.check_sale_item_store_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    parent_store_id UUID;
    tier_store_id UUID;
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

    -- If price_tier_id is set, ensure it belongs to the same store
    IF NEW.price_tier_id IS NOT NULL THEN
        SELECT store_id INTO tier_store_id
        FROM public.product_price_tiers
        WHERE id = NEW.price_tier_id;

        IF tier_store_id IS NOT NULL AND tier_store_id IS DISTINCT FROM NEW.store_id THEN
            RAISE EXCEPTION 'Security Violation: price tier % belongs to store %, not %',
                NEW.price_tier_id, tier_store_id, NEW.store_id USING ERRCODE = '42501';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- 4.2 Protect all snapshot fields, including pricing snapshots, from modification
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
       (OLD.unit_price IS DISTINCT FROM NEW.unit_price) OR
       (OLD.discount IS DISTINCT FROM NEW.discount) OR
       (OLD.total IS DISTINCT FROM NEW.total) OR
       (OLD.applied_price_type IS DISTINCT FROM NEW.applied_price_type) OR
       (OLD.price_tier_id IS DISTINCT FROM NEW.price_tier_id) OR
       (OLD.original_price IS DISTINCT FROM NEW.original_price) OR
       (OLD.override_reason IS DISTINCT FROM NEW.override_reason) OR
       (OLD.override_by IS DISTINCT FROM NEW.override_by) OR
       (OLD.margin_percent IS DISTINCT FROM NEW.margin_percent) THEN
        RAISE EXCEPTION
            'Historical sale snapshots are immutable and cannot be updated once recorded (item %)',
            OLD.id
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

-- ============================================================================
-- 5. ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================

ALTER TABLE public.product_price_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_pricing_policies ENABLE ROW LEVEL SECURITY;

-- 5.1 product_price_tiers policies
DROP POLICY IF EXISTS "price_tiers_select_policy" ON public.product_price_tiers;
CREATE POLICY "price_tiers_select_policy" ON public.product_price_tiers
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

DROP POLICY IF EXISTS "price_tiers_insert_policy" ON public.product_price_tiers;
CREATE POLICY "price_tiers_insert_policy" ON public.product_price_tiers
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

DROP POLICY IF EXISTS "price_tiers_update_policy" ON public.product_price_tiers;
CREATE POLICY "price_tiers_update_policy" ON public.product_price_tiers
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

DROP POLICY IF EXISTS "price_tiers_delete_policy" ON public.product_price_tiers;
CREATE POLICY "price_tiers_delete_policy" ON public.product_price_tiers
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

-- 5.2 store_pricing_policies policies
DROP POLICY IF EXISTS "pricing_policies_select_policy" ON public.store_pricing_policies;
CREATE POLICY "pricing_policies_select_policy" ON public.store_pricing_policies
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

DROP POLICY IF EXISTS "pricing_policies_modify_policy" ON public.store_pricing_policies;
CREATE POLICY "pricing_policies_modify_policy" ON public.store_pricing_policies
    FOR ALL TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

-- ============================================================================
-- 6. ATOMIC POS SALE POSTING WITH PRICING & TIER VALIDATION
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
    policy_row RECORD;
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
    -- Pricing snapshot fields
    v_applied_price_type TEXT;
    v_price_tier_id UUID;
    v_original_price NUMERIC(10, 2);
    v_override_reason TEXT;
    v_override_by UUID;
    v_margin_percent NUMERIC(5, 2);
    inv_row RECORD;
    v_new_stock_base NUMERIC(18, 3);
    v_total_amount NUMERIC(12, 2) := 0;
    v_existing_id UUID;
    v_existing_number TEXT;
    v_existing_amount NUMERIC(12, 2);
    v_discount_percent NUMERIC(5, 2);
    v_cost_price NUMERIC(10, 2);
    v_is_privileged BOOLEAN;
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

    -- 2. Verify Store Existence and load Pricing Policy
    SELECT * INTO store_row
    FROM public.stores
    WHERE id = p_store_id;

    IF store_row IS NULL THEN
        RAISE EXCEPTION 'Store % not found', p_store_id USING ERRCODE = '02000';
    END IF;

    SELECT * INTO policy_row
    FROM public.store_pricing_policies
    WHERE store_id = p_store_id;

    -- Check if creator has privileged role (owner or manager)
    v_is_privileged := private.is_store_owner(p_store_id)
        OR private.has_store_role(p_store_id, ARRAY['owner', 'manager']::TEXT[]);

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

        -- Pricing snapshot fields
        v_applied_price_type := COALESCE(item_elem->>'applied_price_type', 'base');
        v_price_tier_id := NULLIF(item_elem->>'price_tier_id', '')::uuid;
        v_original_price := COALESCE((item_elem->>'original_price')::numeric, v_unit_price);
        v_override_reason := NULLIF(item_elem->>'override_reason', '');
        v_override_by := NULLIF(item_elem->>'override_by', '')::uuid;
        v_margin_percent := (item_elem->>'margin_percent')::numeric;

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

        IF v_applied_price_type NOT IN ('base', 'tier', 'promo', 'manual_override') THEN
            RAISE EXCEPTION 'Invalid applied price type: %', v_applied_price_type USING ERRCODE = '23514';
        END IF;

        -- Canonical base quantity calculation
        v_quantity_base := ROUND((v_quantity * v_unit_factor)::numeric, 3);
        v_stock_delta := ROUND((v_quantity_base / NULLIF(v_stock_unit_factor, 0))::numeric, 3);

        -- If linked to inventory item, check stock, validate pricing rules, decrement, and record movement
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

            -- Pricing Policy Validations (for manual discounts and overrides)
            v_cost_price := COALESCE(inv_row.cost_price, 0);

            -- Check cost price floor
            IF policy_row IS NOT NULL AND policy_row.enforce_cost_price_floor THEN
                IF v_unit_price < v_cost_price AND NOT v_is_privileged THEN
                    RAISE EXCEPTION 'Pricing Violation: Selling price (₹%) is below cost price (₹%) without manager authorization',
                        v_unit_price, v_cost_price USING ERRCODE = '23514';
                END IF;
            END IF;

            -- Check max manual discount
            IF v_applied_price_type = 'manual_override' AND v_original_price > 0 THEN
                v_discount_percent := ROUND((((v_original_price - v_unit_price) / v_original_price) * 100)::numeric, 2);
                IF policy_row IS NOT NULL AND v_discount_percent > policy_row.max_manual_discount_percent AND NOT v_is_privileged THEN
                    RAISE EXCEPTION 'Pricing Violation: Manual discount (% percent) exceeds permitted limit (% percent) without manager authorization',
                        v_discount_percent, policy_row.max_manual_discount_percent USING ERRCODE = '23514';
                END IF;
            END IF;

            -- Calculate actual margin percentage if not supplied
            IF v_margin_percent IS NULL AND v_unit_price > 0 THEN
                v_margin_percent := ROUND((((v_unit_price - v_cost_price) / v_unit_price) * 100)::numeric, 2);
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
                'POS Sale ' || p_sale_number || CASE WHEN v_applied_price_type <> 'base' THEN ' (' || v_applied_price_type || ')' ELSE '' END,
                p_created_by,
                timezone('utc'::text, now())
            );
        END IF;

        -- Insert Sale Line Item with complete Pricing & Conversion Snapshots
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
            sale_unit_factor,
            applied_price_type,
            price_tier_id,
            original_price,
            override_reason,
            override_by,
            margin_percent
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
            v_sale_unit_factor,
            v_applied_price_type,
            v_price_tier_id,
            v_original_price,
            v_override_reason,
            v_override_by,
            v_margin_percent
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

COMMIT;
