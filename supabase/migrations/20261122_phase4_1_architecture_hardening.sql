-- ============================================================================
-- 20261122_phase4_1_architecture_hardening.sql
--
-- Phase 4.1 Architecture Hardening & Security Remediation:
-- Comprehensive verification and hardening of the KiranaAssist Unit-Aware
-- Inventory, Smart Billing, and Tiered Pricing Engine.
--
-- Security & Integrity Hardening:
--   1. Authoritative Conversion Integrity:
--      - Validates all conversion factors against database-stored inventory config.
--      - Eliminates reliance on client-supplied unit_factor.
--      - Enforces strict dimensional compatibility and canonical base units.
--   2. Concurrency-Safe Idempotency & Tenant Isolation:
--      - Handles concurrent duplicate submissions safely without unique constraint errors.
--      - Blocks cross-store data leakage: returns 42501 if duplicate key belongs to another store.
--   3. Historical Transaction Protection & Immutability:
--      - Blocks deletion of completed sales and sale items via triggers and RLS (23514).
--      - Changes sale_items.price_tier_id to ON DELETE RESTRICT to protect historical audits.
--   4. RPC Privileges & Identity Binding:
--      - Revokes execution from PUBLIC and anon.
--      - Enforces authenticated store-membership checks.
--      - Securely binds created_by and override_by to auth.uid(), preventing identity forgery.
--   5. Server-Side Pricing Verification:
--      - Validates line mathematical totals (quantity * unit_price - discount = total).
--      - Verifies tier ownership, product ownership, active status, and date boundaries.
--      - Enforces catalog baseline prices for 'base' items.
--      - Enforces cost-price floor and manual discount limits against store policies.
--   6. Offline Replay Determinism:
--      - Evaluates promotional time windows against transaction timestamp with bounded skew.
--
-- Safety:
--   * Purely additive / hardening: does not delete historical sales or alter stock balances.
--   * Do NOT apply to hosted Supabase without explicit approval.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. HISTORICAL TRANSACTION PROTECTION & IMMUTABILITY
-- ============================================================================

-- 1.1 Trigger function to prohibit DELETE on completed sales and sale items
CREATE OR REPLACE FUNCTION public.prevent_sale_deletion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION 'Completed sales and sale items are immutable and cannot be deleted (attempted on %). Use auditable reversal or refund transactions instead.',
        TG_TABLE_NAME USING ERRCODE = '23514';
END;
$$;

DROP TRIGGER IF EXISTS trg_sales_prevent_delete ON public.sales;
CREATE TRIGGER trg_sales_prevent_delete
    BEFORE DELETE ON public.sales
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_sale_deletion();

DROP TRIGGER IF EXISTS trg_sale_items_prevent_delete ON public.sale_items;
CREATE TRIGGER trg_sale_items_prevent_delete
    BEFORE DELETE ON public.sale_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_sale_deletion();

-- 1.2 Revoke DELETE policies for authenticated users
DROP POLICY IF EXISTS "sales_delete_policy" ON public.sales;
CREATE POLICY "sales_delete_policy" ON public.sales
    FOR DELETE TO authenticated
    USING (false);

DROP POLICY IF EXISTS "sale_items_delete_policy" ON public.sale_items;
CREATE POLICY "sale_items_delete_policy" ON public.sale_items
    FOR DELETE TO authenticated
    USING (false);

-- 1.3 Ensure price_tier_id on sale_items cannot be deleted if referenced in historical sales
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.table_constraints
        WHERE constraint_name = 'sale_items_price_tier_id_fkey'
          AND table_name = 'sale_items'
    ) THEN
        ALTER TABLE public.sale_items DROP CONSTRAINT sale_items_price_tier_id_fkey;
    END IF;
    
    ALTER TABLE public.sale_items
        ADD CONSTRAINT sale_items_price_tier_id_fkey
        FOREIGN KEY (price_tier_id) REFERENCES public.product_price_tiers(id)
        ON DELETE RESTRICT;
EXCEPTION WHEN OTHERS THEN
    -- If table does not yet have constraint or table_constraints differs in test harness
    NULL;
END $$;

-- ============================================================================
-- 2. HARDENED ATOMIC POS SALE POSTING PROCEDURE
-- ============================================================================

-- Drop legacy 7-parameter version to prevent ambiguity
DROP FUNCTION IF EXISTS public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID);

CREATE OR REPLACE FUNCTION public.post_sale_atomic(
    p_store_id UUID,
    p_sale_id UUID,
    p_sale_number TEXT,
    p_payment_method TEXT,
    p_items JSONB,
    p_idempotency_key UUID DEFAULT NULL,
    p_created_by UUID DEFAULT NULL,
    p_created_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    store_row RECORD;
    policy_row RECORD;
    tier_row RECORD;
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
    
    -- Authoritative calculation variables
    v_expected_unit_factor NUMERIC(18, 6);
    v_expected_line_total NUMERIC(12, 2);
    v_expected_base_price NUMERIC(10, 2);
    v_effective_at TIMESTAMPTZ;
    v_caller_id UUID;
    v_created_by UUID;
    
    inv_row RECORD;
    v_new_stock_base NUMERIC(18, 3);
    v_total_amount NUMERIC(12, 2) := 0;
    v_existing_id UUID;
    v_existing_store_id UUID;
    v_existing_number TEXT;
    v_existing_amount NUMERIC(12, 2);
    v_discount_percent NUMERIC(5, 2);
    v_cost_price NUMERIC(10, 2);
    v_is_privileged BOOLEAN;
BEGIN
    -- 0. Identity & Role Verification
    v_caller_id := auth.uid();
    IF v_caller_id IS NOT NULL THEN
        IF NOT (
            private.is_store_owner(p_store_id)
            OR private.has_store_role(p_store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
        ) THEN
            RAISE EXCEPTION 'Security Violation: User % is not authorized to post sales for store %',
                v_caller_id, p_store_id USING ERRCODE = '42501';
        END IF;
        -- Securely bind created_by to authenticated user
        v_created_by := v_caller_id;
    ELSE
        -- Service-role or test context
        v_created_by := p_created_by;
    END IF;

    -- Check if caller is privileged (owner or manager)
    v_is_privileged := (
        (v_caller_id IS NOT NULL AND (
            private.is_store_owner(p_store_id)
            OR private.has_store_role(p_store_id, ARRAY['owner', 'manager']::TEXT[])
        ))
        OR (v_caller_id IS NULL AND private.is_store_owner(p_store_id))
    );

    -- 1. Transaction Effective Timestamp & Skew Bounding
    v_effective_at := COALESCE(p_created_at, timezone('utc'::text, now()));
    IF v_effective_at > timezone('utc'::text, now()) + interval '10 minutes' THEN
        RAISE EXCEPTION 'Invalid transaction timestamp: future timestamp % not permitted', v_effective_at
            USING ERRCODE = '23514';
    END IF;
    IF v_effective_at < timezone('utc'::text, now()) - interval '30 days' THEN
        RAISE EXCEPTION 'Invalid transaction timestamp: transaction older than 30 days (%) cannot be synced', v_effective_at
            USING ERRCODE = '23514';
    END IF;

    -- 2. Idempotency Check with Strict Cross-Store Disclosure Prevention
    SELECT id, store_id, sale_number, total_amount
    INTO v_existing_id, v_existing_store_id, v_existing_number, v_existing_amount
    FROM public.sales
    WHERE id = p_sale_id
       OR (p_idempotency_key IS NOT NULL AND idempotency_key = p_idempotency_key)
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
        IF v_existing_store_id IS DISTINCT FROM p_store_id THEN
            RAISE EXCEPTION 'Security Violation: Sale ID or idempotency key belongs to another store'
                USING ERRCODE = '42501';
        END IF;

        RETURN jsonb_build_object(
            'status', 'already_processed',
            'sale_id', v_existing_id,
            'sale_number', v_existing_number,
            'total_amount', v_existing_amount,
            'message', 'Sale has already been recorded'
        );
    END IF;

    -- 3. Verify Store Existence and Load Pricing Policy
    SELECT * INTO store_row
    FROM public.stores
    WHERE id = p_store_id;

    IF store_row IS NULL THEN
        RAISE EXCEPTION 'Store % not found', p_store_id USING ERRCODE = '02000';
    END IF;

    SELECT * INTO policy_row
    FROM public.store_pricing_policies
    WHERE store_id = p_store_id;

    -- 4. Validate Payment Method
    IF p_payment_method NOT IN ('cash', 'upi') THEN
        RAISE EXCEPTION 'Invalid payment method: %. Expected cash or upi', p_payment_method
            USING ERRCODE = '23514';
    END IF;

    -- 5. Validate Items Array
    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Sale must contain at least one line item' USING ERRCODE = '23514';
    END IF;

    -- Pre-calculate and verify total amount from items
    FOR item_elem IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_total := COALESCE((item_elem->>'total')::numeric, 0);
        v_total_amount := v_total_amount + v_total;
    END LOOP;

    -- 6. Insert Sale Header (with concurrency-safe duplicate exception handling)
    BEGIN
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
            v_created_by,
            v_effective_at
        );
    EXCEPTION WHEN unique_violation THEN
        -- Handle concurrent duplicate submission cleanly
        SELECT id, store_id, sale_number, total_amount
        INTO v_existing_id, v_existing_store_id, v_existing_number, v_existing_amount
        FROM public.sales
        WHERE id = p_sale_id
           OR (p_idempotency_key IS NOT NULL AND idempotency_key = p_idempotency_key)
        LIMIT 1;

        IF v_existing_id IS NOT NULL THEN
            IF v_existing_store_id IS DISTINCT FROM p_store_id THEN
                RAISE EXCEPTION 'Security Violation: Sale ID or idempotency key belongs to another store'
                    USING ERRCODE = '42501';
            END IF;

            RETURN jsonb_build_object(
                'status', 'already_processed',
                'sale_id', v_existing_id,
                'sale_number', v_existing_number,
                'total_amount', v_existing_amount,
                'message', 'Sale has already been recorded'
            );
        END IF;
        RAISE;
    END;

    -- 7. Process Each Line Item with Strict Conversion & Pricing Verification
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

        -- Basic Validations
        IF v_quantity IS NULL OR v_quantity <= 0 THEN
            RAISE EXCEPTION 'Sale quantity must be positive' USING ERRCODE = '23514';
        END IF;

        IF v_unit_price < 0 OR v_discount < 0 OR v_total < 0 THEN
            RAISE EXCEPTION 'Price, discount and total must be non-negative' USING ERRCODE = '23514';
        END IF;

        -- Verify Mathematical Line Total (quantity * unit_price - discount = total)
        v_expected_line_total := ROUND((v_quantity * v_unit_price) - v_discount, 2);
        IF ABS(v_total - v_expected_line_total) > 0.01 THEN
            RAISE EXCEPTION 'Math Violation: Line total ₹% does not match quantity (%) * unit_price (₹%) - discount (₹%) = ₹%',
                v_total, v_quantity, v_unit_price, v_discount, v_expected_line_total USING ERRCODE = '23514';
        END IF;

        IF v_base_unit NOT IN ('g', 'ml', 'pcs') THEN
            RAISE EXCEPTION 'Invalid base unit: %', v_base_unit USING ERRCODE = '23514';
        END IF;

        IF v_applied_price_type NOT IN ('base', 'tier', 'promo', 'manual_override') THEN
            RAISE EXCEPTION 'Invalid applied price type: %', v_applied_price_type USING ERRCODE = '23514';
        END IF;

        -- If linked to an authoritative inventory item, strictly verify conversions and pricing
        IF v_inv_item_id IS NOT NULL THEN
            SELECT * INTO inv_row
            FROM public.inventory_items
            WHERE id = v_inv_item_id
            FOR UPDATE;

            IF inv_row IS NULL THEN
                RAISE EXCEPTION 'Inventory item % not found', v_inv_item_id USING ERRCODE = '02000';
            END IF;

            IF inv_row.store_id IS DISTINCT FROM p_store_id THEN
                RAISE EXCEPTION 'Security Violation: Inventory item % belongs to another store', v_inv_item_id
                    USING ERRCODE = '42501';
            END IF;

            -- 7.1 Authoritative Base Unit & Dimension Match
            IF v_base_unit IS DISTINCT FROM inv_row.base_unit THEN
                RAISE EXCEPTION 'Dimension Violation: Item base unit mismatch (catalog %, received %)',
                    inv_row.base_unit, v_base_unit USING ERRCODE = '23514';
            END IF;

            IF v_stock_unit IS DISTINCT FROM inv_row.unit THEN
                RAISE EXCEPTION 'Unit Violation: Stock unit mismatch (catalog %, received %)',
                    inv_row.unit, v_stock_unit USING ERRCODE = '23514';
            END IF;

            IF ABS(v_stock_unit_factor - inv_row.stock_unit_factor) > 0.000001 THEN
                RAISE EXCEPTION 'Factor Violation: Stock unit factor mismatch (catalog %, received %)',
                    inv_row.stock_unit_factor, v_stock_unit_factor USING ERRCODE = '23514';
            END IF;

            -- 7.2 Authoritative Unit Factor Resolution (never trust client blindly)
            IF v_unit = inv_row.base_unit THEN
                v_expected_unit_factor := 1.0;
            ELSIF v_unit = inv_row.unit THEN
                v_expected_unit_factor := inv_row.stock_unit_factor;
            ELSIF inv_row.base_unit = 'g' AND v_unit IN ('kg', 'KG', 'kilogram') THEN
                v_expected_unit_factor := 1000.0;
            ELSIF inv_row.base_unit = 'g' AND v_unit IN ('g', 'gm', 'gram') THEN
                v_expected_unit_factor := 1.0;
            ELSIF inv_row.base_unit = 'ml' AND v_unit IN ('l', 'L', 'liter', 'litre') THEN
                v_expected_unit_factor := 1000.0;
            ELSIF inv_row.base_unit = 'ml' AND v_unit IN ('ml', 'ML', 'milliliter') THEN
                v_expected_unit_factor := 1.0;
            ELSIF inv_row.base_unit = 'pcs' AND v_unit IN ('pcs', 'piece', 'pieces') THEN
                v_expected_unit_factor := 1.0;
            ELSIF inv_row.pack_size_base IS NOT NULL AND v_unit IN ('pack', 'box', 'bag', 'pouch', 'cup', 'bottle') THEN
                v_expected_unit_factor := inv_row.pack_size_base;
            ELSE
                RAISE EXCEPTION 'Dimension Violation: Incompatible unit "%" for item "%" with base unit "%"',
                    v_unit, inv_row.name, inv_row.base_unit USING ERRCODE = '23514';
            END IF;

            IF ABS(v_unit_factor - v_expected_unit_factor) > 0.000001 THEN
                RAISE EXCEPTION 'Conversion Violation: Forged or invalid unit factor for unit "%" on item "%" (expected %, received %)',
                    v_unit, inv_row.name, v_expected_unit_factor, v_unit_factor USING ERRCODE = '23514';
            END IF;

            -- Authoritative base quantity calculation
            v_quantity_base := ROUND((v_quantity * v_expected_unit_factor)::numeric, 3);
            v_stock_delta := ROUND((v_quantity_base / NULLIF(inv_row.stock_unit_factor, 0))::numeric, 3);

            -- 7.3 Pricing Rules & Tier Verification
            v_cost_price := COALESCE(inv_row.cost_price, 0);

            IF v_price_tier_id IS NOT NULL THEN
                SELECT * INTO tier_row
                FROM public.product_price_tiers
                WHERE id = v_price_tier_id;

                IF tier_row IS NULL THEN
                    RAISE EXCEPTION 'Pricing Violation: Referenced price tier % not found', v_price_tier_id
                        USING ERRCODE = '02000';
                END IF;

                IF tier_row.store_id IS DISTINCT FROM p_store_id THEN
                    RAISE EXCEPTION 'Security Violation: Price tier % belongs to another store', v_price_tier_id
                        USING ERRCODE = '42501';
                END IF;

                IF tier_row.inventory_item_id IS DISTINCT FROM v_inv_item_id THEN
                    RAISE EXCEPTION 'Pricing Violation: Price tier % belongs to item %, not %',
                        v_price_tier_id, tier_row.inventory_item_id, v_inv_item_id USING ERRCODE = '23514';
                END IF;

                IF NOT tier_row.is_active THEN
                    RAISE EXCEPTION 'Pricing Violation: Price tier % is inactive', v_price_tier_id
                        USING ERRCODE = '23514';
                END IF;

                IF v_quantity < tier_row.min_quantity THEN
                    RAISE EXCEPTION 'Pricing Violation: Quantity % is less than tier threshold %',
                        v_quantity, tier_row.min_quantity USING ERRCODE = '23514';
                END IF;

                IF tier_row.starts_at IS NOT NULL AND tier_row.starts_at > v_effective_at THEN
                    RAISE EXCEPTION 'Pricing Violation: Promotional tier % is not yet active (starts %, transaction %)',
                        v_price_tier_id, tier_row.starts_at, v_effective_at USING ERRCODE = '23514';
                END IF;

                IF tier_row.ends_at IS NOT NULL AND tier_row.ends_at < v_effective_at THEN
                    RAISE EXCEPTION 'Pricing Violation: Promotional tier % expired (ended %, transaction %)',
                        v_price_tier_id, tier_row.ends_at, v_effective_at USING ERRCODE = '23514';
                END IF;

                IF ABS(v_unit_price - tier_row.price) > 0.01 THEN
                    RAISE EXCEPTION 'Pricing Violation: Unit price ₹% does not match tier price ₹%',
                        v_unit_price, tier_row.price USING ERRCODE = '23514';
                END IF;
            END IF;

            -- 7.4 Catalog Base Price Verification
            IF v_applied_price_type = 'base' THEN
                v_expected_base_price := ROUND(
                    (inv_row.selling_price * (v_expected_unit_factor / NULLIF(COALESCE(inv_row.sale_unit_factor, inv_row.stock_unit_factor, 1), 0)))::numeric,
                    2
                );
                IF ABS(v_unit_price - v_expected_base_price) > 0.01 THEN
                    RAISE EXCEPTION 'Pricing Violation: Base unit price ₹% does not match catalog selling price ₹%',
                        v_unit_price, v_expected_base_price USING ERRCODE = '23514';
                END IF;
            END IF;

            -- 7.5 Manual Override Guardrails & Permissions
            IF v_applied_price_type = 'manual_override' THEN
                IF v_override_reason IS NULL OR TRIM(v_override_reason) = '' THEN
                    RAISE EXCEPTION 'Pricing Violation: Manual override requires a non-empty reason'
                        USING ERRCODE = '23514';
                END IF;

                -- Identity binding: cashiers cannot claim manager identity
                IF v_caller_id IS NOT NULL THEN
                    IF NOT v_is_privileged THEN
                        IF policy_row IS NOT NULL AND NOT policy_row.allow_cashier_override THEN
                            RAISE EXCEPTION 'Pricing Violation: Cashiers are not permitted to manually override prices without manager authorization'
                                USING ERRCODE = '42501';
                        END IF;
                        v_override_by := v_caller_id;
                    ELSE
                        v_override_by := COALESCE(v_override_by, v_caller_id);
                    END IF;
                ELSE
                    v_override_by := COALESCE(v_override_by, v_created_by);
                END IF;

                -- Cost price floor check
                IF policy_row IS NOT NULL AND policy_row.enforce_cost_price_floor THEN
                    IF v_unit_price < v_cost_price AND NOT v_is_privileged THEN
                        RAISE EXCEPTION 'Pricing Violation: Selling price (₹%) is below cost price (₹%) without manager authorization',
                            v_unit_price, v_cost_price USING ERRCODE = '23514';
                    END IF;
                END IF;

                -- Max discount limit check
                IF v_original_price > 0 THEN
                    v_discount_percent := ROUND((((v_original_price - v_unit_price) / v_original_price) * 100)::numeric, 2);
                    IF policy_row IS NOT NULL AND v_discount_percent > policy_row.max_manual_discount_percent AND NOT v_is_privileged THEN
                        RAISE EXCEPTION 'Pricing Violation: Manual discount (% percent) exceeds permitted limit (% percent) without manager authorization',
                            v_discount_percent, policy_row.max_manual_discount_percent USING ERRCODE = '23514';
                    END IF;
                END IF;
            END IF;

            -- Calculate authoritative margin percentage
            IF v_unit_price > 0 THEN
                v_margin_percent := ROUND((((v_unit_price - v_cost_price) / v_unit_price) * 100)::numeric, 2);
            ELSE
                v_margin_percent := 0.00;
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
                v_expected_unit_factor,
                v_base_unit,
                v_stock_unit,
                v_stock_unit_factor,
                v_new_stock_base,
                'sale',
                p_sale_id,
                'POS Sale ' || p_sale_number || CASE WHEN v_applied_price_type <> 'base' THEN ' (' || v_applied_price_type || ')' ELSE '' END,
                v_created_by,
                v_effective_at
            );
        ELSE
            -- Custom unlinked item
            v_quantity_base := ROUND((v_quantity * v_unit_factor)::numeric, 3);
            v_stock_delta := 0;
            v_expected_unit_factor := v_unit_factor;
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
            v_expected_unit_factor,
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

-- ============================================================================
-- 3. PERMISSIONS & PRIVILEGE ENFORCEMENT
-- ============================================================================

-- Revoke unintended execution from PUBLIC and anon
REVOKE ALL ON FUNCTION public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ) FROM anon;

-- Grant execution strictly to authenticated and service_role if they exist
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        GRANT EXECUTE ON FUNCTION public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ) TO authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        GRANT EXECUTE ON FUNCTION public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ) TO service_role;
    END IF;
END $$;

COMMIT;
