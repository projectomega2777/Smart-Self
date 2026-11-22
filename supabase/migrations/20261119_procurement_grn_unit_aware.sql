-- ============================================================================
-- 20261119_procurement_grn_unit_aware.sql
--
-- Phase 2 of Unit-Aware Inventory & Smart Billing:
-- Procurement & GRN Unit-Aware Intake Flow.
--
-- Features:
--   1. Atomic GRN stock posting procedure (post_grn_receipt_atomic)
--   2. Atomic Purchase Return procedure (post_purchase_return_atomic)
--   3. Server-side idempotency protection against duplicate/replayed submissions
--   4. Optimistic concurrency control using quantity_version
--   5. Full transaction snapshots on GRN items, Return items, and Stock movements
--   6. Strict tenant isolation (enforces parent store_id consistency)
--   7. Negative stock prevention and damaged quantity isolation
--
-- Safety:
--   * Purely additive: creates procedures and grants execute permissions.
--   * Does not modify historical stock balances.
--   * Do NOT apply to hosted Supabase without explicit approval.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. ATOMIC GRN STOCK POSTING PROCEDURE
-- ============================================================================

CREATE OR REPLACE FUNCTION public.post_grn_receipt_atomic(
    p_store_id UUID,
    p_grn_id UUID,
    p_po_id UUID,
    p_grn_number TEXT,
    p_received_by UUID,
    p_notes TEXT,
    p_items JSONB,
    p_idempotency_key UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    po_row RECORD;
    item_elem JSONB;
    v_item_id UUID;
    v_po_item_id UUID;
    v_inv_item_id UUID;
    v_received_qty NUMERIC(18, 3);
    v_damaged_qty NUMERIC(18, 3);
    v_healthy_qty NUMERIC(18, 3);
    v_unit TEXT;
    v_unit_factor NUMERIC(18, 6);
    v_base_unit TEXT;
    v_healthy_base NUMERIC(18, 3);
    v_stock_unit TEXT;
    v_stock_unit_factor NUMERIC(18, 6);
    v_stock_delta NUMERIC(18, 3);
    v_expected_ver INTEGER;
    v_notes TEXT;
    inv_row RECORD;
    v_new_stock_base NUMERIC(18, 3);
    is_fully_received BOOLEAN;
    has_any_received BOOLEAN;
    v_po_status TEXT;
    v_grn_status TEXT;
BEGIN
    -- 1. Idempotency Check: if this GRN ID was already processed, return idempotent success
    IF EXISTS (SELECT 1 FROM public.goods_received_notes WHERE id = p_grn_id) THEN
        SELECT status INTO v_grn_status FROM public.goods_received_notes WHERE id = p_grn_id;
        RETURN jsonb_build_object(
            'status', 'already_processed',
            'grn_id', p_grn_id,
            'grn_status', v_grn_status,
            'message', 'GRN has already been recorded'
        );
    END IF;

    -- 2. Verify Purchase Order and Tenant Consistency
    SELECT * INTO po_row
    FROM public.purchase_orders
    WHERE id = p_po_id;

    IF po_row IS NULL THEN
        RAISE EXCEPTION 'Purchase order % not found', p_po_id USING ERRCODE = '02000';
    END IF;

    IF po_row.store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: store_id mismatch on purchase order' USING ERRCODE = '42501';
    END IF;

    IF po_row.status = 'cancelled' THEN
        RAISE EXCEPTION 'Cannot receive against a cancelled purchase order' USING ERRCODE = '23514';
    END IF;

    -- 3. Validate items array
    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'GRN must contain at least one line item' USING ERRCODE = '23514';
    END IF;

    -- 4. Insert GRN header with initial status 'partial'
    INSERT INTO public.goods_received_notes (
        id,
        store_id,
        po_id,
        grn_number,
        status,
        received_by,
        received_at,
        notes,
        created_at
    ) VALUES (
        p_grn_id,
        p_store_id,
        p_po_id,
        p_grn_number,
        'partial',
        p_received_by,
        timezone('utc'::text, now()),
        p_notes,
        timezone('utc'::text, now())
    );

    -- 5. Process each line item
    FOR item_elem IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_item_id := COALESCE((item_elem->>'id')::uuid, gen_random_uuid());
        v_po_item_id := (item_elem->>'po_item_id')::uuid;
        v_inv_item_id := NULLIF(item_elem->>'inventory_item_id', '')::uuid;
        v_received_qty := COALESCE((item_elem->>'received_qty')::numeric, 0);
        v_damaged_qty := COALESCE((item_elem->>'damaged_qty')::numeric, 0);
        v_unit := item_elem->>'unit';
        v_unit_factor := COALESCE((item_elem->>'unit_factor')::numeric, 1);
        v_base_unit := item_elem->>'base_unit';
        v_stock_unit := item_elem->>'stock_unit';
        v_stock_unit_factor := COALESCE((item_elem->>'stock_unit_factor')::numeric, 1);
        v_expected_ver := (item_elem->>'expected_version')::integer;
        v_notes := item_elem->>'notes';

        -- Validate quantities
        IF v_received_qty < 0 OR v_damaged_qty < 0 THEN
            RAISE EXCEPTION 'Received and damaged quantities must be non-negative' USING ERRCODE = '23514';
        END IF;

        IF v_damaged_qty > v_received_qty THEN
            RAISE EXCEPTION 'Damaged quantity (%) cannot exceed received quantity (%)',
                v_damaged_qty, v_received_qty USING ERRCODE = '23514';
        END IF;

        -- Verify PO line item belongs to this PO and store
        PERFORM 1 FROM public.purchase_order_items
        WHERE id = v_po_item_id AND po_id = p_po_id AND store_id = p_store_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Security Violation: PO item % does not belong to PO % or store %',
                v_po_item_id, p_po_id, p_store_id USING ERRCODE = '42501';
        END IF;

        -- Calculate healthy base quantity
        v_healthy_qty := v_received_qty - v_damaged_qty;
        v_healthy_base := ROUND((v_healthy_qty * v_unit_factor)::numeric, 3);
        v_stock_delta := ROUND((v_healthy_base / NULLIF(v_stock_unit_factor, 0))::numeric, 3);

        -- Insert GRN line item with immutable snapshot
        INSERT INTO public.grn_items (
            id,
            store_id,
            grn_id,
            po_item_id,
            inventory_item_id,
            received_qty,
            damaged_qty,
            notes,
            unit,
            unit_factor,
            base_unit,
            quantity_base,
            stock_unit,
            stock_unit_factor
        ) VALUES (
            v_item_id,
            p_store_id,
            p_grn_id,
            v_po_item_id,
            v_inv_item_id,
            v_received_qty,
            v_damaged_qty,
            v_notes,
            v_unit,
            v_unit_factor,
            v_base_unit,
            v_healthy_base,
            v_stock_unit,
            v_stock_unit_factor
        );

        -- Update PO item received quantity
        UPDATE public.purchase_order_items
        SET received_qty = received_qty + v_received_qty
        WHERE id = v_po_item_id;

        -- If linked to inventory item and healthy quantity > 0, update stock and log movement
        IF v_inv_item_id IS NOT NULL AND v_healthy_base > 0 THEN
            -- Lock row and verify store isolation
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

            -- Optimistic version check
            IF v_expected_ver IS NOT NULL AND inv_row.quantity_version <> v_expected_ver THEN
                RAISE EXCEPTION 'Concurrency conflict: expected version %, found % for item %',
                    v_expected_ver, inv_row.quantity_version, v_inv_item_id USING ERRCODE = '40001';
            END IF;

            -- Update authoritative base stock and increment version
            UPDATE public.inventory_items
            SET current_stock_base = current_stock_base + v_healthy_base,
                quantity_version = quantity_version + 1,
                updated_at = timezone('utc'::text, now())
            WHERE id = v_inv_item_id
            RETURNING current_stock_base INTO v_new_stock_base;

            -- Insert traceable stock movement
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
                'purchase_received',
                v_stock_delta,
                v_healthy_base,
                v_unit,
                v_unit_factor,
                v_base_unit,
                v_stock_unit,
                v_stock_unit_factor,
                v_new_stock_base,
                'grn',
                p_grn_id,
                'Received via ' || p_grn_number || ' (PO ' || po_row.po_number || ')',
                p_received_by,
                timezone('utc'::text, now())
            );
        END IF;
    END LOOP;

    -- 6. Evaluate PO completion status across all PO lines
    SELECT
        bool_and(received_qty >= quantity),
        bool_or(received_qty > 0)
    INTO is_fully_received, has_any_received
    FROM public.purchase_order_items
    WHERE po_id = p_po_id;

    v_po_status := CASE
        WHEN is_fully_received THEN 'completed'
        WHEN has_any_received THEN 'partially_received'
        ELSE po_row.status
    END;

    v_grn_status := CASE
        WHEN is_fully_received THEN 'completed'
        ELSE 'partial'
    END;

    UPDATE public.purchase_orders
    SET status = v_po_status,
        completed_at = CASE WHEN is_fully_received THEN timezone('utc'::text, now()) ELSE completed_at END,
        updated_at = timezone('utc'::text, now())
    WHERE id = p_po_id;

    UPDATE public.goods_received_notes
    SET status = v_grn_status
    WHERE id = p_grn_id;

    RETURN jsonb_build_object(
        'status', 'success',
        'grn_id', p_grn_id,
        'grn_number', p_grn_number,
        'grn_status', v_grn_status,
        'po_status', v_po_status
    );
END;
$$;

-- ============================================================================
-- 2. ATOMIC PURCHASE RETURN PROCEDURE
-- ============================================================================

CREATE OR REPLACE FUNCTION public.post_purchase_return_atomic(
    p_store_id UUID,
    p_return_id UUID,
    p_supplier_id UUID,
    p_po_id UUID,
    p_return_number TEXT,
    p_created_by UUID,
    p_notes TEXT,
    p_items JSONB,
    p_idempotency_key UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    supp_row RECORD;
    item_elem JSONB;
    v_item_id UUID;
    v_inv_item_id UUID;
    v_product_name TEXT;
    v_quantity NUMERIC(18, 3);
    v_unit_price NUMERIC(10, 2);
    v_reason TEXT;
    v_unit TEXT;
    v_unit_factor NUMERIC(18, 6);
    v_base_unit TEXT;
    v_quantity_base NUMERIC(18, 3);
    v_stock_unit TEXT;
    v_stock_unit_factor NUMERIC(18, 6);
    v_stock_delta NUMERIC(18, 3);
    v_expected_ver INTEGER;
    inv_row RECORD;
    v_new_stock_base NUMERIC(18, 3);
    v_total_amount NUMERIC(12, 2) := 0;
BEGIN
    -- 1. Idempotency Check
    IF EXISTS (SELECT 1 FROM public.purchase_returns WHERE id = p_return_id) THEN
        RETURN jsonb_build_object(
            'status', 'already_processed',
            'return_id', p_return_id,
            'message', 'Purchase return has already been recorded'
        );
    END IF;

    -- 2. Verify Supplier and Store
    SELECT * INTO supp_row
    FROM public.suppliers
    WHERE id = p_supplier_id;

    IF supp_row IS NULL THEN
        RAISE EXCEPTION 'Supplier % not found', p_supplier_id USING ERRCODE = '02000';
    END IF;

    IF supp_row.store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: supplier belongs to another store' USING ERRCODE = '42501';
    END IF;

    -- 3. Validate items
    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Return must contain at least one line item' USING ERRCODE = '23514';
    END IF;

    -- Calculate total amount
    FOR item_elem IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_quantity := COALESCE((item_elem->>'quantity')::numeric, 0);
        v_unit_price := COALESCE((item_elem->>'unit_price')::numeric, 0);
        v_total_amount := v_total_amount + (v_quantity * v_unit_price);
    END LOOP;

    -- 4. Insert Return Header
    INSERT INTO public.purchase_returns (
        id,
        store_id,
        supplier_id,
        po_id,
        return_number,
        status,
        total_amount,
        notes,
        created_by,
        created_at,
        updated_at
    ) VALUES (
        p_return_id,
        p_store_id,
        p_supplier_id,
        p_po_id,
        p_return_number,
        'completed',
        v_total_amount,
        p_notes,
        p_created_by,
        timezone('utc'::text, now()),
        timezone('utc'::text, now())
    );

    -- 5. Process Return Line Items
    FOR item_elem IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_item_id := COALESCE((item_elem->>'id')::uuid, gen_random_uuid());
        v_inv_item_id := NULLIF(item_elem->>'inventory_item_id', '')::uuid;
        v_product_name := COALESCE(item_elem->>'product_name', 'Returned Item');
        v_quantity := COALESCE((item_elem->>'quantity')::numeric, 0);
        v_unit_price := COALESCE((item_elem->>'unit_price')::numeric, 0);
        v_reason := item_elem->>'reason';
        v_unit := item_elem->>'unit';
        v_unit_factor := COALESCE((item_elem->>'unit_factor')::numeric, 1);
        v_base_unit := item_elem->>'base_unit';
        v_stock_unit := item_elem->>'stock_unit';
        v_stock_unit_factor := COALESCE((item_elem->>'stock_unit_factor')::numeric, 1);
        v_expected_ver := (item_elem->>'expected_version')::integer;

        IF v_quantity <= 0 THEN
            RAISE EXCEPTION 'Return quantity must be positive' USING ERRCODE = '23514';
        END IF;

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

            IF v_expected_ver IS NOT NULL AND inv_row.quantity_version <> v_expected_ver THEN
                RAISE EXCEPTION 'Concurrency conflict: expected version %, found % for item %',
                    v_expected_ver, inv_row.quantity_version, v_inv_item_id USING ERRCODE = '40001';
            END IF;

            -- Prevent negative stock
            IF inv_row.current_stock_base < v_quantity_base THEN
                RAISE EXCEPTION 'Insufficient stock for return of item %: available % base units, requested %',
                    inv_row.name, inv_row.current_stock_base, v_quantity_base USING ERRCODE = '23514';
            END IF;

            -- Decrement stock
            UPDATE public.inventory_items
            SET current_stock_base = current_stock_base - v_quantity_base,
                quantity_version = quantity_version + 1,
                updated_at = timezone('utc'::text, now())
            WHERE id = v_inv_item_id
            RETURNING current_stock_base INTO v_new_stock_base;

            -- Log movement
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
                'purchase_return',
                -v_stock_delta,
                -v_quantity_base,
                v_unit,
                v_unit_factor,
                v_base_unit,
                v_stock_unit,
                v_stock_unit_factor,
                v_new_stock_base,
                'return',
                p_return_id,
                'Purchase Return ' || p_return_number || ': ' || COALESCE(v_reason, 'returned to supplier'),
                p_created_by,
                timezone('utc'::text, now())
            );
        END IF;

        -- Insert return item with snapshot
        INSERT INTO public.purchase_return_items (
            id,
            store_id,
            return_id,
            inventory_item_id,
            product_name,
            quantity,
            unit_price,
            reason,
            unit,
            unit_factor,
            base_unit,
            quantity_base,
            stock_unit,
            stock_unit_factor
        ) VALUES (
            v_item_id,
            p_store_id,
            p_return_id,
            v_inv_item_id,
            v_product_name,
            v_quantity,
            v_unit_price,
            v_reason,
            v_unit,
            v_unit_factor,
            v_base_unit,
            v_quantity_base,
            v_stock_unit,
            v_stock_unit_factor
        );
    END LOOP;

    RETURN jsonb_build_object(
        'status', 'success',
        'return_id', p_return_id,
        'return_number', p_return_number,
        'total_amount', v_total_amount
    );
END;
$$;

-- Grant execution to authenticated users if the role exists
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        GRANT EXECUTE ON FUNCTION public.post_grn_receipt_atomic TO authenticated;
        GRANT EXECUTE ON FUNCTION public.post_purchase_return_atomic TO authenticated;
    END IF;
END $$;

COMMIT;
