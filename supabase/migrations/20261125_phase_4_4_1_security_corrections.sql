-- ============================================================================
-- 20261125_phase_4_4_1_security_corrections.sql
--
-- KiranaAssist — Phase 4.4.1 Security Remediation & Corrections
--
-- ADDITIVE migration. Does NOT modify, rename, or delete the accepted
-- Phase 4.4 migration (20261124_phase_4_4_security_hardening.sql).
--
-- Remediations:
--   A. Offline authorization ticket security:
--      - Remove insecure CURRENT_USER='anon' fallback.
--      - Require verified Supabase identity (auth.uid(), auth.role()).
--      - Reject service-role ticket issuance without authenticated identity.
--      - Enforce device_id binding and signature verification on redemption.
--      - Revoke all privileges (including SELECT) on offline_authorization_tickets
--        from authenticated and anon.
--      - Return ticket credentials ONLY through the authorized issuance RPC.
--
--   B. Pricing override authorization:
--      - Derive privileged roles from trusted database membership.
--      - Never trust client-supplied override_by as proof of authorization.
--      - Compare override actor against verified authenticated caller.
--      - Enforce the same override rules for custom/unlinked items.
--      - Reject forged client override_by in both authenticated and service-role paths.
--
--   C/F. Sale cancellation security, immutability, and idempotency:
--      - Restrict cancellation to authenticated store owners and managers.
--      - Dedicated private.cancellation_idempotency table.
--      - Enforce idempotency key binding to a specific sale (reject key reuse).
--      - Prevent cancellation provenance (cancelled_at, cancelled_by, cancel_reason)
--        from being modified after cancellation.
--      - Fail explicitly (code 02000) when inventory items are missing during stock restoration.
--      - Ensure repeated cancellations do not restore stock more than once.
--
--   E. Direct-table RLS and privilege boundaries:
--      - Enable and FORCE ROW LEVEL SECURITY on sensitive tables.
--      - Revoke direct access to ticket credentials.
--      - Ensure cross-store reads are denied by RLS.
--
--   G. Unit conversion and package-size integrity:
--      - Reject unlinked custom package units (pack, box, bag, pouch, cup, bottle).
--      - Use catalog-backed package information for package conversions.
--      - Never trust client-supplied package contents or pack_size_base.
--      - Validate stock units and sale units independently.
--
-- Architectural Documentation:
--   - Device-ID binding: Logical device binding only; not hardware attestation.
--   - Constant-time comparison: PL/pgSQL XOR loop reduces timing variance but
--     does not provide formally verified constant-time execution in PL/pgSQL runtime.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. SCHEMAS & PRIVATE IDEMPOTENCY FOUNDATION
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS private;

-- 1.1 Private cancellation idempotency store
CREATE TABLE IF NOT EXISTS private.cancellation_idempotency (
    idempotency_key UUID PRIMARY KEY,
    sale_id UUID NOT NULL,
    result JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.cancellation_idempotency FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. OFFLINE AUTHORIZATION TICKET ISSUANCE (FINDING A)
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
    v_ticket_id UUID;
    v_nonce TEXT;
    v_valid_from TIMESTAMPTZ;
    v_valid_until TIMESTAMPTZ;
    v_signature TEXT;
    v_scope TEXT;
BEGIN
    -- 1. Identity Verification: Require verified Supabase authenticated identity
    v_caller_id := auth.uid();

    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Security Violation: Authenticated identity required to issue offline tickets'
            USING ERRCODE = '42501';
    END IF;

    -- If auth.role() exists in environment, verify it is 'authenticated'
    BEGIN
        IF auth.role() IS NOT NULL AND auth.role() <> 'authenticated' THEN
            RAISE EXCEPTION 'Security Violation: Only authenticated users can issue offline tickets'
                USING ERRCODE = '42501';
        END IF;
    EXCEPTION WHEN undefined_function THEN
        -- auth.role() function not present in local test harness
        NULL;
    END;

    -- 2. Derive privileged role from database membership, not client input
    IF NOT (
        private.is_store_owner(p_store_id)
        OR private.has_store_role(p_store_id, ARRAY['owner', 'manager']::TEXT[])
    ) THEN
        RAISE EXCEPTION 'Security Violation: Only store owners and managers can issue offline authorization tickets'
            USING ERRCODE = '42501';
    END IF;

    -- 3. Validate device_id and validity_hours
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
    v_valid_from := now();
    v_valid_until := v_valid_from + (p_validity_hours || ' hours')::interval;

    -- 4. Generate cryptographically secure ticket nonce using CSPRNG
    v_nonce := 'tkt_' || encode(sha256(concat(
        p_store_id::text, ':',
        trim(p_device_id), ':',
        gen_random_uuid()::text, ':',
        clock_timestamp()::text
    )::bytea), 'hex');
    v_ticket_id := gen_random_uuid();

    -- 5. Standard HMAC-SHA256 signature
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

REVOKE ALL ON FUNCTION public.issue_offline_authorization_ticket(UUID, TEXT, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_offline_authorization_ticket(UUID, TEXT, INTEGER, TEXT) TO authenticated, service_role;

-- ============================================================================
-- 3. AUDITED SALE CANCELLATION & PROVENANCE IMMUTABILITY (FINDINGS E, F)
-- ============================================================================

-- 3.1 Strengthened Sales Header Immutability Trigger
CREATE OR REPLACE FUNCTION public.prevent_sale_header_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    -- Financial and transactional provenance columns are strictly immutable
    IF (OLD.id IS DISTINCT FROM NEW.id) OR
       (OLD.store_id IS DISTINCT FROM NEW.store_id) OR
       (OLD.sale_number IS DISTINCT FROM NEW.sale_number) OR
       (OLD.total_amount IS DISTINCT FROM NEW.total_amount) OR
       (OLD.payment_method IS DISTINCT FROM NEW.payment_method) OR
       (OLD.idempotency_key IS DISTINCT FROM NEW.idempotency_key) OR
       (OLD.created_by IS DISTINCT FROM NEW.created_by) OR
       (OLD.created_at IS DISTINCT FROM NEW.created_at) THEN
        RAISE EXCEPTION
            'Historical sales headers are immutable and cannot be modified directly (sale %)',
            OLD.id
            USING ERRCODE = '23514';
    END IF;

    -- State transition validation: once cancelled, cannot be reinstated
    IF OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN
        RAISE EXCEPTION 'Cannot reinstate a cancelled sale (sale %)', OLD.id
            USING ERRCODE = '23514';
    END IF;

    -- Cancellation provenance immutability: once cancelled, audit metadata cannot be tampered with
    IF OLD.status = 'cancelled' THEN
        IF (OLD.cancelled_at IS DISTINCT FROM NEW.cancelled_at) OR
           (OLD.cancelled_by IS DISTINCT FROM NEW.cancelled_by) OR
           (OLD.cancel_reason IS DISTINCT FROM NEW.cancel_reason) THEN
            RAISE EXCEPTION 'Cancellation audit provenance is immutable and cannot be modified (sale %)',
                OLD.id
                USING ERRCODE = '23514';
        END IF;
    END IF;

    -- Cancellation audit fields must be populated on transition to 'cancelled'
    IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
        IF NEW.cancelled_at IS NULL OR NEW.cancelled_by IS NULL OR NEW.cancel_reason IS NULL OR length(trim(NEW.cancel_reason)) < 5 THEN
            RAISE EXCEPTION 'Sale cancellation requires valid audit metadata (cancelled_at, cancelled_by, and reason >= 5 chars)'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_sale_header_modification ON public.sales;
CREATE TRIGGER trg_prevent_sale_header_modification
    BEFORE UPDATE ON public.sales
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_sale_header_modification();

-- 3.2 Audited Atomic Sale Cancellation RPC (Finding F)
CREATE OR REPLACE FUNCTION public.cancel_sale_atomic(
    p_store_id UUID,
    p_sale_id UUID,
    p_reason TEXT,
    p_idempotency_key UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_sale RECORD;
    v_item RECORD;
    v_inv_row RECORD;
    v_new_stock_base NUMERIC(12, 3);
    v_restored_stock_delta NUMERIC(12, 3);
    v_trimmed_reason TEXT;
    v_result JSONB;
    v_existing_idem RECORD;
    v_missing_items TEXT[];
BEGIN
    -- 1. Authorization: verified Supabase identity required
    v_caller_id := auth.uid();

    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Security Violation: Authenticated identity required to cancel sales'
            USING ERRCODE = '42501';
    END IF;

    -- Derive authorization from database membership
    IF NOT (
        private.is_store_owner(p_store_id)
        OR private.has_store_role(p_store_id, ARRAY['owner', 'manager']::TEXT[])
    ) THEN
        RAISE EXCEPTION 'Security Violation: Only store owners and managers can cancel sales'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Reason validation
    v_trimmed_reason := trim(COALESCE(p_reason, ''));
    IF length(v_trimmed_reason) < 5 THEN
        RAISE EXCEPTION 'Cancellation requires a valid reason (minimum 5 characters)'
            USING ERRCODE = '23514';
    END IF;

    -- 3. Idempotency key validation (if provided)
    IF p_idempotency_key IS NOT NULL THEN
        SELECT * INTO v_existing_idem
        FROM private.cancellation_idempotency
        WHERE idempotency_key = p_idempotency_key;

        IF FOUND THEN
            -- Key exists: verify it was bound to the exact same sale
            IF v_existing_idem.sale_id IS DISTINCT FROM p_sale_id THEN
                RAISE EXCEPTION 'Idempotency Conflict: Key % was used for a different sale (%)',
                    p_idempotency_key, v_existing_idem.sale_id
                    USING ERRCODE = '23505';
            END IF;
            -- Return stored result for legitimate repeated request
            RETURN v_existing_idem.result;
        END IF;
    END IF;

    -- 4. Lock and retrieve the target sale
    SELECT * INTO v_sale
    FROM public.sales
    WHERE id = p_sale_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Sale % not found', p_sale_id USING ERRCODE = '02000';
    END IF;

    IF v_sale.store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: Sale % belongs to another store', p_sale_id
            USING ERRCODE = '42501';
    END IF;

    -- 5. Idempotent check: already cancelled
    IF v_sale.status = 'cancelled' THEN
        v_result := jsonb_build_object(
            'status', 'already_cancelled',
            'sale_id', p_sale_id,
            'sale_number', v_sale.sale_number,
            'cancelled_at', v_sale.cancelled_at,
            'cancelled_by', v_sale.cancelled_by,
            'message', 'Sale has already been cancelled'
        );

        -- Record idempotency entry if key provided
        IF p_idempotency_key IS NOT NULL THEN
            INSERT INTO private.cancellation_idempotency (idempotency_key, sale_id, result)
            VALUES (p_idempotency_key, p_sale_id, v_result)
            ON CONFLICT (idempotency_key) DO NOTHING;
        END IF;

        RETURN v_result;
    END IF;

    -- 6. Initialize missing items tracker
    v_missing_items := ARRAY[]::TEXT[];

    -- 7. Deterministic row-lock ordering and stock restitution for inventory items
    FOR v_item IN
        SELECT si.*
        FROM public.sale_items si
        WHERE si.sale_id = p_sale_id
          AND si.inventory_item_id IS NOT NULL
        ORDER BY si.inventory_item_id ASC
    LOOP
        -- Lock item
        SELECT * INTO v_inv_row
        FROM public.inventory_items
        WHERE id = v_item.inventory_item_id
        FOR UPDATE;

        IF NOT FOUND THEN
            v_missing_items := array_append(v_missing_items,
                v_item.inventory_item_id::text || ' (' || COALESCE(v_item.product_name, 'unknown') || ')');
            CONTINUE;
        END IF;

        UPDATE public.inventory_items
        SET current_stock_base = current_stock_base + v_item.quantity_base,
            quantity_version = quantity_version + 1,
            updated_at = now()
        WHERE id = v_item.inventory_item_id
        RETURNING current_stock_base INTO v_new_stock_base;

        v_restored_stock_delta := ROUND((v_item.quantity_base / NULLIF(v_item.stock_unit_factor, 0))::numeric, 3);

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
            v_item.inventory_item_id,
            'cancellation',
            v_restored_stock_delta,
            v_item.quantity_base,
            v_item.unit,
            v_item.unit_factor,
            v_item.base_unit,
            v_item.stock_unit,
            v_item.stock_unit_factor,
            v_new_stock_base,
            'sale_cancellation',
            p_sale_id,
            'Compensating reversal for cancelled sale ' || v_sale.sale_number || ': ' || v_trimmed_reason,
            v_caller_id,
            now()
        );
    END LOOP;

    -- 8. Fail explicitly if any inventory items were missing during restoration
    IF array_length(v_missing_items, 1) > 0 THEN
        RAISE EXCEPTION 'Cancellation incomplete: inventory items missing during stock restoration: %',
            array_to_string(v_missing_items, ', ')
            USING ERRCODE = '02000';
    END IF;

    -- 9. Mark the sale record as cancelled
    UPDATE public.sales
    SET status = 'cancelled',
        cancelled_at = now(),
        cancelled_by = v_caller_id,
        cancel_reason = v_trimmed_reason
    WHERE id = p_sale_id;

    v_result := jsonb_build_object(
        'status', 'cancelled',
        'sale_id', p_sale_id,
        'sale_number', v_sale.sale_number,
        'cancelled_at', now(),
        'cancelled_by', v_caller_id,
        'reason', v_trimmed_reason
    );

    -- 10. Store idempotency record if key provided
    IF p_idempotency_key IS NOT NULL THEN
        INSERT INTO private.cancellation_idempotency (idempotency_key, sale_id, result)
        VALUES (p_idempotency_key, p_sale_id, v_result)
        ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_sale_atomic(UUID, UUID, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_sale_atomic(UUID, UUID, TEXT, UUID) TO authenticated, service_role;

-- ============================================================================
-- 4. POST SALE ATOMIC (CORRECTIONS FOR A, B, G)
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
BEGIN
    -- 0. Identity & Role Verification (Finding A, B)
    v_caller_id := auth.uid();
    IF v_caller_id IS NOT NULL THEN
        -- Authenticated user: verify store membership
        IF NOT (
            private.is_store_owner(p_store_id)
            OR private.has_store_role(p_store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
        ) THEN
            RAISE EXCEPTION 'Security Violation: User % is not authorized to post sales for store %',
                v_caller_id, p_store_id USING ERRCODE = '42501';
        END IF;
        v_created_by := v_caller_id;

        -- Reject identity mismatch: client-supplied actor must match authenticated caller
        IF p_created_by IS NOT NULL AND p_created_by IS DISTINCT FROM v_caller_id THEN
            RAISE EXCEPTION 'Security Violation: Supplied actor (%) does not match authenticated identity (%)',
                p_created_by, v_caller_id USING ERRCODE = '42501';
        END IF;
    ELSE
        -- Non-authenticated or service-role path
        -- Reject anonymous calls
        IF CURRENT_USER = 'anon' THEN
            RAISE EXCEPTION 'Security Violation: Anonymous users cannot post sales' USING ERRCODE = '42501';
        END IF;

        -- Trusted service-role execution: require a valid actor mapping to a store member
        IF p_created_by IS NULL THEN
            RAISE EXCEPTION 'Security Violation: Service-role sale posting requires a valid actor (p_created_by)'
                USING ERRCODE = '42501';
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM public.store_members
            WHERE store_id = p_store_id AND user_id = p_created_by
        ) AND NOT EXISTS (
            SELECT 1 FROM public.stores
            WHERE id = p_store_id AND owner_id = p_created_by
        ) THEN
            RAISE EXCEPTION 'Security Violation: Supplied actor % is not a member of store %',
                p_created_by, p_store_id USING ERRCODE = '42501';
        END IF;

        v_created_by := p_created_by;
    END IF;

    -- Privileged role check (owner or manager) derived from database membership
    IF v_caller_id IS NOT NULL THEN
        v_is_privileged := (
            private.is_store_owner(p_store_id)
            OR private.has_store_role(p_store_id, ARRAY['owner', 'manager']::TEXT[])
        );
    ELSE
        -- Service-role path: derive privilege from the supplied actor's verified DB membership
        v_is_privileged := (
            EXISTS (SELECT 1 FROM public.stores WHERE id = p_store_id AND owner_id = v_created_by)
            OR EXISTS (
                SELECT 1 FROM public.store_members
                WHERE store_id = p_store_id AND user_id = v_created_by
                  AND role IN ('owner', 'manager')
            )
        );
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

    -- Cross-store collisions raise 42501 with zero financial disclosure
    IF v_sale_id_found IS NOT NULL AND v_sale_store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: Sale ID belongs to another store' USING ERRCODE = '42501';
    END IF;

    IF v_key_sale_id IS NOT NULL AND v_key_store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: Idempotency key belongs to another store' USING ERRCODE = '42501';
    END IF;

    -- Idempotent return if already processed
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

    -- 5. Offline Ticket Verification (Finding A: Device-Binding & Signature Verification)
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

        -- Device-ID logical binding verification (Note: logical binding, not hardware attestation)
        IF v_ticket_device_id IS DISTINCT FROM tkt_row.device_id THEN
            RAISE EXCEPTION 'Offline Ticket Violation: Device ID mismatch (expected %, received %)',
                tkt_row.device_id, v_ticket_device_id USING ERRCODE = '42501';
        END IF;

        -- Authoritative signature verification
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

    -- Calculate exact total amount across line items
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

        -- Atomically consume offline authorization ticket after sales header is inserted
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
        -- Re-resolve on concurrency race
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

        RAISE;
    END;

    -- 7. Deterministic Inventory Row-Lock Ordering
    FOR inv_row IN
        SELECT id
        FROM public.inventory_items
        WHERE id IN (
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

        -- Basic Validations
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

        -- Mathematical line total verification: quantity * unit_price - discount = total
        v_expected_line_total := ROUND((v_quantity * v_unit_price) - v_discount, 2);
        IF ABS(v_total - v_expected_line_total) > 0.01 THEN
            RAISE EXCEPTION 'Math Violation: Line total ₹% does not match quantity (%) * unit_price (₹%) - discount (₹%) = ₹%',
                v_total, v_quantity, v_unit_price, v_discount, v_expected_line_total USING ERRCODE = '23514';
        END IF;

        IF v_inv_item_id IS NOT NULL THEN
            SELECT * INTO inv_row
            FROM public.inventory_items
            WHERE id = v_inv_item_id;

            IF inv_row IS NULL THEN
                RAISE EXCEPTION 'Inventory item % not found', v_inv_item_id USING ERRCODE = '02000';
            END IF;

            IF inv_row.store_id IS DISTINCT FROM p_store_id THEN
                RAISE EXCEPTION 'Security Violation: Inventory item % belongs to another store', v_inv_item_id
                    USING ERRCODE = '42501';
            END IF;

            -- 8.1 Base Unit, Stock Unit, and Sale Unit Validation (Finding G)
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

            -- 8.2 Strict Conversion Factor Resolution (Finding G)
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
                -- Catalog-backed package size only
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

            -- 8.3 Reference Base Price Derivation
            v_expected_base_price := ROUND(
                (inv_row.selling_price * (v_expected_unit_factor / NULLIF(COALESCE(inv_row.sale_unit_factor, inv_row.stock_unit_factor, 1), 0)))::numeric,
                2
            );
            v_original_price := v_expected_base_price;

            -- 8.4 Tier Validation & Serialization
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

            -- 8.5 Catalog Base Price Validation
            IF v_applied_price_type = 'base' THEN
                IF ABS(v_unit_price - v_expected_base_price) > 0.01 THEN
                    RAISE EXCEPTION 'Pricing Violation: Base unit price ₹% does not match catalog selling price ₹%',
                        v_unit_price, v_expected_base_price USING ERRCODE = '23514';
                END IF;
            END IF;

            -- 8.6 Realized Price & Margin Calculations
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

            -- 8.7 Determine if an override condition exists (Finding B)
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
            END IF;

            -- Enforce override integrity
            IF v_applied_price_type = 'manual_override' OR v_requires_override THEN
                IF NOT v_is_privileged THEN
                    -- Cashier check
                    IF v_applied_price_type = 'manual_override' AND (policy_row IS NOT NULL AND policy_row.allow_cashier_override) AND NOT v_requires_override THEN
                        -- Cashier manual override within policy limits
                        IF v_override_reason IS NULL OR length(v_override_reason) < 5 THEN
                            RAISE EXCEPTION 'Pricing Violation: Manual override requires a valid reason (minimum 5 characters)'
                                USING ERRCODE = '23514';
                        END IF;

                        -- Reject forged client override_by for cashiers too
                        IF v_override_by IS NOT NULL AND v_caller_id IS NOT NULL AND v_override_by IS DISTINCT FROM v_caller_id THEN
                            RAISE EXCEPTION 'Security Violation: Forged override_by (%) does not match caller (%)',
                                v_override_by, v_caller_id USING ERRCODE = '42501';
                        END IF;

                        v_override_by := COALESCE(v_caller_id, v_created_by);
                    ELSE
                        RAISE EXCEPTION 'Pricing Violation: Manager override authorization required for line item "%" (discount: % percent, margin: % percent, realized price: ₹%)',
                            v_product_name, v_effective_discount_percent, v_margin_percent, v_realized_unit_price
                            USING ERRCODE = '23514';
                    END IF;
                ELSE
                    -- Privileged manager/owner override
                    IF v_override_reason IS NULL OR length(v_override_reason) < 5 THEN
                        RAISE EXCEPTION 'Pricing Violation: Manager override requires a valid reason (minimum 5 characters)'
                            USING ERRCODE = '23514';
                    END IF;

                    -- Automatically reclassify applied_price_type to 'manual_override'
                    v_applied_price_type := 'manual_override';

                    -- Reject forged client override_by for authenticated users
                    IF v_override_by IS NOT NULL AND v_caller_id IS NOT NULL AND v_override_by IS DISTINCT FROM v_caller_id THEN
                        RAISE EXCEPTION 'Security Violation: Forged override_by (%) does not match caller (%)',
                            v_override_by, v_caller_id USING ERRCODE = '42501';
                    END IF;

                    -- Reject forged override_by for service-role path too
                    IF v_override_by IS NOT NULL AND v_caller_id IS NULL AND v_created_by IS NOT NULL AND v_override_by IS DISTINCT FROM v_created_by THEN
                        RAISE EXCEPTION 'Security Violation: Forged override_by (%) does not match acting user (%)',
                            v_override_by, v_created_by USING ERRCODE = '42501';
                    END IF;

                    v_override_by := COALESCE(v_caller_id, v_created_by);
                END IF;
            ELSE
                -- Clean stray override metadata when no override condition exists
                v_override_reason := NULL;
                v_override_by := NULL;
            END IF;

            -- 8.8 Optimistic Concurrency Check
            IF v_expected_ver IS NOT NULL AND inv_row.quantity_version <> v_expected_ver THEN
                RAISE EXCEPTION 'Concurrency conflict: expected version %, found % for item %',
                    v_expected_ver, inv_row.quantity_version, v_inv_item_id USING ERRCODE = '40001';
            END IF;

            -- 8.9 Stock Deduction & Ledger Entry
            IF inv_row.current_stock_base < v_quantity_base THEN
                RAISE EXCEPTION 'Insufficient stock for item %: available % base units, requested %',
                    inv_row.name, inv_row.current_stock_base, v_quantity_base USING ERRCODE = '23514';
            END IF;

            UPDATE public.inventory_items
            SET current_stock_base = current_stock_base - v_quantity_base,
                quantity_version = quantity_version + 1,
                updated_at = now()
            WHERE id = v_inv_item_id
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
            -- Custom / unlinked item validations (Finding G)
            IF v_quantity <= 0 OR v_unit_factor <= 0 OR v_stock_unit_factor <= 0 THEN
                RAISE EXCEPTION 'Conversion factors and quantities must be strictly positive' USING ERRCODE = '23514';
            END IF;

            IF v_sale_unit_factor IS NOT NULL AND v_sale_unit_factor <= 0 THEN
                RAISE EXCEPTION 'Sale unit factor must be strictly positive' USING ERRCODE = '23514';
            END IF;

            -- Reject package units on custom unlinked items (Finding G.9)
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

            -- Override validation for custom item (Finding B.5)
            IF v_applied_price_type = 'manual_override' THEN
                IF v_override_reason IS NULL OR length(v_override_reason) < 5 THEN
                    RAISE EXCEPTION 'Pricing Violation: Manual override requires a valid reason (minimum 5 characters)'
                        USING ERRCODE = '23514';
                END IF;

                IF NOT v_is_privileged AND policy_row IS NOT NULL AND NOT policy_row.allow_cashier_override THEN
                    RAISE EXCEPTION 'Pricing Violation: Cashiers are not permitted to manually override prices without manager authorization'
                        USING ERRCODE = '42501';
                END IF;

                -- Reject forged override_by for custom items too
                IF v_override_by IS NOT NULL AND v_caller_id IS NOT NULL AND v_override_by IS DISTINCT FROM v_caller_id THEN
                    RAISE EXCEPTION 'Security Violation: Forged override_by (%) does not match caller (%)',
                        v_override_by, v_caller_id USING ERRCODE = '42501';
                END IF;

                IF v_override_by IS NOT NULL AND v_caller_id IS NULL AND v_created_by IS NOT NULL AND v_override_by IS DISTINCT FROM v_created_by THEN
                    RAISE EXCEPTION 'Security Violation: Forged override_by (%) does not match acting user (%)',
                        v_override_by, v_created_by USING ERRCODE = '42501';
                END IF;

                v_override_by := COALESCE(v_caller_id, v_created_by);
            ELSE
                v_override_reason := NULL;
                v_override_by := NULL;
            END IF;
        END IF;

        -- Insert Immutable Sale Line Item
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

    -- 9. Mathematical verification between header total and processed items sum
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

-- ============================================================================
-- 5. RLS AND PRIVILEGE BOUNDARIES (FINDING E)
-- ============================================================================

-- 5.1 Enable and FORCE ROW LEVEL SECURITY on all sensitive tables
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offline_authorization_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sales FORCE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items FORCE ROW LEVEL SECURITY;
ALTER TABLE public.offline_authorization_tickets FORCE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements FORCE ROW LEVEL SECURITY;

-- 5.2 Remove unsafe direct ticket-reading policies (Finding A.13)
DROP POLICY IF EXISTS "offline_tickets_owner_manager" ON public.offline_authorization_tickets;
DROP POLICY IF EXISTS "offline_tickets_select" ON public.offline_authorization_tickets;

DO $$
DECLARE
    pol_rec RECORD;
BEGIN
    FOR pol_rec IN
        SELECT policyname FROM pg_policies
        WHERE tablename = 'offline_authorization_tickets'
          AND schemaname = 'public'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.offline_authorization_tickets', pol_rec.policyname);
    END LOOP;
END;
$$;

-- 5.3 Table Privilege Boundaries (Finding A.12, E.8)
-- Revoke ALL on offline_authorization_tickets from authenticated, anon, PUBLIC.
-- Credentials can ONLY be returned via the authorized issuance RPC.
REVOKE ALL ON TABLE public.offline_authorization_tickets FROM authenticated, anon, PUBLIC;

-- Revoke direct mutations on sales, sale_items, stock_movements
REVOKE ALL ON TABLE public.sales FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.sales FROM authenticated;
GRANT SELECT ON public.sales TO authenticated;

REVOKE ALL ON TABLE public.sale_items FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.sale_items FROM authenticated;
GRANT SELECT ON public.sale_items TO authenticated;

REVOKE ALL ON TABLE public.stock_movements FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.stock_movements FROM authenticated;
GRANT SELECT ON public.stock_movements TO authenticated;

-- Ensure RLS SELECT policies are present for tenant isolation
DROP POLICY IF EXISTS "sales_select_policy" ON public.sales;
CREATE POLICY "sales_select_policy" ON public.sales
    FOR SELECT TO authenticated
    USING (private.is_store_member(store_id));

DROP POLICY IF EXISTS "sale_items_select_policy" ON public.sale_items;
CREATE POLICY "sale_items_select_policy" ON public.sale_items
    FOR SELECT TO authenticated
    USING (private.is_store_member(store_id));

DROP POLICY IF EXISTS "stock_movements_select_policy" ON public.stock_movements;
CREATE POLICY "stock_movements_select_policy" ON public.stock_movements
    FOR SELECT TO authenticated
    USING (private.is_store_member(store_id));

-- Ensure private schema helpers remain accessible to authenticated
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_store_owner(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_store_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.has_store_role(UUID, TEXT[]) TO authenticated;

COMMIT;
