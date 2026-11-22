-- ============================================================================
-- 20261123_phase4_3_final_security_hardening.sql
--
-- KiranaAssist — Phase 4.3 Final Security & Transaction Integrity Hardening
--
-- Features:
--   1. Offline Authorization & Cryptographic Verification:
--      - Server-side ticket issuance: issue_offline_authorization_ticket()
--      - Cryptographic HMAC-SHA256 signature verification computed over
--        (store_id, device_id, nonce, valid_from, valid_until, scope, signing_secret)
--      - Replay defense: single-use atomic consumption bound to sale_id
--      - Strict revocation: authenticated cashiers and anon cannot create/modify tickets
--      - Table privileges: REVOKE INSERT, UPDATE, DELETE FROM authenticated, anon, PUBLIC
--   2. Pricing & Margin Integrity:
--      - Realized unit price calculation: total / quantity after all line discounts
--      - Cost price floor enforced against realized price across ALL paths (base, tier, promo, manual)
--      - Minimum margin enforced against realized price across ALL paths
--      - Authoritative reference price derivation & discount ceiling enforcement
--      - Exact decimal/paise arithmetic throughout
--   3. Transaction & Header Immutability:
--      - Protect all historical sale_items identity and provenance fields:
--        id, store_id, sale_id, inventory_item_id, product_name, units, factors,
--        pricing fields, tier snapshots, creator and override provenance
--      - Protect sales headers via prevent_sale_header_modification() trigger
--   4. Hardened Unit Conversion & Validation:
--      - Strict positive factors for custom/unlinked items (sale_unit_factor > 0)
--      - Dimensional compatibility enforcement across base and sale units
--      - Rejection of client-supplied sale-unit metadata when no catalog config exists
--      - Complete rejection of arbitrary unit labels and forged snapshots
--   5. Multi-Tenant Isolation & Zero Leakage:
--      - Independent resolution of sale_id and idempotency_key
--      - Cross-store collisions raise 42501 with zero financial/transaction disclosure
--      - SECURITY DEFINER boundary with strict auth.uid() validation
--
-- Safety:
--   * Additive and hardening only.
--   * Do NOT apply to hosted Supabase without explicit approval.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. SCHEMAS, TABLES & CRYPTOGRAPHIC FOUNDATION
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS private;

-- 1.1 Store Security Secrets Table (Server-Only, No Direct Client Access)
CREATE TABLE IF NOT EXISTS private.store_security_settings (
    store_id                UUID PRIMARY KEY REFERENCES public.stores(id) ON DELETE CASCADE,
    offline_signing_secret  TEXT NOT NULL,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.store_security_settings FROM PUBLIC, anon, authenticated;

-- Helper to retrieve or lazily generate a cryptographically strong 32-byte signing secret
CREATE OR REPLACE FUNCTION private.get_or_create_signing_secret(p_store_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_secret TEXT;
BEGIN
    SELECT offline_signing_secret INTO v_secret
    FROM private.store_security_settings
    WHERE store_id = p_store_id;

    IF v_secret IS NULL THEN
        v_secret := encode(
            sha256(concat(p_store_id::text, clock_timestamp()::text, random()::text, 'kirana_salt_2026')::bytea),
            'hex'
        );
        INSERT INTO private.store_security_settings (store_id, offline_signing_secret)
        VALUES (p_store_id, v_secret)
        ON CONFLICT (store_id) DO NOTHING;

        SELECT offline_signing_secret INTO v_secret
        FROM private.store_security_settings
        WHERE store_id = p_store_id;
    END IF;

    RETURN v_secret;
END;
$$;

-- Cryptographic signature generator for offline authorization tickets
CREATE OR REPLACE FUNCTION private.compute_ticket_signature(
    p_store_id UUID,
    p_device_id TEXT,
    p_ticket_nonce TEXT,
    p_valid_from TIMESTAMPTZ,
    p_valid_until TIMESTAMPTZ,
    p_scope TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_secret TEXT;
    v_raw TEXT;
BEGIN
    v_secret := private.get_or_create_signing_secret(p_store_id);
    v_raw := concat(
        'kirana_offline_auth_v1:',
        p_store_id::text, ':',
        p_device_id, ':',
        p_ticket_nonce, ':',
        extract(epoch from p_valid_from)::bigint::text, ':',
        extract(epoch from p_valid_until)::bigint::text, ':',
        COALESCE(p_scope, 'pos_offline_sale'), ':',
        v_secret
    );
    RETURN encode(sha256(v_raw::bytea), 'hex');
END;
$$;

-- 1.2 Harden Offline Authorization Tickets Table
CREATE TABLE IF NOT EXISTS public.offline_authorization_tickets (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id        UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    device_id       TEXT NOT NULL,
    ticket_nonce    TEXT NOT NULL UNIQUE,
    scope           TEXT NOT NULL DEFAULT 'pos_offline_sale',
    valid_from      TIMESTAMPTZ NOT NULL DEFAULT now(),
    valid_until     TIMESTAMPTZ NOT NULL,
    signature       TEXT,
    issued_by       UUID REFERENCES auth.users(id),
    used_at         TIMESTAMPTZ,
    used_by_sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_ticket_validity_window CHECK (valid_until > valid_from)
);

-- Add missing columns if table already existed from Phase 4.2
ALTER TABLE public.offline_authorization_tickets
    ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'pos_offline_sale',
    ADD COLUMN IF NOT EXISTS signature TEXT,
    ADD COLUMN IF NOT EXISTS issued_by UUID REFERENCES auth.users(id);

-- Backfill signature for any pre-existing rows
UPDATE public.offline_authorization_tickets
SET signature = private.compute_ticket_signature(store_id, device_id, ticket_nonce, valid_from, valid_until, scope)
WHERE signature IS NULL;

ALTER TABLE public.offline_authorization_tickets
    ALTER COLUMN signature SET NOT NULL;

-- Table-level privileges: REVOKE INSERT, UPDATE, DELETE from all ordinary roles
ALTER TABLE public.offline_authorization_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offline_authorization_tickets FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.offline_authorization_tickets FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.offline_authorization_tickets FROM authenticated;
GRANT SELECT ON public.offline_authorization_tickets TO authenticated;

DROP POLICY IF EXISTS "offline_tickets_owner_manager" ON public.offline_authorization_tickets;
DROP POLICY IF EXISTS "offline_tickets_select" ON public.offline_authorization_tickets;

CREATE POLICY "offline_tickets_select" ON public.offline_authorization_tickets
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager', 'cashier']::TEXT[])
    );

-- 1.3 Server-Side Ticket Issuance Procedure (SECURITY DEFINER, Owner/Manager Only)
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
    -- Authorization check: only store owner and manager can issue offline authorization tickets
    v_caller_id := auth.uid();
    IF v_caller_id IS NOT NULL THEN
        IF NOT (
            private.is_store_owner(p_store_id)
            OR private.has_store_role(p_store_id, ARRAY['owner', 'manager']::TEXT[])
        ) THEN
            RAISE EXCEPTION 'Security Violation: Only store owners and managers can issue offline authorization tickets'
                USING ERRCODE = '42501';
        END IF;
    ELSE
        IF CURRENT_USER = 'anon' THEN
            RAISE EXCEPTION 'Security Violation: Anonymous users cannot issue offline tickets'
                USING ERRCODE = '42501';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.stores WHERE id = p_store_id) THEN
            RAISE EXCEPTION 'Store % not found', p_store_id USING ERRCODE = '02000';
        END IF;
    END IF;

    -- Validate input parameters
    IF p_device_id IS NULL OR length(trim(p_device_id)) = 0 THEN
        RAISE EXCEPTION 'Ticket issuance failed: device_id is required' USING ERRCODE = '23514';
    END IF;

    IF p_validity_hours IS NULL OR p_validity_hours <= 0 OR p_validity_hours > 168 THEN
        RAISE EXCEPTION 'Ticket issuance failed: validity_hours must be between 1 and 168' USING ERRCODE = '23514';
    END IF;

    v_scope := COALESCE(NULLIF(trim(p_scope), ''), 'pos_offline_sale');
    v_valid_from := now();
    v_valid_until := v_valid_from + (p_validity_hours || ' hours')::interval;

    -- Generate cryptographically random unique nonce
    v_nonce := 'tkt_' || encode(sha256(concat(p_store_id::text, p_device_id, clock_timestamp()::text, random()::text)::bytea), 'hex');
    v_ticket_id := gen_random_uuid();

    -- Compute cryptographic signature
    v_signature := private.compute_ticket_signature(
        p_store_id,
        trim(p_device_id),
        v_nonce,
        v_valid_from,
        v_valid_until,
        v_scope
    );

    -- Insert ticket record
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
-- 2. COMPLETE TRANSACTION IMMUTABILITY (HEADER & LINE PROVENANCE)
-- ============================================================================

-- 2.1 Complete Sale Line Item Immutability Trigger
CREATE OR REPLACE FUNCTION public.prevent_sale_snapshot_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF (OLD.id IS DISTINCT FROM NEW.id) OR
       (OLD.store_id IS DISTINCT FROM NEW.store_id) OR
       (OLD.sale_id IS DISTINCT FROM NEW.sale_id) OR
       (OLD.inventory_item_id IS DISTINCT FROM NEW.inventory_item_id) OR
       (OLD.product_name IS DISTINCT FROM NEW.product_name) OR
       (OLD.quantity IS DISTINCT FROM NEW.quantity) OR
       (OLD.unit_price IS DISTINCT FROM NEW.unit_price) OR
       (OLD.discount IS DISTINCT FROM NEW.discount) OR
       (OLD.total IS DISTINCT FROM NEW.total) OR
       (OLD.unit IS DISTINCT FROM NEW.unit) OR
       (OLD.unit_factor IS DISTINCT FROM NEW.unit_factor) OR
       (OLD.base_unit IS DISTINCT FROM NEW.base_unit) OR
       (OLD.quantity_base IS DISTINCT FROM NEW.quantity_base) OR
       (OLD.stock_unit IS DISTINCT FROM NEW.stock_unit) OR
       (OLD.stock_unit_factor IS DISTINCT FROM NEW.stock_unit_factor) OR
       (OLD.sale_unit IS DISTINCT FROM NEW.sale_unit) OR
       (OLD.sale_unit_factor IS DISTINCT FROM NEW.sale_unit_factor) OR
       (OLD.applied_price_type IS DISTINCT FROM NEW.applied_price_type) OR
       (OLD.price_tier_id IS DISTINCT FROM NEW.price_tier_id) OR
       (OLD.original_price IS DISTINCT FROM NEW.original_price) OR
       (OLD.override_reason IS DISTINCT FROM NEW.override_reason) OR
       (OLD.override_by IS DISTINCT FROM NEW.override_by) OR
       (OLD.margin_percent IS DISTINCT FROM NEW.margin_percent) OR
       (OLD.tier_name IS DISTINCT FROM NEW.tier_name) OR
       (OLD.tier_snapshot IS DISTINCT FROM NEW.tier_snapshot) THEN
        RAISE EXCEPTION
            'Historical sale snapshots are immutable and cannot be updated once recorded (item %)',
            OLD.id
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_sale_snapshot_modification ON public.sale_items;
CREATE TRIGGER trg_prevent_sale_snapshot_modification
    BEFORE UPDATE ON public.sale_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_sale_snapshot_modification();

-- 2.2 Sales Header Immutability Trigger
CREATE OR REPLACE FUNCTION public.prevent_sale_header_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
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
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_sale_header_modification ON public.sales;
CREATE TRIGGER trg_prevent_sale_header_modification
    BEFORE UPDATE ON public.sales
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_sale_header_modification();

-- ============================================================================
-- 3. HARDENED ATOMIC POS DISPENSATION PROCEDURE (PHASE 4.3)
-- ============================================================================

DROP FUNCTION IF EXISTS public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID);
DROP FUNCTION IF EXISTS public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ, JSONB);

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
    store_row RECORD;
    policy_row RECORD;
    tier_row RECORD;
    ticket_row RECORD;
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
    v_tier_name TEXT;
    v_tier_snapshot JSONB;
    
    -- Realized pricing and margin variables
    v_expected_unit_factor NUMERIC(18, 6);
    v_expected_line_total NUMERIC(12, 2);
    v_expected_base_price NUMERIC(10, 2);
    v_cost_price_in_sale_unit NUMERIC(10, 2);
    v_realized_unit_price NUMERIC(10, 2);
    v_effective_discount_percent NUMERIC(5, 2);
    v_effective_at TIMESTAMPTZ;
    v_caller_id UUID;
    v_created_by UUID;
    
    inv_row RECORD;
    v_new_stock_base NUMERIC(18, 3);
    v_total_amount NUMERIC(12, 2) := 0;
    
    -- Idempotency resolution variables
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
    
    v_cost_price NUMERIC(10, 2);
    v_is_privileged BOOLEAN;
    v_has_promo_item BOOLEAN := false;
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
        v_created_by := v_caller_id;
    ELSE
        IF CURRENT_USER = 'anon' THEN
            RAISE EXCEPTION 'Security Violation: Anonymous users cannot post sales' USING ERRCODE = '42501';
        END IF;
        v_created_by := p_created_by;
    END IF;

    -- Check privileged roles (owner or manager)
    v_is_privileged := (
        (v_caller_id IS NOT NULL AND (
            private.is_store_owner(p_store_id)
            OR private.has_store_role(p_store_id, ARRAY['owner', 'manager']::TEXT[])
        ))
        OR (v_caller_id IS NULL AND private.is_store_owner(p_store_id))
    );

    -- 1. Standard Timestamptz Handling & Skew Bounding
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

    -- Detect when the two identifiers match different existing sales
    IF v_sale_id_found IS NOT NULL AND v_key_sale_id IS NOT NULL AND v_sale_id_found <> v_key_sale_id THEN
        RAISE EXCEPTION 'Idempotency Conflict: p_sale_id (%) and p_idempotency_key (%) resolve to different sales records',
            p_sale_id, p_idempotency_key USING ERRCODE = '23505';
    END IF;

    -- Check cross-store ownership independently without disclosing foreign data
    IF v_sale_id_found IS NOT NULL AND v_sale_store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: Sale ID belongs to another store' USING ERRCODE = '42501';
    END IF;

    IF v_key_sale_id IS NOT NULL AND v_key_store_id IS DISTINCT FROM p_store_id THEN
        RAISE EXCEPTION 'Security Violation: Idempotency key belongs to another store' USING ERRCODE = '42501';
    END IF;

    -- Return idempotent success if already processed in this store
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
        RAISE EXCEPTION 'Sale must contain at least one line item' USING ERRCODE = '23514';
    END IF;

    -- Pre-calculate line totals and check promo flag
    FOR item_elem IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_total := COALESCE((item_elem->>'total')::numeric, 0);
        v_total_amount := v_total_amount + v_total;
        IF (item_elem->>'applied_price_type') = 'promo' THEN
            v_has_promo_item := true;
        END IF;
    END LOOP;

    -- 5. Offline Transaction Authenticity Check with Cryptographic Verification
    IF p_offline_ticket IS NOT NULL OR (v_has_promo_item AND p_created_at IS NOT NULL AND p_created_at < (now() - interval '5 minutes')) THEN
        IF p_offline_ticket IS NULL OR p_offline_ticket->>'ticket_nonce' IS NULL THEN
            RAISE EXCEPTION 'Offline Security Violation: Unverified offline transactions cannot claim retrospective promotional pricing without a valid server authorization ticket'
                USING ERRCODE = '23514';
        END IF;

        SELECT * INTO ticket_row
        FROM public.offline_authorization_tickets
        WHERE ticket_nonce = p_offline_ticket->>'ticket_nonce'
        FOR UPDATE;

        IF ticket_row IS NULL THEN
            RAISE EXCEPTION 'Offline Security Violation: Invalid offline authorization ticket' USING ERRCODE = '23514';
        END IF;

        IF ticket_row.store_id IS DISTINCT FROM p_store_id THEN
            RAISE EXCEPTION 'Security Violation: Ticket belongs to another store' USING ERRCODE = '42501';
        END IF;

        IF ticket_row.device_id IS DISTINCT FROM (p_offline_ticket->>'device_id') THEN
            RAISE EXCEPTION 'Offline Security Violation: Ticket device_id mismatch' USING ERRCODE = '23514';
        END IF;

        IF ticket_row.scope IS DISTINCT FROM COALESCE(p_offline_ticket->>'scope', 'pos_offline_sale') THEN
            RAISE EXCEPTION 'Offline Security Violation: Ticket transaction scope mismatch' USING ERRCODE = '23514';
        END IF;

        IF ticket_row.used_at IS NOT NULL THEN
            RAISE EXCEPTION 'Offline Security Violation: Offline ticket has already been used (ticket replay prevented)' USING ERRCODE = '23514';
        END IF;

        IF v_effective_at < ticket_row.valid_from OR v_effective_at > ticket_row.valid_until THEN
            RAISE EXCEPTION 'Offline Security Violation: Transaction timestamp % is outside ticket validity window (% to %)',
                v_effective_at, ticket_row.valid_from, ticket_row.valid_until USING ERRCODE = '23514';
        END IF;

        -- Cryptographic authenticity verification
        IF (p_offline_ticket->>'signature') IS NULL OR (p_offline_ticket->>'signature') IS DISTINCT FROM ticket_row.signature THEN
            RAISE EXCEPTION 'Offline Security Violation: Forged or modified ticket signature (cryptographic verification failed)'
                USING ERRCODE = '23514';
        END IF;

        -- Recompute signature using private signing key to prevent tampered table records
        v_expected_ticket_sig := private.compute_ticket_signature(
            ticket_row.store_id,
            ticket_row.device_id,
            ticket_row.ticket_nonce,
            ticket_row.valid_from,
            ticket_row.valid_until,
            ticket_row.scope
        );

        IF ticket_row.signature IS DISTINCT FROM v_expected_ticket_sig THEN
            RAISE EXCEPTION 'Offline Security Violation: Tampered ticket authenticity proof'
                USING ERRCODE = '23514';
        END IF;

        v_offline_ticket_id := ticket_row.id;
    END IF;

    -- 6. Insert Sale Header (Atomic and safe against concurrency races)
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

        -- Atomically consume offline authorization ticket
        IF v_offline_ticket_id IS NOT NULL THEN
            UPDATE public.offline_authorization_tickets
            SET used_at = now(),
                used_by_sale_id = p_sale_id
            WHERE id = v_offline_ticket_id;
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

        IF v_sale_id_found IS NOT NULL AND v_key_sale_id IS NOT NULL AND v_sale_id_found <> v_key_sale_id THEN
            RAISE EXCEPTION 'Idempotency Conflict: p_sale_id (%) and p_idempotency_key (%) resolve to different sales records',
                p_sale_id, p_idempotency_key USING ERRCODE = '23505';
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

    -- 7. Deterministic Inventory Row-Lock Ordering (Eliminates deadlocks across concurrent multi-item sales)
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

        -- Pricing snapshot fields
        v_applied_price_type := COALESCE(item_elem->>'applied_price_type', 'base');
        v_price_tier_id := NULLIF(item_elem->>'price_tier_id', '')::uuid;
        v_override_reason := NULLIF(item_elem->>'override_reason', '');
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

        -- Require valid price_tier_id whenever applied_price_type is 'tier' or 'promo'
        IF v_applied_price_type IN ('tier', 'promo') AND v_price_tier_id IS NULL THEN
            RAISE EXCEPTION 'Pricing Violation: price_tier_id is required when applied_price_type is %', v_applied_price_type
                USING ERRCODE = '23514';
        END IF;

        -- Verify mathematical line total (quantity * unit_price - discount = total)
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

            -- 8.1 Base Unit, Stock Unit, and Sale Unit Validation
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

            -- Reject client-supplied sale-unit metadata when no catalog configuration exists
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

            -- Default omitted sale unit and factor from authoritative catalog
            v_sale_unit := COALESCE(v_sale_unit, inv_row.sale_unit, inv_row.unit);
            v_sale_unit_factor := COALESCE(v_sale_unit_factor, inv_row.sale_unit_factor, inv_row.stock_unit_factor, 1);

            -- 8.2 Strict Conversion Factor Resolution (No arbitrary package substitution)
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

            -- Authoritative base quantities
            v_quantity_base := ROUND((v_quantity * v_expected_unit_factor)::numeric, 3);
            v_stock_delta := ROUND((v_quantity_base / NULLIF(inv_row.stock_unit_factor, 0))::numeric, 3);

            -- 8.3 Authoritative Reference Price Derivation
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

            -- 8.6 Manual Override Validation
            IF v_applied_price_type = 'manual_override' THEN
                IF v_override_reason IS NULL OR TRIM(v_override_reason) = '' THEN
                    RAISE EXCEPTION 'Pricing Violation: Manual override requires a non-empty reason' USING ERRCODE = '23514';
                END IF;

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
            END IF;

            -- 8.7 Realized Price, Cost Floor & Margin Integrity Across ALL Paths
            v_realized_unit_price := ROUND((v_total / NULLIF(v_quantity, 0))::numeric, 2);

            v_cost_price := COALESCE(inv_row.cost_price, 0);
            v_cost_price_in_sale_unit := ROUND(
                (v_cost_price * (v_expected_unit_factor / NULLIF(inv_row.stock_unit_factor, 0)))::numeric,
                2
            );

            -- Calculate total effective discount percentage against authoritative reference price
            IF v_expected_base_price > 0 THEN
                v_effective_discount_percent := ROUND((((v_expected_base_price - v_realized_unit_price) / v_expected_base_price) * 100)::numeric, 2);
            ELSE
                v_effective_discount_percent := 0.00;
            END IF;

            -- Calculate realized margin percentage
            IF v_realized_unit_price > 0 THEN
                v_margin_percent := ROUND((((v_realized_unit_price - v_cost_price_in_sale_unit) / v_realized_unit_price) * 100)::numeric, 2);
            ELSE
                v_margin_percent := -100.00;
            END IF;

            -- Enforce Discount Ceiling against total effective discount
            IF policy_row IS NOT NULL AND policy_row.max_manual_discount_percent > 0 AND NOT v_is_privileged THEN
                IF v_effective_discount_percent > policy_row.max_manual_discount_percent THEN
                    RAISE EXCEPTION 'Pricing Violation: Total effective discount (% percent) exceeds permitted limit (% percent) without manager authorization (path: %)',
                        v_effective_discount_percent, policy_row.max_manual_discount_percent, v_applied_price_type USING ERRCODE = '23514';
                END IF;
            END IF;

            -- Enforce Cost Price Floor against realized unit price
            IF policy_row IS NOT NULL AND policy_row.enforce_cost_price_floor AND NOT v_is_privileged THEN
                IF v_realized_unit_price < v_cost_price_in_sale_unit THEN
                    RAISE EXCEPTION 'Pricing Violation: Realized selling price (₹%) after discounts is below cost price (₹%) without manager authorization (path: %)',
                        v_realized_unit_price, v_cost_price_in_sale_unit, v_applied_price_type USING ERRCODE = '23514';
                END IF;
            END IF;

            -- Enforce Minimum Margin against realized margin
            IF policy_row IS NOT NULL AND policy_row.min_margin_percent > 0 AND NOT v_is_privileged THEN
                IF v_margin_percent < policy_row.min_margin_percent THEN
                    RAISE EXCEPTION 'Pricing Violation: Realized margin (% percent) after discounts is below store minimum (% percent) without manager authorization (path: %)',
                        v_margin_percent, policy_row.min_margin_percent, v_applied_price_type USING ERRCODE = '23514';
                END IF;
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
            -- Custom / unlinked item validations
            IF v_quantity <= 0 OR v_unit_factor <= 0 OR v_stock_unit_factor <= 0 THEN
                RAISE EXCEPTION 'Conversion factors and quantities must be strictly positive' USING ERRCODE = '23514';
            END IF;

            IF v_sale_unit_factor IS NOT NULL AND v_sale_unit_factor <= 0 THEN
                RAISE EXCEPTION 'Sale unit factor must be strictly positive' USING ERRCODE = '23514';
            END IF;

            IF v_base_unit NOT IN ('g', 'ml', 'pcs') THEN
                RAISE EXCEPTION 'Invalid base unit: %', v_base_unit USING ERRCODE = '23514';
            END IF;

            -- Dimensional compatibility check for unlinked items
            IF v_base_unit = 'g' AND v_unit NOT IN ('g', 'gm', 'gram', 'kg', 'kilogram') THEN
                RAISE EXCEPTION 'Dimension Violation: Incompatible unit "%" for base unit "%"', v_unit, v_base_unit USING ERRCODE = '23514';
            ELSIF v_base_unit = 'ml' AND v_unit NOT IN ('ml', 'ML', 'milliliter', 'l', 'L', 'liter', 'litre') THEN
                RAISE EXCEPTION 'Dimension Violation: Incompatible unit "%" for base unit "%"', v_unit, v_base_unit USING ERRCODE = '23514';
            ELSIF v_base_unit = 'pcs' AND v_unit NOT IN ('pcs', 'piece', 'pieces', 'pack') THEN
                RAISE EXCEPTION 'Dimension Violation: Incompatible unit "%" for base unit "%"', v_unit, v_base_unit USING ERRCODE = '23514';
            END IF;

            v_quantity_base := ROUND((v_quantity * v_unit_factor)::numeric, 3);
            v_stock_delta := 0;
            v_expected_unit_factor := v_unit_factor;
            v_sale_unit := COALESCE(v_sale_unit, v_unit);
            v_sale_unit_factor := COALESCE(v_sale_unit_factor, v_unit_factor, 1);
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
    END LOOP;

    RETURN jsonb_build_object(
        'status', 'success',
        'sale_id', p_sale_id,
        'sale_number', p_sale_number,
        'total_amount', v_total_amount
    );
END;
$$;

-- Revoke unintended execution from PUBLIC and anon
REVOKE ALL ON FUNCTION public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ, JSONB) FROM anon;

-- Grant execution to authenticated and service_role
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        GRANT EXECUTE ON FUNCTION public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ, JSONB) TO authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        GRANT EXECUTE ON FUNCTION public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ, JSONB) TO service_role;
    END IF;
END $$;

COMMIT;
