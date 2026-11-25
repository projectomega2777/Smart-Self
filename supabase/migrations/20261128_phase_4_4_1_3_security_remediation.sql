-- ============================================================================
-- 20261128_phase_4_4_1_3_security_remediation.sql
--
-- KiranaAssist — Phase 4.4.1.3 Complete Security Remediation
--
-- Additive corrective migration resolving all verified Phase 4.4.1.2 findings:
--   1. Remediation B (Cancellation Tenant Isolation):
--      - Explicitly validates sale_items.store_id = p_store_id and
--        inventory_items.store_id = p_store_id BEFORE acquiring FOR UPDATE row
--        locks or mutating inventory_items / stock_movements.
--      - Validates missing inventory references upfront before any mutations.
--   2. Remediation C (Idempotency & Transaction Isolation):
--      - Safely handles unique_violation under REPEATABLE READ / SERIALIZABLE
--        isolation when a concurrently committed idempotency row is invisible to
--        the current snapshot (raises SQLSTATE 40001 serialization_failure instead
--        of false 42501 cross-store error).
--      - Rejects 'pending' / incomplete idempotency states with 40001 instead of
--        returning pending JSON as success.
--      - Documents deterministic lock ordering across cancel_sale_atomic and
--        post_sale_atomic.
--   3. Remediation D (Service-Role Identity & Function Grants):
--      - cancel_sale_atomic and issue_offline_authorization_ticket: authenticated
--        users ONLY; REVOKE EXECUTE from PUBLIC, anon, service_role.
--      - post_sale_atomic: supports authenticated users AND verified service_role
--        with explicit store-member actor validation; removes unauthenticated
--        postgres/supabase_admin default fallback when JWT role is NULL.
--   4. Remediation E (RLS, Private Schema & Privilege Hardening):
--      - REVOKE USAGE ON SCHEMA private FROM PUBLIC, anon, authenticated.
--      - ENABLE and FORCE ROW LEVEL SECURITY on private.store_security_settings.
--      - REVOKE PUBLIC and anon EXECUTE on post_grn_receipt_atomic and
--        post_purchase_return_atomic.
--      - REVOKE PUBLIC and anon privileges on product_price_tiers,
--        store_pricing_policies, and all public/private tables; restore explicit
--        authenticated DML grants on pricing tables.
--      - Strengthen check_sale_item_store_consistency() to validate
--        inventory_items.store_id matches sale_items.store_id on insert/update.
--
-- Guardrails:
--   - Additive migration. Historical migrations and commits remain untouched.
--   - Strict search_path = '' on all SECURITY DEFINER & trigger functions.
--   - Do NOT apply to production without review and approval.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. SCHEMA, PRIVATE TABLE RLS, AND FUNCTION PRIVILEGE HARDENING (REMEDIATION E)
-- ============================================================================

-- 1.1 Revoke client access to private schema while preserving RLS helper execution
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO service_role;

-- 1.2 Enable and force RLS on private.store_security_settings
ALTER TABLE private.store_security_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.store_security_settings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.store_security_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.store_security_settings TO service_role;

-- 1.3 Protect internal crypto/secret helpers in private schema
DO $$
BEGIN
    IF to_regprocedure('private.hmac_sha256(bytea, bytea)') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION private.hmac_sha256(bytea, bytea) FROM PUBLIC, anon, authenticated;
    END IF;
    IF to_regprocedure('private.constant_time_equals(text, text)') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION private.constant_time_equals(text, text) FROM PUBLIC, anon, authenticated;
    END IF;
    IF to_regprocedure('private.get_or_create_signing_secret(uuid)') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION private.get_or_create_signing_secret(uuid) FROM PUBLIC, anon, authenticated;
    END IF;
    IF to_regprocedure('private.compute_ticket_signature(uuid, text, text, timestamptz, timestamptz, text)') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION private.compute_ticket_signature(uuid, text, text, timestamptz, timestamptz, text) FROM PUBLIC, anon, authenticated;
    END IF;

    -- RLS policy helpers: callable inside RLS expressions as authenticated,
    -- unreachable directly via SQL because schema private has no USAGE for authenticated.
    IF to_regprocedure('private.is_store_owner(uuid)') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION private.is_store_owner(uuid) FROM PUBLIC, anon;
        GRANT EXECUTE ON FUNCTION private.is_store_owner(uuid) TO authenticated;
    END IF;
    IF to_regprocedure('private.is_store_member(uuid)') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION private.is_store_member(uuid) FROM PUBLIC, anon;
        GRANT EXECUTE ON FUNCTION private.is_store_member(uuid) TO authenticated;
    END IF;
    IF to_regprocedure('private.has_store_role(uuid, text[])') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION private.has_store_role(uuid, text[]) FROM PUBLIC, anon;
        GRANT EXECUTE ON FUNCTION private.has_store_role(uuid, text[]) TO authenticated;
    END IF;
    IF to_regprocedure('private.member_current_email()') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION private.member_current_email() FROM PUBLIC, anon;
        GRANT EXECUTE ON FUNCTION private.member_current_email() TO authenticated;
    END IF;
END $$;

-- 1.4 Revoke PUBLIC and anon EXECUTE on procurement atomic RPCs
REVOKE ALL ON FUNCTION public.post_grn_receipt_atomic(UUID, UUID, UUID, TEXT, UUID, TEXT, JSONB, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.post_grn_receipt_atomic(UUID, UUID, UUID, TEXT, UUID, TEXT, JSONB, UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.post_purchase_return_atomic(UUID, UUID, UUID, UUID, TEXT, UUID, TEXT, JSONB, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.post_purchase_return_atomic(UUID, UUID, UUID, UUID, TEXT, UUID, TEXT, JSONB, UUID) TO authenticated, service_role;

-- 1.5 Explicit privilege cleanup across pricing tables and all public tables
REVOKE ALL ON TABLE public.product_price_tiers FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.product_price_tiers TO authenticated;
GRANT ALL ON TABLE public.product_price_tiers TO service_role;

REVOKE ALL ON TABLE public.store_pricing_policies FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.store_pricing_policies TO authenticated;
GRANT ALL ON TABLE public.store_pricing_policies TO service_role;

-- Ensure explicit WITH CHECK on store_pricing_policies modify policy
DROP POLICY IF EXISTS "pricing_policies_modify_policy" ON public.store_pricing_policies;
CREATE POLICY "pricing_policies_modify_policy" ON public.store_pricing_policies
    FOR ALL TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    )
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

-- Defense-in-depth: revoke any inherited PUBLIC/anon grants across remaining public tables
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'stores',
        'store_members',
        'store_invitations',
        'inventory_items',
        'suppliers',
        'purchase_orders',
        'purchase_order_items',
        'goods_received_notes',
        'grn_items',
        'purchase_invoices',
        'purchase_payments',
        'purchase_returns',
        'purchase_return_items',
        'sales',
        'sale_items',
        'stock_movements',
        'offline_authorization_tickets'
    ]
    LOOP
        IF to_regclass('public.' || tbl) IS NOT NULL THEN
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', tbl);
        END IF;
    END LOOP;
END $$;

-- ============================================================================
-- 2. STRENGTHEN SALE ITEM STORE CONSISTENCY TRIGGER (REMEDIATION B)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.check_sale_item_store_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    parent_store_id UUID;
    tier_store_id UUID;
    inv_store_id UUID;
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

    IF NEW.inventory_item_id IS NOT NULL THEN
        SELECT store_id INTO inv_store_id
        FROM public.inventory_items
        WHERE id = NEW.inventory_item_id;

        IF inv_store_id IS NOT NULL AND inv_store_id IS DISTINCT FROM NEW.store_id THEN
            RAISE EXCEPTION 'Security Violation: inventory item % belongs to store %, not %',
                NEW.inventory_item_id, inv_store_id, NEW.store_id USING ERRCODE = '42501';
        END IF;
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

-- ============================================================================
-- 3. HARDEN OFFLINE TICKET ISSUANCE IDENTITY & GRANTS (REMEDIATION D)
-- ============================================================================
-- Identity Contract:
--   * Authenticated users ONLY (authenticated role + non-null auth.uid()).
--   * service_role is NOT supported (no actor parameter; client interactive RPC).
--   * Anonymous, service_role, and unknown roles fail closed with 42501.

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
-- 4. REMEDIATED ATOMIC SALE CANCELLATION (REMEDIATIONS B, C, D)
-- ============================================================================
-- Identity Contract:
--   * Authenticated users ONLY (authenticated role + non-null auth.uid()).
--   * service_role is NOT supported (no actor parameter; interactive RPC).
--   * Anonymous, service_role, and unknown roles fail closed with 42501.
--
-- Deterministic Lock Ordering (matches post_sale_atomic):
--   1. private.cancellation_idempotency (PK insert on idempotency_key)
--   2. public.sales (FOR UPDATE on id = p_sale_id)
--   3. Non-locking tenant & existence pre-validation across sale_items and
--      referenced inventory_items (rejects cross-store / missing items BEFORE
--      acquiring any inventory FOR UPDATE locks or executing any mutations)
--   4. public.inventory_items (FOR UPDATE ordered by inventory_item_id ASC)
--
-- Isolation-Level Safety (READ COMMITTED, REPEATABLE READ, SERIALIZABLE):
--   * On unique_violation in private.cancellation_idempotency, if the
--     conflicting row is not visible in the current transaction snapshot
--     (NOT FOUND under REPEATABLE READ / SERIALIZABLE), raises SQLSTATE 40001
--     (serialization_failure) instead of misclassifying NULL as cross-store.
--   * Never returns 'pending' idempotency rows as a successful cancellation;
--     raises 40001 if a visible row is still 'pending'.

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
    v_jwt_role TEXT;
    v_sale RECORD;
    v_item RECORD;
    v_inv_row RECORD;
    v_cross_store_inv_id UUID;
    v_new_stock_base NUMERIC(12, 3);
    v_restored_stock_delta NUMERIC(12, 3);
    v_trimmed_reason TEXT;
    v_result JSONB;
    v_existing_idem RECORD;
    v_missing_items TEXT[];
BEGIN
    -- 1. Strict Authenticated Identity & Context Verification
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
        RAISE EXCEPTION 'Security Violation: Authenticated identity required to cancel sales'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Derive authorization strictly from database membership
    IF NOT (
        private.is_store_owner(p_store_id)
        OR private.has_store_role(p_store_id, ARRAY['owner', 'manager']::TEXT[])
    ) THEN
        RAISE EXCEPTION 'Security Violation: Only store owners and managers can cancel sales'
            USING ERRCODE = '42501';
    END IF;

    -- 3. Validate cancellation reason
    v_trimmed_reason := trim(COALESCE(p_reason, ''));
    IF length(v_trimmed_reason) < 5 THEN
        RAISE EXCEPTION 'Cancellation requires a valid reason (minimum 5 characters)'
            USING ERRCODE = '23514';
    END IF;

    -- 4. Atomically reserve idempotency key BEFORE ANY MUTATIONS
    IF p_idempotency_key IS NOT NULL THEN
        BEGIN
            INSERT INTO private.cancellation_idempotency (
                idempotency_key,
                sale_id,
                store_id,
                result,
                status,
                created_by,
                created_at
            ) VALUES (
                p_idempotency_key,
                p_sale_id,
                p_store_id,
                '{"status": "pending"}'::jsonb,
                'pending',
                v_caller_id,
                now()
            );
        EXCEPTION WHEN unique_violation THEN
            SELECT * INTO v_existing_idem
            FROM private.cancellation_idempotency
            WHERE idempotency_key = p_idempotency_key;

            -- Isolation safety: Under REPEATABLE READ / SERIALIZABLE, a concurrently
            -- committed row from another session is not visible in this snapshot.
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Serialization Failure: Concurrent cancellation idempotency conflict for key % is not visible in current transaction isolation snapshot; retry transaction',
                    p_idempotency_key
                    USING ERRCODE = '40001';
            END IF;

            -- Tenant Isolation: Reject cross-store key reuse without leaking sale details
            IF v_existing_idem.store_id IS DISTINCT FROM p_store_id THEN
                RAISE EXCEPTION 'Idempotency Conflict: Key % is invalid or belongs to another store',
                    p_idempotency_key
                    USING ERRCODE = '42501';
            END IF;

            -- Sale Binding: Reusing key across different sales within same store raises 23505
            IF v_existing_idem.sale_id IS DISTINCT FROM p_sale_id THEN
                RAISE EXCEPTION 'Idempotency Conflict: Key % was used for a different sale (%)',
                    p_idempotency_key, v_existing_idem.sale_id
                    USING ERRCODE = '23505';
            END IF;

            -- Never treat an incomplete 'pending' record as a completed cancellation
            IF v_existing_idem.status IS DISTINCT FROM 'completed' THEN
                RAISE EXCEPTION 'Concurrency Conflict: Cancellation idempotency key % is still in state "%"; retry transaction',
                    p_idempotency_key, v_existing_idem.status
                    USING ERRCODE = '40001';
            END IF;

            -- Legitimate repeated request for same sale: return stored cached result
            RETURN v_existing_idem.result;
        END;
    END IF;

    -- 5. Lock and retrieve the target sale row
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

    -- 6. Idempotent check: sale already cancelled (e.g. concurrent cancellation with different key)
    IF v_sale.status = 'cancelled' THEN
        v_result := jsonb_build_object(
            'status', 'already_cancelled',
            'sale_id', p_sale_id,
            'sale_number', v_sale.sale_number,
            'cancelled_at', v_sale.cancelled_at,
            'cancelled_by', v_sale.cancelled_by,
            'message', 'Sale has already been cancelled'
        );

        IF p_idempotency_key IS NOT NULL THEN
            UPDATE private.cancellation_idempotency
            SET result = v_result,
                status = 'completed'
            WHERE idempotency_key = p_idempotency_key;
        END IF;

        RETURN v_result;
    END IF;

    -- 7. Explicit Pre-Mutation Tenant & Integrity Validations (Remediation B)
    --    Must execute BEFORE acquiring any FOR UPDATE locks on public.inventory_items
    --    and BEFORE any inventory or ledger mutations.

    -- 7.1 Validate every sale_items row belongs to p_store_id
    IF EXISTS (
        SELECT 1
        FROM public.sale_items si
        WHERE si.sale_id = p_sale_id
          AND si.store_id IS DISTINCT FROM p_store_id
    ) THEN
        RAISE EXCEPTION 'Security Violation: Sale % contains line items belonging to another store', p_sale_id
            USING ERRCODE = '42501';
    END IF;

    -- 7.2 Validate every referenced inventory item belongs to p_store_id (without cross-tenant locking)
    SELECT ii.id
    INTO v_cross_store_inv_id
    FROM public.sale_items si
    JOIN public.inventory_items ii ON ii.id = si.inventory_item_id
    WHERE si.sale_id = p_sale_id
      AND si.inventory_item_id IS NOT NULL
      AND ii.store_id IS DISTINCT FROM p_store_id
    ORDER BY ii.id ASC
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Security Violation: Inventory item % belongs to another store',
            v_cross_store_inv_id
            USING ERRCODE = '42501';
    END IF;

    -- 7.3 Validate all referenced inventory items exist prior to any inventory mutation
    SELECT array_agg(
        si.inventory_item_id::text || ' (' || COALESCE(si.product_name, 'unknown') || ')'
        ORDER BY si.inventory_item_id ASC
    )
    INTO v_missing_items
    FROM public.sale_items si
    LEFT JOIN public.inventory_items ii ON ii.id = si.inventory_item_id
    WHERE si.sale_id = p_sale_id
      AND si.inventory_item_id IS NOT NULL
      AND ii.id IS NULL;

    IF v_missing_items IS NOT NULL AND array_length(v_missing_items, 1) > 0 THEN
        RAISE EXCEPTION 'Cancellation incomplete: inventory items missing during stock restoration: %',
            array_to_string(v_missing_items, ', ')
            USING ERRCODE = '02000';
    END IF;

    -- 8. Deterministic row-lock ordering and stock restitution for inventory items
    FOR v_item IN
        SELECT si.*
        FROM public.sale_items si
        WHERE si.sale_id = p_sale_id
          AND si.inventory_item_id IS NOT NULL
        ORDER BY si.inventory_item_id ASC
    LOOP
        IF v_item.store_id IS DISTINCT FROM p_store_id THEN
            RAISE EXCEPTION 'Security Violation: Sale item % belongs to another store', v_item.id
                USING ERRCODE = '42501';
        END IF;

        IF v_item.stock_unit_factor IS NULL OR v_item.stock_unit_factor <= 0 THEN
            RAISE EXCEPTION 'Invalid stock_unit_factor (%) on sale item %',
                v_item.stock_unit_factor, v_item.id
                USING ERRCODE = '23514';
        END IF;

        -- Row-lock inventory item in deterministic ascending order
        SELECT * INTO v_inv_row
        FROM public.inventory_items
        WHERE id = v_item.inventory_item_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Cancellation incomplete: inventory items missing during stock restoration: %',
                v_item.inventory_item_id::text || ' (' || COALESCE(v_item.product_name, 'unknown') || ')'
                USING ERRCODE = '02000';
        END IF;

        IF v_inv_row.store_id IS DISTINCT FROM p_store_id THEN
            RAISE EXCEPTION 'Security Violation: Inventory item % belongs to another store',
                v_item.inventory_item_id
                USING ERRCODE = '42501';
        END IF;

        UPDATE public.inventory_items
        SET current_stock_base = current_stock_base + v_item.quantity_base,
            quantity_version = quantity_version + 1,
            updated_at = now()
        WHERE id = v_item.inventory_item_id
          AND store_id = p_store_id
        RETURNING current_stock_base INTO v_new_stock_base;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Security Violation: Inventory item % store mismatch during update',
                v_item.inventory_item_id
                USING ERRCODE = '42501';
        END IF;

        v_restored_stock_delta := ROUND((v_item.quantity_base / v_item.stock_unit_factor)::numeric, 3);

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

    -- 9. Mark the sale record as cancelled
    UPDATE public.sales
    SET status = 'cancelled',
        cancelled_at = now(),
        cancelled_by = v_caller_id,
        cancel_reason = v_trimmed_reason
    WHERE id = p_sale_id
      AND store_id = p_store_id;

    v_result := jsonb_build_object(
        'status', 'cancelled',
        'sale_id', p_sale_id,
        'sale_number', v_sale.sale_number,
        'cancelled_at', now(),
        'cancelled_by', v_caller_id,
        'reason', v_trimmed_reason
    );

    -- 10. Persist the final idempotent result in reservation record
    IF p_idempotency_key IS NOT NULL THEN
        UPDATE private.cancellation_idempotency
        SET result = v_result,
            status = 'completed'
        WHERE idempotency_key = p_idempotency_key;
    END IF;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_sale_atomic(UUID, UUID, TEXT, UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_sale_atomic(UUID, UUID, TEXT, UUID) TO authenticated;

-- ============================================================================
-- 5. HARDENED POST SALE ATOMIC IDENTITY & ISOLATION SAFETY (REMEDIATIONS C, D)
-- ============================================================================
-- Identity Contract:
--   * Authenticated users (authenticated role + non-null auth.uid()):
--     - Authorized via private.is_store_owner / private.has_store_role.
--     - p_created_by if supplied MUST equal auth.uid().
--   * Service-role backend callers:
--     - Requires auth.uid() IS NULL AND (v_jwt_role = 'service_role' with trusted
--       SESSION_USER IN ('authenticator', 'service_role', 'postgres', 'supabase_admin'),
--       OR direct PostgreSQL session as SESSION_USER = 'service_role' with NULL JWT role).
--     - Unauthenticated postgres/supabase_admin calls with NULL JWT role FAIL CLOSED.
--     - Requires non-null p_created_by belonging to public.stores / public.store_members.
--   * Anonymous / unknown / mixed roles fail closed with 42501.
--
-- Deterministic Lock Ordering:
--   1. public.offline_authorization_tickets (FOR UPDATE, if provided)
--   2. public.sales (INSERT unique key on id, idempotency_key)
--   3. public.inventory_items (FOR UPDATE ordered by id ASC)
--   4. public.product_price_tiers (FOR SHARE)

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
BEGIN
    -- 0. Identity & Execution Context Verification (Remediation D)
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

    -- Reject anonymous callers immediately
    IF SESSION_USER = 'anon' OR v_jwt_role = 'anon' THEN
        RAISE EXCEPTION 'Security Violation: Untrusted or anonymous execution context. Authenticated identity required.'
            USING ERRCODE = '42501';
    END IF;

    -- Reject mixed service_role + auth.uid() claims
    IF v_jwt_role = 'service_role' AND v_caller_id IS NOT NULL THEN
        RAISE EXCEPTION 'Security Violation: Conflicting service_role claim with non-null user UID'
            USING ERRCODE = '42501';
    END IF;

    -- Verify trusted service-role context (requires trusted SESSION_USER; no implicit postgres fallback when JWT role is NULL)
    IF v_jwt_role = 'service_role'
       AND SESSION_USER IN ('authenticator', 'service_role', 'postgres', 'supabase_admin') THEN
        v_is_service_role := TRUE;
    ELSIF v_jwt_role IS NULL AND v_caller_id IS NULL AND SESSION_USER = 'service_role' THEN
        v_is_service_role := TRUE;
    END IF;

    -- Verify authenticated user context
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

    -- Fail-closed execution context dispatch:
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
            WHERE store_id = p_store_id AND user_id = p_created_by
        ) AND NOT EXISTS (
            SELECT 1 FROM public.stores
            WHERE id = p_store_id AND owner_id = p_created_by
        ) THEN
            RAISE EXCEPTION 'Security Violation: Supplied actor % is not a member of store %',
                p_created_by, p_store_id USING ERRCODE = '42501';
        END IF;

        v_created_by := p_created_by;

        v_is_privileged := (
            EXISTS (SELECT 1 FROM public.stores WHERE id = p_store_id AND owner_id = v_created_by)
            OR EXISTS (
                SELECT 1 FROM public.store_members
                WHERE store_id = p_store_id AND user_id = v_created_by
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
            WHERE id = v_inv_item_id;

            IF inv_row IS NULL THEN
                RAISE EXCEPTION 'Inventory item % not found', v_inv_item_id USING ERRCODE = '02000';
            END IF;

            IF inv_row.store_id IS DISTINCT FROM p_store_id THEN
                RAISE EXCEPTION 'Security Violation: Inventory item % belongs to another store', v_inv_item_id
                    USING ERRCODE = '42501';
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
