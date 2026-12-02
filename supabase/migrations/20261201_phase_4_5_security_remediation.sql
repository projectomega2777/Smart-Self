-- ============================================================================
-- Migration: 20261201_phase_4_5_security_remediation.sql
--
-- Phase 4.5 Security Remediation:
--   1. SEC-01: Convert post_grn_receipt_atomic and post_purchase_return_atomic
--      to SECURITY DEFINER with strict identity + store-role authorization,
--      cross-store idempotency checks, and pre-lock store_id validation so
--      authenticated callers can safely write stock_movements atomically.
--   2. SEC-03: Enforce active membership (`status = 'active'`) in the
--      service_role branch of post_sale_atomic.
--   3. SEC-07: Pre-validate inventory_items existence and store_id ownership
--      before acquiring FOR UPDATE locks in post_sale_atomic.
--   4. SEC-09: Enforce p_scope allowlist in issue_offline_authorization_ticket;
--      add explicit WITH CHECK on price_tiers_update_policy and BEFORE UPDATE
--      store_id immutability triggers on product_price_tiers and
--      store_pricing_policies.
-- ============================================================================

BEGIN;

-- Defensive guard: ensure server-only stock_movements has no client DML policy or grants
DROP POLICY IF EXISTS "stock_movements_insert_policy" ON public.stock_movements;
REVOKE INSERT, UPDATE, DELETE ON public.stock_movements FROM authenticated;

-- ============================================================================
-- 1. PRICING TABLE RLS & STORE_ID IMMUTABILITY HARDENING (SEC-09)
-- ============================================================================

DROP POLICY IF EXISTS "price_tiers_update_policy" ON public.product_price_tiers;
CREATE POLICY "price_tiers_update_policy" ON public.product_price_tiers
    FOR UPDATE TO authenticated
    USING (private.is_store_member(store_id))
    WITH CHECK (private.is_store_member(store_id));

CREATE OR REPLACE FUNCTION public.guard_pricing_store_id_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.store_id IS DISTINCT FROM OLD.store_id THEN
        RAISE EXCEPTION 'Security Violation: store_id is immutable on %', TG_TABLE_NAME
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_pricing_store_id_immutable() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_price_tiers_store_id_immutable ON public.product_price_tiers;
CREATE TRIGGER trg_guard_price_tiers_store_id_immutable
    BEFORE UPDATE ON public.product_price_tiers
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_pricing_store_id_immutable();

DROP TRIGGER IF EXISTS trg_guard_store_pricing_policies_store_id_immutable ON public.store_pricing_policies;
CREATE TRIGGER trg_guard_store_pricing_policies_store_id_immutable
    BEFORE UPDATE ON public.store_pricing_policies
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_pricing_store_id_immutable();

-- ============================================================================
-- 2. OFFLINE TICKET ISSUANCE SCOPE ALLOWLIST (SEC-09)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.issue_offline_authorization_ticket(
    p_store_id UUID,
    p_device_id TEXT,
    p_validity_hours INTEGER DEFAULT 24,
    p_scope TEXT DEFAULT 'pos_offline_sale'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_jwt_role TEXT;
    v_ticket_id UUID;
    v_nonce TEXT;
    v_valid_from TIMESTAMPTZ;
    v_valid_until TIMESTAMPTZ;
    v_signature TEXT;
    v_scope TEXT;
BEGIN
    -- 1. Strict Authenticated Identity Verification
    BEGIN
        v_jwt_role := NULLIF(pg_catalog.btrim(COALESCE(auth.role(), '')), '');
    EXCEPTION WHEN undefined_function THEN
        BEGIN
            v_jwt_role := NULLIF(pg_catalog.btrim(COALESCE(current_setting('request.jwt.claim.role', true), '')), '');
        EXCEPTION WHEN OTHERS THEN
            v_jwt_role := NULL;
        END;
    END;

    v_caller_id := auth.uid();

    IF SESSION_USER = 'anon'
       OR v_jwt_role = 'anon'
       OR v_jwt_role = 'service_role'
       OR (v_jwt_role IS NOT NULL AND v_jwt_role <> 'authenticated')
       OR (SESSION_USER = 'authenticator' AND v_jwt_role IS DISTINCT FROM 'authenticated')
       OR v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Security Violation: Authenticated user identity required to issue offline tickets'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Derive privileged role strictly from database membership
    IF NOT (
        private.is_store_owner(p_store_id)
        OR private.has_store_role(p_store_id, ARRAY['owner', 'manager']::TEXT[])
    ) THEN
        RAISE EXCEPTION 'Security Violation: Only store owners and managers can issue offline authorization tickets'
            USING ERRCODE = '42501';
    END IF;

    -- 3. Validate device_id, validity_hours, and scope allowlist
    IF p_device_id IS NULL OR length(trim(p_device_id)) = 0 THEN
        RAISE EXCEPTION 'Ticket issuance failed: device_id is required' USING ERRCODE = '23514';
    END IF;

    IF length(trim(p_device_id)) > 255 THEN
        RAISE EXCEPTION 'Ticket issuance failed: device_id exceeds maximum length (255)' USING ERRCODE = '23514';
    END IF;

    IF p_validity_hours IS NULL OR p_validity_hours <= 0 OR p_validity_hours > 168 THEN
        RAISE EXCEPTION 'Ticket issuance failed: validity_hours must be between 1 and 168' USING ERRCODE = '23514';
    END IF;

    v_scope := COALESCE(NULLIF(trim(p_scope), ''), 'pos_offline_sale');
    IF v_scope NOT IN ('pos_offline_sale') THEN
        RAISE EXCEPTION 'Ticket issuance failed: unsupported scope %', v_scope USING ERRCODE = '23514';
    END IF;

    v_valid_from := now();
    v_valid_until := v_valid_from + (p_validity_hours || ' hours')::interval;

    -- 4. Generate cryptographically secure ticket nonce
    BEGIN
        v_nonce := 'tkt_' || encode(gen_random_bytes(16), 'hex');
    EXCEPTION WHEN undefined_function THEN
        v_nonce := 'tkt_' || encode(sha256(concat(
            p_store_id::text, ':',
            trim(p_device_id), ':',
            gen_random_uuid()::text, ':',
            clock_timestamp()::text
        )::bytea), 'hex');
    END;

    v_ticket_id := gen_random_uuid();

    -- 5. Compute authoritative HMAC-SHA256 signature
    v_signature := private.compute_ticket_signature(
        p_store_id,
        trim(p_device_id),
        v_nonce,
        v_valid_from,
        v_valid_until,
        v_scope
    );

    -- 6. Insert ticket record
    INSERT INTO public.offline_authorization_tickets (
        id,
        store_id,
        device_id,
        ticket_nonce,
        scope,
        valid_from,
        valid_until,
        signature,
        issued_by,
        created_at
    ) VALUES (
        v_ticket_id,
        p_store_id,
        trim(p_device_id),
        v_nonce,
        v_scope,
        v_valid_from,
        v_valid_until,
        v_signature,
        v_caller_id,
        v_valid_from
    );

    -- 7. Return ticket credentials ONLY through this authorized RPC
    RETURN jsonb_build_object(
        'ticket_id', v_ticket_id,
        'store_id', p_store_id,
        'device_id', trim(p_device_id),
        'ticket_nonce', v_nonce,
        'scope', v_scope,
        'valid_from', v_valid_from,
        'valid_until', v_valid_until,
        'signature', v_signature
    );
END;
$$;

REVOKE ALL ON FUNCTION public.issue_offline_authorization_ticket(UUID, TEXT, INTEGER, TEXT) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.issue_offline_authorization_ticket(UUID, TEXT, INTEGER, TEXT) TO authenticated;

-- ============================================================================
-- 3. ATOMIC GRN STOCK POSTING — SECURITY DEFINER + AUTH HARDENING (SEC-01, VER-06, VER-07)
-- ============================================================================

ALTER TABLE public.goods_received_notes
    ADD COLUMN IF NOT EXISTS idempotency_key UUID;

CREATE UNIQUE INDEX IF NOT EXISTS idx_grn_idempotency_key
    ON public.goods_received_notes (idempotency_key)
    WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.purchase_returns
    ADD COLUMN IF NOT EXISTS idempotency_key UUID;

CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_returns_idempotency_key
    ON public.purchase_returns (idempotency_key)
    WHERE idempotency_key IS NOT NULL;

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
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_jwt_role TEXT;
    v_is_service_role BOOLEAN := FALSE;
    v_is_authenticated_user BOOLEAN := FALSE;
    v_received_by UUID;
    grn_existing RECORD;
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
    v_inv_store_id UUID;
    v_new_stock_base NUMERIC(18, 3);
    is_fully_received BOOLEAN;
    has_any_received BOOLEAN;
    v_po_status TEXT;
    v_grn_status TEXT;
    v_grn_id_found UUID := NULL;
    v_grn_store_id UUID := NULL;
    v_grn_status_found TEXT := NULL;
    v_key_grn_id UUID := NULL;
    v_key_store_id UUID := NULL;
    v_key_grn_status TEXT := NULL;
    v_req_inv_id UUID;
BEGIN
    -- 0. Identity & Execution Context Verification
    BEGIN
        v_jwt_role := NULLIF(pg_catalog.btrim(COALESCE(auth.role(), '')), '');
    EXCEPTION WHEN undefined_function THEN
        BEGIN
            v_jwt_role := NULLIF(pg_catalog.btrim(COALESCE(current_setting('request.jwt.claim.role', true), '')), '');
        EXCEPTION WHEN OTHERS THEN
            v_jwt_role := NULL;
        END;
    END;

    v_caller_id := auth.uid();

    IF SESSION_USER = 'anon' OR v_jwt_role = 'anon' THEN
        RAISE EXCEPTION 'Security Violation: Untrusted or anonymous execution context. Authenticated identity required.'
            USING ERRCODE = '42501';
    END IF;

    IF v_jwt_role = 'service_role' AND v_caller_id IS NOT NULL THEN
        RAISE EXCEPTION 'Security Violation: Conflicting service_role claim with non-null user UID'
            USING ERRCODE = '42501';
    END IF;

    IF v_jwt_role = 'service_role'
       AND SESSION_USER IN ('authenticator', 'service_role', 'postgres', 'supabase_admin') THEN
        v_is_service_role := TRUE;
    ELSIF v_jwt_role IS NULL AND v_caller_id IS NULL AND SESSION_USER = 'service_role' THEN
        v_is_service_role := TRUE;
    END IF;

    IF v_caller_id IS NOT NULL THEN
        IF v_jwt_role IS NOT NULL AND v_jwt_role <> 'authenticated' THEN
            RAISE EXCEPTION 'Security Violation: Untrusted role "%" cannot invoke post_grn_receipt_atomic',
                v_jwt_role USING ERRCODE = '42501';
        END IF;
        IF SESSION_USER = 'authenticator' AND v_jwt_role IS DISTINCT FROM 'authenticated' THEN
            RAISE EXCEPTION 'Security Violation: PostgREST caller must hold authenticated role'
                USING ERRCODE = '42501';
        END IF;
        v_is_authenticated_user := TRUE;
    END IF;

    IF v_is_authenticated_user THEN
        IF NOT (
            private.is_store_owner(p_store_id)
            OR private.has_store_role(p_store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
        ) THEN
            RAISE EXCEPTION 'Security Violation: User % is not authorized to receive GRNs for store %',
                v_caller_id, p_store_id USING ERRCODE = '42501';
        END IF;

        IF p_received_by IS NOT NULL AND p_received_by IS DISTINCT FROM v_caller_id THEN
            RAISE EXCEPTION 'Security Violation: Supplied actor (%) does not match authenticated identity (%)',
                p_received_by, v_caller_id USING ERRCODE = '42501';
        END IF;

        v_received_by := v_caller_id;
    ELSIF v_is_service_role THEN
        IF p_received_by IS NULL THEN
            RAISE EXCEPTION 'Security Violation: Service-role GRN posting requires a valid actor (p_received_by)'
                USING ERRCODE = '42501';
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM public.store_members
            WHERE store_id = p_store_id AND user_id = p_received_by AND status = 'active'
        ) AND NOT EXISTS (
            SELECT 1 FROM public.stores
            WHERE id = p_store_id AND owner_id = p_received_by
        ) THEN
            RAISE EXCEPTION 'Security Violation: Supplied actor % is not an active member of store %',
                p_received_by, p_store_id USING ERRCODE = '42501';
        END IF;

        v_received_by := p_received_by;
    ELSE
        RAISE EXCEPTION 'Security Violation: Untrusted or anonymous execution context. Authenticated identity required.'
            USING ERRCODE = '42501';
    END IF;

    -- 1. Idempotency & Cross-Store Check (by p_grn_id and p_idempotency_key)
    SELECT id, store_id, status
    INTO v_grn_id_found, v_grn_store_id, v_grn_status_found
    FROM public.goods_received_notes
    WHERE id = p_grn_id;

    IF p_idempotency_key IS NOT NULL THEN
        SELECT id, store_id, status
        INTO v_key_grn_id, v_key_store_id, v_key_grn_status
        FROM public.goods_received_notes
        WHERE idempotency_key = p_idempotency_key;
    END IF;

    IF v_grn_id_found IS NOT NULL AND v_key_grn_id IS NOT NULL AND v_grn_id_found <> v_key_grn_id THEN
        RAISE EXCEPTION 'Idempotency Conflict: p_grn_id (%) and p_idempotency_key (%) resolve to different GRN records',
            p_grn_id, p_idempotency_key USING ERRCODE = '23505';
    END IF;

    IF v_grn_id_found IS NOT NULL AND v_grn_store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: GRN ID belongs to another store' USING ERRCODE = '42501';
    END IF;

    IF v_key_grn_id IS NOT NULL AND v_key_store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: GRN idempotency key belongs to another store' USING ERRCODE = '42501';
    END IF;

    IF v_grn_id_found IS NOT NULL OR v_key_grn_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'status', 'already_processed',
            'grn_id', COALESCE(v_grn_id_found, v_key_grn_id),
            'grn_status', COALESCE(v_grn_status_found, v_key_grn_status),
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

    -- 3. Validate items array & pre-validate inventory item ownership (VER-07)
    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'GRN must contain at least one line item' USING ERRCODE = '23514';
    END IF;

    FOR v_req_inv_id IN
        SELECT DISTINCT NULLIF(elem->>'inventory_item_id', '')::uuid
        FROM jsonb_array_elements(p_items) elem
        WHERE NULLIF(elem->>'inventory_item_id', '') IS NOT NULL
        ORDER BY 1 ASC
    LOOP
        SELECT store_id INTO v_inv_store_id
        FROM public.inventory_items
        WHERE id = v_req_inv_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Inventory item % not found', v_req_inv_id USING ERRCODE = '02000';
        END IF;

        IF v_inv_store_id IS DISTINCT FROM p_store_id THEN
            RAISE EXCEPTION 'Security Violation: inventory item belongs to another store'
                USING ERRCODE = '42501';
        END IF;
    END LOOP;

    -- 4. Insert GRN header with initial status 'partial' (idempotency-safe)
    BEGIN
        INSERT INTO public.goods_received_notes (
            id,
            store_id,
            po_id,
            grn_number,
            status,
            received_by,
            received_at,
            notes,
            idempotency_key,
            created_at
        ) VALUES (
            p_grn_id,
            p_store_id,
            p_po_id,
            p_grn_number,
            'partial',
            v_received_by,
            timezone('utc'::text, now()),
            p_notes,
            p_idempotency_key,
            timezone('utc'::text, now())
        );
    EXCEPTION WHEN unique_violation THEN
        SELECT id, store_id, status
        INTO v_grn_id_found, v_grn_store_id, v_grn_status_found
        FROM public.goods_received_notes
        WHERE id = p_grn_id;

        IF p_idempotency_key IS NOT NULL THEN
            SELECT id, store_id, status
            INTO v_key_grn_id, v_key_store_id, v_key_grn_status
            FROM public.goods_received_notes
            WHERE idempotency_key = p_idempotency_key;
        END IF;

        IF (v_grn_id_found IS NOT NULL AND v_grn_store_id IS DISTINCT FROM p_store_id) OR
           (v_key_grn_id IS NOT NULL AND v_key_store_id IS DISTINCT FROM p_store_id) THEN
            RAISE EXCEPTION 'Security Violation: GRN ID or idempotency key belongs to another store' USING ERRCODE = '42501';
        END IF;

        IF v_grn_id_found IS NOT NULL OR v_key_grn_id IS NOT NULL THEN
            RETURN jsonb_build_object(
                'status', 'already_processed',
                'grn_id', COALESCE(v_grn_id_found, v_key_grn_id),
                'grn_status', COALESCE(v_grn_status_found, v_key_grn_status),
                'message', 'GRN has already been recorded'
            );
        END IF;

        RAISE;
    END;

    -- 4b. Deterministic Inventory Row-Lock Ordering (VER-06)
    FOR inv_row IN
        SELECT id
        FROM public.inventory_items
        WHERE store_id = p_store_id
          AND id IN (
              SELECT DISTINCT NULLIF(elem->>'inventory_item_id', '')::uuid
              FROM jsonb_array_elements(p_items) elem
              WHERE NULLIF(elem->>'inventory_item_id', '') IS NOT NULL
          )
        ORDER BY id ASC
        FOR UPDATE
    LOOP
        NULL;
    END LOOP;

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

        IF v_received_qty < 0 OR v_damaged_qty < 0 THEN
            RAISE EXCEPTION 'Received and damaged quantities must be non-negative' USING ERRCODE = '23514';
        END IF;

        IF v_damaged_qty > v_received_qty THEN
            RAISE EXCEPTION 'Damaged quantity (%) cannot exceed received quantity (%)',
                v_damaged_qty, v_received_qty USING ERRCODE = '23514';
        END IF;

        PERFORM 1 FROM public.purchase_order_items
        WHERE id = v_po_item_id AND po_id = p_po_id AND store_id = p_store_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Security Violation: PO item % does not belong to PO % or store %',
                v_po_item_id, p_po_id, p_store_id USING ERRCODE = '42501';
        END IF;

        v_healthy_qty := v_received_qty - v_damaged_qty;
        v_healthy_base := ROUND((v_healthy_qty * v_unit_factor)::numeric, 3);
        v_stock_delta := ROUND((v_healthy_base / NULLIF(v_stock_unit_factor, 0))::numeric, 3);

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

        UPDATE public.purchase_order_items
        SET received_qty = received_qty + v_received_qty
        WHERE id = v_po_item_id
          AND store_id = p_store_id;

        IF v_inv_item_id IS NOT NULL AND v_healthy_base > 0 THEN
            -- Pre-validate store ownership before acquiring FOR UPDATE lock
            SELECT store_id INTO v_inv_store_id
            FROM public.inventory_items
            WHERE id = v_inv_item_id;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Inventory item % not found', v_inv_item_id USING ERRCODE = '02000';
            END IF;

            IF v_inv_store_id IS DISTINCT FROM p_store_id THEN
                RAISE EXCEPTION 'Security Violation: inventory item belongs to another store'
                    USING ERRCODE = '42501';
            END IF;

            SELECT * INTO inv_row
            FROM public.inventory_items
            WHERE id = v_inv_item_id
              AND store_id = p_store_id
            FOR UPDATE;

            IF v_expected_ver IS NOT NULL AND inv_row.quantity_version <> v_expected_ver THEN
                RAISE EXCEPTION 'Concurrency conflict: expected version %, found % for item %',
                    v_expected_ver, inv_row.quantity_version, v_inv_item_id USING ERRCODE = '40001';
            END IF;

            UPDATE public.inventory_items
            SET current_stock_base = current_stock_base + v_healthy_base,
                quantity_version = quantity_version + 1,
                updated_at = timezone('utc'::text, now())
            WHERE id = v_inv_item_id
              AND store_id = p_store_id
            RETURNING current_stock_base INTO v_new_stock_base;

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
                v_received_by,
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
    WHERE po_id = p_po_id
      AND store_id = p_store_id;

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
    WHERE id = p_po_id
      AND store_id = p_store_id;

    UPDATE public.goods_received_notes
    SET status = v_grn_status
    WHERE id = p_grn_id
      AND store_id = p_store_id;

    RETURN jsonb_build_object(
        'status', 'success',
        'grn_id', p_grn_id,
        'grn_number', p_grn_number,
        'grn_status', v_grn_status,
        'po_status', v_po_status
    );
END;
$$;

REVOKE ALL ON FUNCTION public.post_grn_receipt_atomic(UUID, UUID, UUID, TEXT, UUID, TEXT, JSONB, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.post_grn_receipt_atomic(UUID, UUID, UUID, TEXT, UUID, TEXT, JSONB, UUID) TO authenticated, service_role;

-- ============================================================================
-- 4. ATOMIC PURCHASE RETURN — SECURITY DEFINER + AUTH HARDENING (SEC-01)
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
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_jwt_role TEXT;
    v_is_service_role BOOLEAN := FALSE;
    v_is_authenticated_user BOOLEAN := FALSE;
    v_created_by UUID;
    ret_existing RECORD;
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
    v_inv_store_id UUID;
    v_new_stock_base NUMERIC(18, 3);
    v_total_amount NUMERIC(12, 2) := 0;
    v_po_store_id UUID;
    v_ret_id_found UUID := NULL;
    v_ret_store_id UUID := NULL;
    v_key_ret_id UUID := NULL;
    v_key_store_id UUID := NULL;
    v_req_inv_id UUID;
BEGIN
    -- 0. Identity & Execution Context Verification
    BEGIN
        v_jwt_role := NULLIF(pg_catalog.btrim(COALESCE(auth.role(), '')), '');
    EXCEPTION WHEN undefined_function THEN
        BEGIN
            v_jwt_role := NULLIF(pg_catalog.btrim(COALESCE(current_setting('request.jwt.claim.role', true), '')), '');
        EXCEPTION WHEN OTHERS THEN
            v_jwt_role := NULL;
        END;
    END;

    v_caller_id := auth.uid();

    IF SESSION_USER = 'anon' OR v_jwt_role = 'anon' THEN
        RAISE EXCEPTION 'Security Violation: Untrusted or anonymous execution context. Authenticated identity required.'
            USING ERRCODE = '42501';
    END IF;

    IF v_jwt_role = 'service_role' AND v_caller_id IS NOT NULL THEN
        RAISE EXCEPTION 'Security Violation: Conflicting service_role claim with non-null user UID'
            USING ERRCODE = '42501';
    END IF;

    IF v_jwt_role = 'service_role'
       AND SESSION_USER IN ('authenticator', 'service_role', 'postgres', 'supabase_admin') THEN
        v_is_service_role := TRUE;
    ELSIF v_jwt_role IS NULL AND v_caller_id IS NULL AND SESSION_USER = 'service_role' THEN
        v_is_service_role := TRUE;
    END IF;

    IF v_caller_id IS NOT NULL THEN
        IF v_jwt_role IS NOT NULL AND v_jwt_role <> 'authenticated' THEN
            RAISE EXCEPTION 'Security Violation: Untrusted role "%" cannot invoke post_purchase_return_atomic',
                v_jwt_role USING ERRCODE = '42501';
        END IF;
        IF SESSION_USER = 'authenticator' AND v_jwt_role IS DISTINCT FROM 'authenticated' THEN
            RAISE EXCEPTION 'Security Violation: PostgREST caller must hold authenticated role'
                USING ERRCODE = '42501';
        END IF;
        v_is_authenticated_user := TRUE;
    END IF;

    IF v_is_authenticated_user THEN
        IF NOT (
            private.is_store_owner(p_store_id)
            OR private.has_store_role(p_store_id, ARRAY['owner', 'manager']::TEXT[])
        ) THEN
            RAISE EXCEPTION 'Security Violation: Only store owners and managers can post purchase returns for store %',
                p_store_id USING ERRCODE = '42501';
        END IF;

        IF p_created_by IS NOT NULL AND p_created_by IS DISTINCT FROM v_caller_id THEN
            RAISE EXCEPTION 'Security Violation: Supplied actor (%) does not match authenticated identity (%)',
                p_created_by, v_caller_id USING ERRCODE = '42501';
        END IF;

        v_created_by := v_caller_id;
    ELSIF v_is_service_role THEN
        IF p_created_by IS NULL THEN
            RAISE EXCEPTION 'Security Violation: Service-role purchase return requires a valid actor (p_created_by)'
                USING ERRCODE = '42501';
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM public.stores
            WHERE id = p_store_id AND owner_id = p_created_by
        ) AND NOT EXISTS (
            SELECT 1 FROM public.store_members
            WHERE store_id = p_store_id AND user_id = p_created_by
              AND status = 'active' AND role IN ('owner', 'manager')
        ) THEN
            RAISE EXCEPTION 'Security Violation: Supplied actor % is not an active owner or manager of store %',
                p_created_by, p_store_id USING ERRCODE = '42501';
        END IF;

        v_created_by := p_created_by;
    ELSE
        RAISE EXCEPTION 'Security Violation: Untrusted or anonymous execution context. Authenticated identity required.'
            USING ERRCODE = '42501';
    END IF;

    -- 1. Idempotency & Cross-Store Check (by p_return_id and p_idempotency_key)
    SELECT id, store_id
    INTO v_ret_id_found, v_ret_store_id
    FROM public.purchase_returns
    WHERE id = p_return_id;

    IF p_idempotency_key IS NOT NULL THEN
        SELECT id, store_id
        INTO v_key_ret_id, v_key_store_id
        FROM public.purchase_returns
        WHERE idempotency_key = p_idempotency_key;
    END IF;

    IF v_ret_id_found IS NOT NULL AND v_key_ret_id IS NOT NULL AND v_ret_id_found <> v_key_ret_id THEN
        RAISE EXCEPTION 'Idempotency Conflict: p_return_id (%) and p_idempotency_key (%) resolve to different return records',
            p_return_id, p_idempotency_key USING ERRCODE = '23505';
    END IF;

    IF v_ret_id_found IS NOT NULL AND v_ret_store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: Purchase return ID belongs to another store' USING ERRCODE = '42501';
    END IF;

    IF v_key_ret_id IS NOT NULL AND v_key_store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: Purchase return idempotency key belongs to another store' USING ERRCODE = '42501';
    END IF;

    IF v_ret_id_found IS NOT NULL OR v_key_ret_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'status', 'already_processed',
            'return_id', COALESCE(v_ret_id_found, v_key_ret_id),
            'message', 'Purchase return has already been recorded'
        );
    END IF;

    -- 2. Verify Supplier, Optional PO Ownership (VER-05), and Store
    SELECT * INTO supp_row
    FROM public.suppliers
    WHERE id = p_supplier_id;

    IF supp_row IS NULL THEN
        RAISE EXCEPTION 'Supplier % not found', p_supplier_id USING ERRCODE = '02000';
    END IF;

    IF supp_row.store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: supplier belongs to another store' USING ERRCODE = '42501';
    END IF;

    IF p_po_id IS NOT NULL THEN
        SELECT store_id INTO v_po_store_id
        FROM public.purchase_orders
        WHERE id = p_po_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Purchase order % not found', p_po_id USING ERRCODE = '02000';
        END IF;

        IF v_po_store_id IS DISTINCT FROM p_store_id THEN
            RAISE EXCEPTION 'Security Violation: Purchase order belongs to another store' USING ERRCODE = '42501';
        END IF;
    END IF;

    -- 3. Validate items & pre-validate inventory item ownership (VER-06)
    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Return must contain at least one line item' USING ERRCODE = '23514';
    END IF;

    FOR v_req_inv_id IN
        SELECT DISTINCT NULLIF(elem->>'inventory_item_id', '')::uuid
        FROM jsonb_array_elements(p_items) elem
        WHERE NULLIF(elem->>'inventory_item_id', '') IS NOT NULL
        ORDER BY 1 ASC
    LOOP
        SELECT store_id INTO v_inv_store_id
        FROM public.inventory_items
        WHERE id = v_req_inv_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Inventory item % not found', v_req_inv_id USING ERRCODE = '02000';
        END IF;

        IF v_inv_store_id IS DISTINCT FROM p_store_id THEN
            RAISE EXCEPTION 'Security Violation: inventory item belongs to another store'
                USING ERRCODE = '42501';
        END IF;
    END LOOP;

    FOR item_elem IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_quantity := COALESCE((item_elem->>'quantity')::numeric, 0);
        v_unit_price := COALESCE((item_elem->>'unit_price')::numeric, 0);
        IF v_quantity <= 0 THEN
            RAISE EXCEPTION 'Return quantity must be positive' USING ERRCODE = '23514';
        END IF;
        IF v_unit_price < 0 THEN
            RAISE EXCEPTION 'Return unit price must be non-negative' USING ERRCODE = '23514';
        END IF;
        v_total_amount := v_total_amount + ROUND((v_quantity * v_unit_price)::numeric, 2);
    END LOOP;

    -- 4. Insert Return Header (idempotency-safe)
    BEGIN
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
            idempotency_key,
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
            v_created_by,
            p_idempotency_key,
            timezone('utc'::text, now()),
            timezone('utc'::text, now())
        );
    EXCEPTION WHEN unique_violation THEN
        SELECT id, store_id
        INTO v_ret_id_found, v_ret_store_id
        FROM public.purchase_returns
        WHERE id = p_return_id;

        IF p_idempotency_key IS NOT NULL THEN
            SELECT id, store_id
            INTO v_key_ret_id, v_key_store_id
            FROM public.purchase_returns
            WHERE idempotency_key = p_idempotency_key;
        END IF;

        IF (v_ret_id_found IS NOT NULL AND v_ret_store_id IS DISTINCT FROM p_store_id) OR
           (v_key_ret_id IS NOT NULL AND v_key_store_id IS DISTINCT FROM p_store_id) THEN
            RAISE EXCEPTION 'Security Violation: Purchase return ID or idempotency key belongs to another store' USING ERRCODE = '42501';
        END IF;

        IF v_ret_id_found IS NOT NULL OR v_key_ret_id IS NOT NULL THEN
            RETURN jsonb_build_object(
                'status', 'already_processed',
                'return_id', COALESCE(v_ret_id_found, v_key_ret_id),
                'message', 'Purchase return has already been recorded'
            );
        END IF;

        RAISE;
    END;

    -- 4b. Deterministic Inventory Row-Lock Ordering (VER-06)
    FOR inv_row IN
        SELECT id
        FROM public.inventory_items
        WHERE store_id = p_store_id
          AND id IN (
              SELECT DISTINCT NULLIF(elem->>'inventory_item_id', '')::uuid
              FROM jsonb_array_elements(p_items) elem
              WHERE NULLIF(elem->>'inventory_item_id', '') IS NOT NULL
          )
        ORDER BY id ASC
        FOR UPDATE
    LOOP
        NULL;
    END LOOP;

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

        v_quantity_base := ROUND((v_quantity * v_unit_factor)::numeric, 3);
        v_stock_delta := ROUND((v_quantity_base / NULLIF(v_stock_unit_factor, 0))::numeric, 3);

        IF v_inv_item_id IS NOT NULL THEN
            SELECT store_id INTO v_inv_store_id
            FROM public.inventory_items
            WHERE id = v_inv_item_id;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Inventory item % not found', v_inv_item_id USING ERRCODE = '02000';
            END IF;

            IF v_inv_store_id IS DISTINCT FROM p_store_id THEN
                RAISE EXCEPTION 'Security Violation: inventory item belongs to another store'
                    USING ERRCODE = '42501';
            END IF;

            SELECT * INTO inv_row
            FROM public.inventory_items
            WHERE id = v_inv_item_id
              AND store_id = p_store_id
            FOR UPDATE;

            IF v_expected_ver IS NOT NULL AND inv_row.quantity_version <> v_expected_ver THEN
                RAISE EXCEPTION 'Concurrency conflict: expected version %, found % for item %',
                    v_expected_ver, inv_row.quantity_version, v_inv_item_id USING ERRCODE = '40001';
            END IF;

            IF inv_row.current_stock_base < v_quantity_base THEN
                RAISE EXCEPTION 'Insufficient stock for return of item %: available % base units, requested %',
                    inv_row.name, inv_row.current_stock_base, v_quantity_base USING ERRCODE = '23514';
            END IF;

            UPDATE public.inventory_items
            SET current_stock_base = current_stock_base - v_quantity_base,
                quantity_version = quantity_version + 1,
                updated_at = timezone('utc'::text, now())
            WHERE id = v_inv_item_id
              AND store_id = p_store_id
            RETURNING current_stock_base INTO v_new_stock_base;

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
                'purchase_return',
                p_return_id,
                'Purchase Return ' || p_return_number || ': ' || COALESCE(v_reason, 'returned to supplier'),
                v_created_by,
                timezone('utc'::text, now())
            );
        END IF;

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

REVOKE ALL ON FUNCTION public.post_purchase_return_atomic(UUID, UUID, UUID, UUID, TEXT, UUID, TEXT, JSONB, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.post_purchase_return_atomic(UUID, UUID, UUID, UUID, TEXT, UUID, TEXT, JSONB, UUID) TO authenticated, service_role;

-- ============================================================================
-- 5. POST_SALE_ATOMIC: ACTIVE MEMBERSHIP & PRE-LOCK STORE VALIDATION (SEC-03, SEC-07)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.post_sale_atomic(
    p_store_id UUID,
    p_sale_id UUID,
    p_sale_number TEXT,
    p_payment_method TEXT,
    p_items JSONB,
    p_idempotency_key UUID DEFAULT NULL,
    p_created_by UUID DEFAULT NULL,
    p_created_at TIMESTAMPTZ DEFAULT NULL,
    p_offline_ticket JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_jwt_role TEXT;
    v_is_service_role BOOLEAN := FALSE;
    v_is_authenticated_user BOOLEAN := FALSE;
    v_created_by UUID;
    v_effective_at TIMESTAMPTZ;
    item_elem JSONB;
    inv_row RECORD;
    policy_row RECORD;
    store_row RECORD;
    tier_row RECORD;
    tkt_row RECORD;

    v_item_id UUID;
    v_inv_item_id UUID;
    v_product_name TEXT;
    v_quantity NUMERIC(12, 3);
    v_unit_price NUMERIC(10, 2);
    v_discount NUMERIC(10, 2);
    v_total NUMERIC(12, 2);
    v_unit TEXT;
    v_unit_factor NUMERIC(12, 4);
    v_base_unit TEXT;
    v_stock_unit TEXT;
    v_stock_unit_factor NUMERIC(12, 4);
    v_sale_unit TEXT;
    v_sale_unit_factor NUMERIC(12, 4);
    v_expected_ver INTEGER;

    v_applied_price_type TEXT;
    v_price_tier_id UUID;
    v_original_price NUMERIC(10, 2);
    v_override_reason TEXT;
    v_override_by UUID;
    v_margin_percent NUMERIC(5, 2);
    v_tier_name TEXT;
    v_tier_snapshot JSONB;

    v_expected_unit_factor NUMERIC(12, 4);
    v_quantity_base NUMERIC(12, 3);
    v_stock_delta NUMERIC(12, 3);
    v_expected_base_price NUMERIC(10, 2);
    v_realized_unit_price NUMERIC(10, 2);
    v_cost_price_in_sale_unit NUMERIC(10, 2);
    v_effective_discount_percent NUMERIC(5, 2);
    v_expected_line_total NUMERIC(12, 2);
    v_new_stock_base NUMERIC(12, 3);
    v_total_amount NUMERIC(12, 2) := 0.00;
    v_calculated_total NUMERIC(12, 2) := 0.00;

    v_sale_id_found UUID := NULL;
    v_sale_store_id UUID := NULL;
    v_sale_num_found TEXT := NULL;
    v_sale_total_found NUMERIC(12, 2) := NULL;

    v_key_sale_id UUID := NULL;
    v_key_store_id UUID := NULL;
    v_key_sale_num TEXT := NULL;
    v_key_total NUMERIC(12, 2) := NULL;

    v_offline_ticket_id UUID := NULL;
    v_expected_ticket_sig TEXT;
    v_ticket_nonce TEXT;
    v_payload_sig TEXT;
    v_ticket_device_id TEXT;

    v_cost_price NUMERIC(10, 2);
    v_is_privileged BOOLEAN;
    v_requires_override BOOLEAN;
    v_req_inv_id UUID;
BEGIN
    -- 0. Identity & Execution Context Verification
    BEGIN
        v_jwt_role := NULLIF(pg_catalog.btrim(COALESCE(auth.role(), '')), '');
    EXCEPTION WHEN undefined_function THEN
        BEGIN
            v_jwt_role := NULLIF(pg_catalog.btrim(COALESCE(current_setting('request.jwt.claim.role', true), '')), '');
        EXCEPTION WHEN OTHERS THEN
            v_jwt_role := NULL;
        END;
    END;

    v_caller_id := auth.uid();

    IF SESSION_USER = 'anon' OR v_jwt_role = 'anon' THEN
        RAISE EXCEPTION 'Security Violation: Untrusted or anonymous execution context. Authenticated identity required.'
            USING ERRCODE = '42501';
    END IF;

    IF v_jwt_role = 'service_role' AND v_caller_id IS NOT NULL THEN
        RAISE EXCEPTION 'Security Violation: Conflicting service_role claim with non-null user UID'
            USING ERRCODE = '42501';
    END IF;

    IF v_jwt_role = 'service_role'
       AND SESSION_USER IN ('authenticator', 'service_role', 'postgres', 'supabase_admin') THEN
        v_is_service_role := TRUE;
    ELSIF v_jwt_role IS NULL AND v_caller_id IS NULL AND SESSION_USER = 'service_role' THEN
        v_is_service_role := TRUE;
    END IF;

    IF v_caller_id IS NOT NULL THEN
        IF v_jwt_role IS NOT NULL AND v_jwt_role <> 'authenticated' THEN
            RAISE EXCEPTION 'Security Violation: Untrusted role "%" cannot invoke post_sale_atomic with user UID',
                v_jwt_role USING ERRCODE = '42501';
        END IF;
        IF SESSION_USER = 'authenticator' AND v_jwt_role IS DISTINCT FROM 'authenticated' THEN
            RAISE EXCEPTION 'Security Violation: PostgREST caller must hold authenticated role'
                USING ERRCODE = '42501';
        END IF;
        v_is_authenticated_user := TRUE;
    END IF;

    IF v_is_authenticated_user THEN
        IF NOT (
            private.is_store_owner(p_store_id)
            OR private.has_store_role(p_store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
        ) THEN
            RAISE EXCEPTION 'Security Violation: User % is not authorized to post sales for store %',
                v_caller_id, p_store_id USING ERRCODE = '42501';
        END IF;

        IF p_created_by IS NOT NULL AND p_created_by IS DISTINCT FROM v_caller_id THEN
            RAISE EXCEPTION 'Security Violation: Supplied actor (%) does not match authenticated identity (%)',
                p_created_by, v_caller_id USING ERRCODE = '42501';
        END IF;

        v_created_by := v_caller_id;

        v_is_privileged := (
            private.is_store_owner(p_store_id)
            OR private.has_store_role(p_store_id, ARRAY['owner', 'manager']::TEXT[])
        );

    ELSIF v_is_service_role THEN
        IF p_created_by IS NULL THEN
            RAISE EXCEPTION 'Security Violation: Service-role sale posting requires a valid actor (p_created_by)'
                USING ERRCODE = '42501';
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM public.store_members
            WHERE store_id = p_store_id AND user_id = p_created_by AND status = 'active'
        ) AND NOT EXISTS (
            SELECT 1 FROM public.stores
            WHERE id = p_store_id AND owner_id = p_created_by
        ) THEN
            RAISE EXCEPTION 'Security Violation: Supplied actor % is not a member of store % (or membership is inactive)',
                p_created_by, p_store_id USING ERRCODE = '42501';
        END IF;

        v_created_by := p_created_by;

        v_is_privileged := (
            EXISTS (SELECT 1 FROM public.stores WHERE id = p_store_id AND owner_id = v_created_by)
            OR EXISTS (
                SELECT 1 FROM public.store_members
                WHERE store_id = p_store_id AND user_id = v_created_by
                  AND status = 'active'
                  AND role IN ('owner', 'manager')
            )
        );

    ELSE
        RAISE EXCEPTION 'Security Violation: Untrusted or anonymous execution context. Authenticated identity required.'
            USING ERRCODE = '42501';
    END IF;

    -- 1. Timestamp handling and bounding
    v_effective_at := COALESCE(p_created_at, now());
    IF v_effective_at > now() + interval '10 minutes' THEN
        RAISE EXCEPTION 'Invalid transaction timestamp: future timestamp % not permitted', v_effective_at
            USING ERRCODE = '23514';
    END IF;
    IF v_effective_at < now() - interval '30 days' THEN
        RAISE EXCEPTION 'Invalid transaction timestamp: transaction older than 30 days (%) cannot be synced', v_effective_at
            USING ERRCODE = '23514';
    END IF;

    -- 2. Independent Idempotency Resolution & Conflict Detection
    SELECT id, store_id, sale_number, total_amount
    INTO v_sale_id_found, v_sale_store_id, v_sale_num_found, v_sale_total_found
    FROM public.sales
    WHERE id = p_sale_id;

    IF p_idempotency_key IS NOT NULL THEN
        SELECT id, store_id, sale_number, total_amount
        INTO v_key_sale_id, v_key_store_id, v_key_sale_num, v_key_total
        FROM public.sales
        WHERE idempotency_key = p_idempotency_key;
    END IF;

    IF v_sale_id_found IS NOT NULL AND v_key_sale_id IS NOT NULL AND v_sale_id_found <> v_key_sale_id THEN
        RAISE EXCEPTION 'Idempotency Conflict: p_sale_id (%) and p_idempotency_key (%) resolve to different sales records',
            p_sale_id, p_idempotency_key USING ERRCODE = '23505';
    END IF;

    IF v_sale_id_found IS NOT NULL AND v_sale_store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: Sale ID belongs to another store' USING ERRCODE = '42501';
    END IF;

    IF v_key_sale_id IS NOT NULL AND v_key_store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: Idempotency key belongs to another store' USING ERRCODE = '42501';
    END IF;

    IF v_sale_id_found IS NOT NULL OR v_key_sale_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'status', 'already_processed',
            'sale_id', COALESCE(v_sale_id_found, v_key_sale_id),
            'sale_number', COALESCE(v_sale_num_found, v_key_sale_num),
            'total_amount', COALESCE(v_sale_total_found, v_key_total),
            'message', 'Sale has already been recorded'
        );
    END IF;

    -- 3. Verify Store & Load Pricing Policy
    SELECT * INTO store_row
    FROM public.stores
    WHERE id = p_store_id;

    IF store_row IS NULL THEN
        RAISE EXCEPTION 'Store % not found', p_store_id USING ERRCODE = '02000';
    END IF;

    SELECT * INTO policy_row
    FROM public.store_pricing_policies
    WHERE store_id = p_store_id;

    -- 4. Validate Payment Method & Items
    IF p_payment_method NOT IN ('cash', 'upi') THEN
        RAISE EXCEPTION 'Invalid payment method: %. Expected cash or upi', p_payment_method
            USING ERRCODE = '23514';
    END IF;

    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Sale must contain at least one item' USING ERRCODE = '23514';
    END IF;

    -- 5. Offline Ticket Verification
    IF p_offline_ticket IS NOT NULL THEN
        v_ticket_nonce := NULLIF(trim(p_offline_ticket->>'ticket_nonce'), '');
        v_payload_sig := NULLIF(trim(p_offline_ticket->>'signature'), '');
        v_ticket_device_id := NULLIF(trim(p_offline_ticket->>'device_id'), '');

        IF v_ticket_nonce IS NULL THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Missing ticket_nonce' USING ERRCODE = '23514';
        END IF;

        IF v_ticket_device_id IS NULL THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Missing device_id in ticket payload' USING ERRCODE = '23514';
        END IF;

        IF v_payload_sig IS NULL THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Missing signature in ticket payload' USING ERRCODE = '23514';
        END IF;

        SELECT * INTO tkt_row
        FROM public.offline_authorization_tickets
        WHERE ticket_nonce = v_ticket_nonce
        FOR UPDATE;

        IF tkt_row IS NULL THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Ticket not found' USING ERRCODE = '23514';
        END IF;

        IF tkt_row.store_id IS DISTINCT FROM p_store_id THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Ticket belongs to another store' USING ERRCODE = '42501';
        END IF;

        IF tkt_row.used_at IS NOT NULL OR tkt_row.used_by_sale_id IS NOT NULL THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Ticket has already been consumed' USING ERRCODE = '23514';
        END IF;

        IF v_effective_at < tkt_row.valid_from OR v_effective_at > tkt_row.valid_until THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Ticket expired or not yet valid (valid: % to %, transaction: %)',
                tkt_row.valid_from, tkt_row.valid_until, v_effective_at USING ERRCODE = '23514';
        END IF;

        IF tkt_row.scope IS DISTINCT FROM 'pos_offline_sale' THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Scope % invalid for pos_offline_sale', tkt_row.scope
                USING ERRCODE = '23514';
        END IF;

        IF v_ticket_device_id IS DISTINCT FROM tkt_row.device_id THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Device ID mismatch (expected %, received %)',
                tkt_row.device_id, v_ticket_device_id USING ERRCODE = '42501';
        END IF;

        v_expected_ticket_sig := private.compute_ticket_signature(
            tkt_row.store_id,
            tkt_row.device_id,
            tkt_row.ticket_nonce,
            tkt_row.valid_from,
            tkt_row.valid_until,
            tkt_row.scope
        );

        IF NOT private.constant_time_equals(tkt_row.signature, v_expected_ticket_sig) THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Database ticket signature authenticity check failed'
                USING ERRCODE = '42501';
        END IF;

        IF NOT private.constant_time_equals(v_payload_sig, tkt_row.signature) THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Provided signature does not match authoritative signature'
                USING ERRCODE = '42501';
        END IF;

        v_offline_ticket_id := tkt_row.id;
    END IF;

    -- 5b. SEC-07: Pre-validate inventory item existence & store ownership BEFORE FOR UPDATE locking
    FOR v_req_inv_id IN
        SELECT DISTINCT NULLIF(elem->>'inventory_item_id', '')::uuid
        FROM jsonb_array_elements(p_items) elem
        WHERE NULLIF(elem->>'inventory_item_id', '') IS NOT NULL
        ORDER BY 1 ASC
    LOOP
        SELECT id, store_id INTO inv_row
        FROM public.inventory_items
        WHERE id = v_req_inv_id;

        IF inv_row IS NULL THEN
            RAISE EXCEPTION 'Inventory item % not found', v_req_inv_id USING ERRCODE = '02000';
        END IF;

        IF inv_row.store_id IS DISTINCT FROM p_store_id THEN
            RAISE EXCEPTION 'Security Violation: Inventory item % belongs to another store', v_req_inv_id
                USING ERRCODE = '42501';
        END IF;
    END LOOP;

    -- Calculate total amount across line items
    v_total_amount := (
        SELECT ROUND(COALESCE(SUM((elem->>'total')::numeric), 0), 2)
        FROM jsonb_array_elements(p_items) elem
    );

    -- 6. Insert Sales Header
    BEGIN
        INSERT INTO public.sales (
            id,
            store_id,
            sale_number,
            total_amount,
            payment_method,
            idempotency_key,
            created_by,
            created_at,
            status
        ) VALUES (
            p_sale_id,
            p_store_id,
            p_sale_number,
            v_total_amount,
            p_payment_method,
            p_idempotency_key,
            v_created_by,
            v_effective_at,
            'completed'
        );

        IF v_offline_ticket_id IS NOT NULL THEN
            UPDATE public.offline_authorization_tickets
            SET used_at = now(),
                used_by_sale_id = p_sale_id
            WHERE id = v_offline_ticket_id AND used_at IS NULL;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Offline Ticket Violation: Ticket was concurrently consumed' USING ERRCODE = '23514';
            END IF;
        END IF;
    EXCEPTION WHEN unique_violation THEN
        SELECT id, store_id, sale_number, total_amount
        INTO v_sale_id_found, v_sale_store_id, v_sale_num_found, v_sale_total_found
        FROM public.sales
        WHERE id = p_sale_id;

        IF p_idempotency_key IS NOT NULL THEN
            SELECT id, store_id, sale_number, total_amount
            INTO v_key_sale_id, v_key_store_id, v_key_sale_num, v_key_total
            FROM public.sales
            WHERE idempotency_key = p_idempotency_key;
        END IF;

        IF (v_sale_id_found IS NOT NULL AND v_sale_store_id IS DISTINCT FROM p_store_id) OR
           (v_key_sale_id IS NOT NULL AND v_key_store_id IS DISTINCT FROM p_store_id) THEN
            RAISE EXCEPTION 'Security Violation: Sale ID or idempotency key belongs to another store' USING ERRCODE = '42501';
        END IF;

        IF v_sale_id_found IS NOT NULL OR v_key_sale_id IS NOT NULL THEN
            RETURN jsonb_build_object(
                'status', 'already_processed',
                'sale_id', COALESCE(v_sale_id_found, v_key_sale_id),
                'sale_number', COALESCE(v_sale_num_found, v_key_sale_num),
                'total_amount', COALESCE(v_sale_total_found, v_key_total),
                'message', 'Sale has already been recorded'
            );
        END IF;

        IF current_setting('transaction_isolation', true) IN ('repeatable read', 'serializable') THEN
            RAISE EXCEPTION 'Serialization Failure: Concurrent sale idempotency conflict is not visible in current transaction isolation snapshot; retry transaction'
                USING ERRCODE = '40001';
        END IF;

        RAISE;
    END;

    -- 7. Deterministic Inventory Row-Lock Ordering (store-scoped)
    FOR inv_row IN
        SELECT id
        FROM public.inventory_items
        WHERE store_id = p_store_id
          AND id IN (
              SELECT DISTINCT NULLIF(elem->>'inventory_item_id', '')::uuid
              FROM jsonb_array_elements(p_items) elem
              WHERE NULLIF(elem->>'inventory_item_id', '') IS NOT NULL
          )
        ORDER BY id ASC
        FOR UPDATE
    LOOP
        NULL;
    END LOOP;

    -- 8. Process Each Line Item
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
        v_sale_unit_factor := (item_elem->>'sale_unit_factor')::numeric;
        v_expected_ver := (item_elem->>'expected_version')::integer;

        v_applied_price_type := COALESCE(item_elem->>'applied_price_type', 'base');
        v_price_tier_id := NULLIF(item_elem->>'price_tier_id', '')::uuid;
        v_override_reason := NULLIF(trim(item_elem->>'override_reason'), '');
        v_override_by := NULLIF(item_elem->>'override_by', '')::uuid;
        v_margin_percent := (item_elem->>'margin_percent')::numeric;
        v_tier_name := NULL;
        v_tier_snapshot := NULL;

        IF v_quantity IS NULL OR v_quantity <= 0 THEN
            RAISE EXCEPTION 'Sale quantity must be positive' USING ERRCODE = '23514';
        END IF;

        IF v_unit_price < 0 OR v_discount < 0 OR v_total < 0 THEN
            RAISE EXCEPTION 'Price, discount and total must be non-negative' USING ERRCODE = '23514';
        END IF;

        IF v_applied_price_type NOT IN ('base', 'tier', 'promo', 'manual_override') THEN
            RAISE EXCEPTION 'Invalid applied price type: %', v_applied_price_type USING ERRCODE = '23514';
        END IF;

        IF v_applied_price_type IN ('tier', 'promo') AND v_price_tier_id IS NULL THEN
            RAISE EXCEPTION 'Pricing Violation: price_tier_id is required when applied_price_type is %', v_applied_price_type
                USING ERRCODE = '23514';
        END IF;

        v_expected_line_total := ROUND((v_quantity * v_unit_price) - v_discount, 2);
        IF ABS(v_total - v_expected_line_total) > 0.01 THEN
            RAISE EXCEPTION 'Math Violation: Line total ₹% does not match quantity (%) * unit_price (₹%) - discount (₹%) = ₹%',
                v_total, v_quantity, v_unit_price, v_discount, v_expected_line_total USING ERRCODE = '23514';
        END IF;

        IF v_inv_item_id IS NOT NULL THEN
            SELECT * INTO inv_row
            FROM public.inventory_items
            WHERE id = v_inv_item_id
              AND store_id = p_store_id;

            IF inv_row IS NULL THEN
                RAISE EXCEPTION 'Inventory item % not found', v_inv_item_id USING ERRCODE = '02000';
            END IF;

            IF v_base_unit IS DISTINCT FROM inv_row.base_unit THEN
                RAISE EXCEPTION 'Dimension Violation: Base unit mismatch for item % (catalog %, received %)',
                    inv_row.name, inv_row.base_unit, v_base_unit USING ERRCODE = '23514';
            END IF;

            IF v_stock_unit IS DISTINCT FROM inv_row.unit THEN
                RAISE EXCEPTION 'Unit Violation: Stock unit mismatch for item % (catalog %, received %)',
                    inv_row.name, inv_row.unit, v_stock_unit USING ERRCODE = '23514';
            END IF;

            IF ABS(v_stock_unit_factor - inv_row.stock_unit_factor) > 0.000001 THEN
                RAISE EXCEPTION 'Factor Violation: Stock unit factor mismatch for item % (catalog %, received %)',
                    inv_row.name, inv_row.stock_unit_factor, v_stock_unit_factor USING ERRCODE = '23514';
            END IF;

            IF inv_row.sale_unit IS NOT NULL THEN
                IF v_sale_unit IS NOT NULL AND v_sale_unit IS DISTINCT FROM inv_row.sale_unit THEN
                    RAISE EXCEPTION 'Unit Violation: Line sale_unit "%" does not match catalog sale_unit "%"',
                        v_sale_unit, inv_row.sale_unit USING ERRCODE = '23514';
                END IF;
            ELSE
                IF v_sale_unit IS NOT NULL AND v_sale_unit IS DISTINCT FROM inv_row.unit AND v_sale_unit IS DISTINCT FROM inv_row.base_unit THEN
                    RAISE EXCEPTION 'Dimension Violation: Client-supplied sale_unit "%" rejected: no matching catalog configuration exists',
                        v_sale_unit USING ERRCODE = '23514';
                END IF;
            END IF;

            IF inv_row.sale_unit_factor IS NOT NULL THEN
                IF v_sale_unit_factor IS NOT NULL AND ABS(v_sale_unit_factor - inv_row.sale_unit_factor) > 0.000001 THEN
                    RAISE EXCEPTION 'Factor Violation: Line sale_unit_factor (%) does not match catalog sale_unit_factor (%)',
                        v_sale_unit_factor, inv_row.sale_unit_factor USING ERRCODE = '23514';
                END IF;
            ELSE
                IF v_sale_unit_factor IS NOT NULL AND ABS(v_sale_unit_factor - COALESCE(inv_row.stock_unit_factor, 1)) > 0.000001 AND ABS(v_sale_unit_factor - 1.0) > 0.000001 THEN
                    RAISE EXCEPTION 'Factor Violation: Client-supplied sale_unit_factor (%) rejected: no matching catalog configuration exists',
                        v_sale_unit_factor USING ERRCODE = '23514';
                END IF;
            END IF;

            v_sale_unit := COALESCE(v_sale_unit, inv_row.sale_unit, inv_row.unit);
            v_sale_unit_factor := COALESCE(v_sale_unit_factor, inv_row.sale_unit_factor, inv_row.stock_unit_factor, 1);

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
            ELSIF inv_row.pack_size_base IS NOT NULL AND (v_unit = inv_row.unit OR v_unit = inv_row.sale_unit) THEN
                v_expected_unit_factor := inv_row.pack_size_base;
            ELSE
                RAISE EXCEPTION 'Dimension Violation: Incompatible or unsupported unit "%" for item "%" with base unit "%"',
                    v_unit, inv_row.name, inv_row.base_unit USING ERRCODE = '23514';
            END IF;

            IF ABS(v_unit_factor - v_expected_unit_factor) > 0.000001 THEN
                RAISE EXCEPTION 'Conversion Violation: Forged or invalid unit factor for unit "%" on item "%" (expected %, received %)',
                    v_unit, inv_row.name, v_expected_unit_factor, v_unit_factor USING ERRCODE = '23514';
            END IF;

            v_quantity_base := ROUND((v_quantity * v_expected_unit_factor)::numeric, 3);
            v_stock_delta := ROUND((v_quantity_base / NULLIF(inv_row.stock_unit_factor, 0))::numeric, 3);

            v_expected_base_price := ROUND(
                (inv_row.selling_price * (v_expected_unit_factor / NULLIF(COALESCE(inv_row.sale_unit_factor, inv_row.stock_unit_factor, 1), 0)))::numeric,
                2
            );
            v_original_price := v_expected_base_price;

            IF v_price_tier_id IS NOT NULL THEN
                SELECT * INTO tier_row
                FROM public.product_price_tiers
                WHERE id = v_price_tier_id
                FOR SHARE;

                IF tier_row IS NULL THEN
                    RAISE EXCEPTION 'Pricing Violation: Referenced price tier % not found', v_price_tier_id USING ERRCODE = '02000';
                END IF;

                IF tier_row.store_id IS DISTINCT FROM p_store_id THEN
                    RAISE EXCEPTION 'Security Violation: Price tier % belongs to another store', v_price_tier_id USING ERRCODE = '42501';
                END IF;

                IF tier_row.inventory_item_id IS DISTINCT FROM v_inv_item_id THEN
                    RAISE EXCEPTION 'Pricing Violation: Price tier % belongs to item %, not %',
                        v_price_tier_id, tier_row.inventory_item_id, v_inv_item_id USING ERRCODE = '23514';
                END IF;

                IF tier_row.tier_type IS DISTINCT FROM v_applied_price_type THEN
                    RAISE EXCEPTION 'Pricing Violation: Tier type mismatch: applied type "%" does not match tier type "%"',
                        v_applied_price_type, tier_row.tier_type USING ERRCODE = '23514';
                END IF;

                IF tier_row.unit IS DISTINCT FROM v_unit THEN
                    RAISE EXCEPTION 'Pricing Violation: Price tier unit "%" does not match sale unit "%"',
                        tier_row.unit, v_unit USING ERRCODE = '23514';
                END IF;

                IF NOT tier_row.is_active THEN
                    RAISE EXCEPTION 'Pricing Violation: Price tier % is inactive', v_price_tier_id USING ERRCODE = '23514';
                END IF;

                IF v_quantity < tier_row.min_quantity THEN
                    RAISE EXCEPTION 'Pricing Violation: Quantity % is less than tier threshold %',
                        v_quantity, tier_row.min_quantity USING ERRCODE = '23514';
                END IF;

                IF tier_row.starts_at IS NOT NULL AND tier_row.starts_at > v_effective_at THEN
                    RAISE EXCEPTION 'Pricing Violation: Promotional tier % is not active until %',
                        v_price_tier_id, tier_row.starts_at USING ERRCODE = '23514';
                END IF;

                IF tier_row.ends_at IS NOT NULL AND tier_row.ends_at < v_effective_at THEN
                    RAISE EXCEPTION 'Pricing Violation: Promotional tier % expired at %',
                        v_price_tier_id, tier_row.ends_at USING ERRCODE = '23514';
                END IF;

                IF ABS(v_unit_price - tier_row.price) > 0.01 THEN
                    RAISE EXCEPTION 'Pricing Violation: Unit price ₹% does not match tier price ₹%',
                        v_unit_price, tier_row.price USING ERRCODE = '23514';
                END IF;

                v_tier_name := tier_row.name;
                v_tier_snapshot := jsonb_build_object(
                    'name', tier_row.name,
                    'min_quantity', tier_row.min_quantity,
                    'price', tier_row.price,
                    'tier_type', tier_row.tier_type,
                    'starts_at', tier_row.starts_at,
                    'ends_at', tier_row.ends_at
                );
            END IF;

            IF v_applied_price_type = 'base' THEN
                IF ABS(v_unit_price - v_expected_base_price) > 0.01 THEN
                    RAISE EXCEPTION 'Pricing Violation: Base unit price ₹% does not match catalog selling price ₹%',
                        v_unit_price, v_expected_base_price USING ERRCODE = '23514';
                END IF;
            END IF;

            v_realized_unit_price := ROUND((v_total / NULLIF(v_quantity, 0))::numeric, 2);

            v_cost_price := COALESCE(inv_row.cost_price, 0);
            v_cost_price_in_sale_unit := ROUND(
                (v_cost_price * (v_expected_unit_factor / NULLIF(inv_row.stock_unit_factor, 0)))::numeric,
                2
            );

            IF v_expected_base_price > 0 THEN
                v_effective_discount_percent := ROUND((((v_expected_base_price - v_realized_unit_price) / v_expected_base_price) * 100)::numeric, 2);
            ELSE
                v_effective_discount_percent := 0.00;
            END IF;

            IF v_realized_unit_price > 0 THEN
                v_margin_percent := ROUND((((v_realized_unit_price - v_cost_price_in_sale_unit) / v_realized_unit_price) * 100)::numeric, 2);
            ELSE
                v_margin_percent := -100.00;
            END IF;

            v_requires_override := false;
            IF policy_row IS NOT NULL THEN
                IF policy_row.max_manual_discount_percent > 0 AND v_effective_discount_percent > policy_row.max_manual_discount_percent THEN
                    v_requires_override := true;
                END IF;
                IF policy_row.enforce_cost_price_floor AND v_cost_price_in_sale_unit > 0 AND v_realized_unit_price < v_cost_price_in_sale_unit THEN
                    v_requires_override := true;
                END IF;
                IF policy_row.min_margin_percent > 0 AND v_margin_percent < policy_row.min_margin_percent THEN
                    v_requires_override := true;
                END IF;
            ELSE
                IF v_effective_discount_percent > 0 OR v_realized_unit_price < v_expected_base_price THEN
                    v_requires_override := true;
                END IF;
            END IF;

            IF v_applied_price_type = 'manual_override' OR v_requires_override THEN
                IF NOT v_is_privileged THEN
                    IF v_applied_price_type = 'manual_override' AND (policy_row IS NOT NULL AND policy_row.allow_cashier_override) AND NOT v_requires_override THEN
                        IF v_override_reason IS NULL OR length(v_override_reason) < 5 THEN
                            RAISE EXCEPTION 'Pricing Violation: Manual override requires a valid reason (minimum 5 characters)'
                                USING ERRCODE = '23514';
                        END IF;

                        IF v_override_by IS NOT NULL THEN
                            IF v_caller_id IS NOT NULL AND v_override_by IS DISTINCT FROM v_caller_id THEN
                                RAISE EXCEPTION 'Security Violation: Forged override_by (%) does not match caller (%)',
                                    v_override_by, v_caller_id USING ERRCODE = '42501';
                            ELSIF v_caller_id IS NULL AND v_override_by IS DISTINCT FROM v_created_by THEN
                                RAISE EXCEPTION 'Security Violation: Forged override_by (%) does not match verified service actor (%)',
                                    v_override_by, v_created_by USING ERRCODE = '42501';
                            END IF;
                        END IF;

                        v_override_by := COALESCE(v_caller_id, v_created_by);
                    ELSE
                        RAISE EXCEPTION 'Pricing Violation: Manager override authorization required for line item "%" (discount: % percent, margin: % percent, realized price: ₹%)',
                            v_product_name, v_effective_discount_percent, v_margin_percent, v_realized_unit_price
                            USING ERRCODE = '23514';
                    END IF;
                ELSE
                    IF v_override_reason IS NULL OR length(v_override_reason) < 5 THEN
                        RAISE EXCEPTION 'Pricing Violation: Manager override requires a valid reason (minimum 5 characters)'
                            USING ERRCODE = '23514';
                    END IF;

                    v_applied_price_type := 'manual_override';

                    IF v_override_by IS NOT NULL THEN
                        IF v_caller_id IS NOT NULL AND v_override_by IS DISTINCT FROM v_caller_id THEN
                            RAISE EXCEPTION 'Security Violation: Forged override_by (%) does not match caller (%)',
                                v_override_by, v_caller_id USING ERRCODE = '42501';
                        ELSIF v_caller_id IS NULL AND v_override_by IS DISTINCT FROM v_created_by THEN
                            RAISE EXCEPTION 'Security Violation: Forged override_by (%) does not match acting user (%)',
                                v_override_by, v_created_by USING ERRCODE = '42501';
                        END IF;
                    END IF;

                    v_override_by := COALESCE(v_caller_id, v_created_by);
                END IF;
            ELSE
                v_override_reason := NULL;
                v_override_by := NULL;
            END IF;

            IF v_expected_ver IS NOT NULL AND inv_row.quantity_version <> v_expected_ver THEN
                RAISE EXCEPTION 'Concurrency conflict: expected version %, found % for item %',
                    v_expected_ver, inv_row.quantity_version, v_inv_item_id USING ERRCODE = '40001';
            END IF;

            IF inv_row.current_stock_base < v_quantity_base THEN
                RAISE EXCEPTION 'Insufficient stock for item %: available % base units, requested %',
                    inv_row.name, inv_row.current_stock_base, v_quantity_base USING ERRCODE = '23514';
            END IF;

            UPDATE public.inventory_items
            SET current_stock_base = current_stock_base - v_quantity_base,
                quantity_version = quantity_version + 1,
                updated_at = now()
            WHERE id = v_inv_item_id
              AND store_id = p_store_id
            RETURNING current_stock_base INTO v_new_stock_base;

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
            IF v_quantity <= 0 OR v_unit_factor <= 0 OR v_stock_unit_factor <= 0 THEN
                RAISE EXCEPTION 'Conversion factors and quantities must be strictly positive' USING ERRCODE = '23514';
            END IF;

            IF v_sale_unit_factor IS NOT NULL AND v_sale_unit_factor <= 0 THEN
                RAISE EXCEPTION 'Sale unit factor must be strictly positive' USING ERRCODE = '23514';
            END IF;

            IF v_unit IN ('pack', 'box', 'bag', 'pouch', 'cup', 'bottle') THEN
                RAISE EXCEPTION 'Dimension Violation: Package unit "%" requires a catalog-backed inventory item and cannot be used for unlinked custom items',
                    v_unit USING ERRCODE = '23514';
            END IF;

            IF v_base_unit = 'g' THEN
                IF v_unit IN ('kg', 'KG', 'kilogram') THEN
                    v_expected_unit_factor := 1000.0;
                ELSIF v_unit IN ('g', 'gm', 'gram') THEN
                    v_expected_unit_factor := 1.0;
                ELSE
                    RAISE EXCEPTION 'Dimension Violation: Incompatible unit "%" for base unit "%"', v_unit, v_base_unit USING ERRCODE = '23514';
                END IF;
            ELSIF v_base_unit = 'ml' THEN
                IF v_unit IN ('l', 'L', 'liter', 'litre') THEN
                    v_expected_unit_factor := 1000.0;
                ELSIF v_unit IN ('ml', 'ML', 'milliliter') THEN
                    v_expected_unit_factor := 1.0;
                ELSE
                    RAISE EXCEPTION 'Dimension Violation: Incompatible unit "%" for base unit "%"', v_unit, v_base_unit USING ERRCODE = '23514';
                END IF;
            ELSIF v_base_unit = 'pcs' THEN
                IF v_unit IN ('pcs', 'piece', 'pieces') THEN
                    v_expected_unit_factor := 1.0;
                ELSE
                    RAISE EXCEPTION 'Dimension Violation: Incompatible unit "%" for base unit "%"', v_unit, v_base_unit USING ERRCODE = '23514';
                END IF;
            ELSE
                RAISE EXCEPTION 'Invalid base unit: %', v_base_unit USING ERRCODE = '23514';
            END IF;

            IF ABS(v_unit_factor - v_expected_unit_factor) > 0.000001 THEN
                RAISE EXCEPTION 'Conversion Violation: Forged or invalid unit factor for unit "%" on custom item (expected %, received %)',
                    v_unit, v_expected_unit_factor, v_unit_factor USING ERRCODE = '23514';
            END IF;

            v_quantity_base := ROUND((v_quantity * v_expected_unit_factor)::numeric, 3);
            v_stock_delta := 0;
            v_sale_unit := COALESCE(v_sale_unit, v_unit);
            v_sale_unit_factor := COALESCE(v_sale_unit_factor, v_expected_unit_factor, 1);
            v_original_price := v_unit_price;
            v_margin_percent := NULL;

            IF v_applied_price_type = 'manual_override' THEN
                IF v_override_reason IS NULL OR length(v_override_reason) < 5 THEN
                    RAISE EXCEPTION 'Pricing Violation: Manual override requires a valid reason (minimum 5 characters)'
                        USING ERRCODE = '23514';
                END IF;

                IF NOT v_is_privileged AND (policy_row IS NULL OR NOT policy_row.allow_cashier_override) THEN
                    RAISE EXCEPTION 'Pricing Violation: Cashiers are not permitted to manually override prices without manager authorization (pricing policy missing or cashier override disabled)'
                        USING ERRCODE = '42501';
                END IF;

                IF v_override_by IS NOT NULL THEN
                    IF v_caller_id IS NOT NULL AND v_override_by IS DISTINCT FROM v_caller_id THEN
                        RAISE EXCEPTION 'Security Violation: Forged override_by (%) does not match caller (%)',
                            v_override_by, v_caller_id USING ERRCODE = '42501';
                    ELSIF v_caller_id IS NULL AND v_override_by IS DISTINCT FROM v_created_by THEN
                        RAISE EXCEPTION 'Security Violation: Forged override_by (%) does not match acting user (%)',
                            v_override_by, v_created_by USING ERRCODE = '42501';
                    END IF;
                END IF;

                v_override_by := COALESCE(v_caller_id, v_created_by);
            ELSE
                v_override_reason := NULL;
                v_override_by := NULL;
            END IF;
        END IF;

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
            margin_percent,
            tier_name,
            tier_snapshot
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
            v_margin_percent,
            v_tier_name,
            v_tier_snapshot
        );

        v_calculated_total := v_calculated_total + v_total;
    END LOOP;

    IF ABS(v_calculated_total - v_total_amount) > 0.01 THEN
        RAISE EXCEPTION 'Math Violation: Header total (₹%) does not match sum of items (₹%)',
            v_total_amount, v_calculated_total USING ERRCODE = '23514';
    END IF;

    RETURN jsonb_build_object(
        'status', 'success',
        'sale_id', p_sale_id,
        'sale_number', p_sale_number,
        'total_amount', v_calculated_total,
        'offline_ticket_id', v_offline_ticket_id,
        'message', 'Sale recorded successfully'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ, JSONB) TO authenticated, service_role;

COMMIT;
