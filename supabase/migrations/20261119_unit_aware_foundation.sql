-- ============================================================================
-- 20261119_unit_aware_foundation.sql
--
-- Phase 1 of the unit-aware inventory plan approved on 2026-11-19.
--
-- Purpose
--   Add the additive metadata required to buy, stock and sell inventory in
--   different units, WITHOUT changing any existing stock balance or unit.
--
-- Scope
--   * inventory_items: base unit, stock/purchase/sale factors, pack size and
--     an optimistic-concurrency version.
--   * purchase_order_items, grn_items, purchase_return_items, stock_movements:
--     nullable transaction snapshot columns (unit, factor, base quantity,
--     stock unit and stock factor). Legacy rows are intentionally left NULL;
--     history is never recomputed from current item configuration.
--   * A BEFORE INSERT/UPDATE trigger fills identity defaults for new rows.
--   * Parent-store consistency triggers reject cross-store child rows.
--   * CHECK constraints are added NOT VALID so existing rows are untouched.
--     Validate them in a separate post-audit migration after reviewing the
--     results of the queries in UNIT_AWARE_INVENTORY_AUDIT.md §9.2.
--
-- Safety
--   * Additive and idempotent. Safe to run repeatedly.
--   * No row is deleted, no balance is rewritten, no unit is changed.
--   * Identity defaults reproduce today's behaviour exactly:
--       kg -> base g, factor 1000
--       L  -> base ml, factor 1000
--       g/ml/pcs -> factor 1
--       pack/box/bag/pouch/cup without a size -> count, factor 1
--   * This file is NOT applied to hosted Supabase by the implementation
--     session. Apply it through the normal reviewed migration process.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. INVENTORY ITEM UNIT METADATA
-- ============================================================================

ALTER TABLE public.inventory_items
    ADD COLUMN IF NOT EXISTS current_stock_base NUMERIC(18, 3),
    ADD COLUMN IF NOT EXISTS base_unit TEXT,
    ADD COLUMN IF NOT EXISTS stock_unit_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS purchase_unit TEXT,
    ADD COLUMN IF NOT EXISTS purchase_unit_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS sale_unit TEXT,
    ADD COLUMN IF NOT EXISTS sale_unit_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS pack_size_base NUMERIC(18, 3),
    ADD COLUMN IF NOT EXISTS quantity_version INTEGER NOT NULL DEFAULT 1;

-- Widen current_stock to NUMERIC(18, 3) to represent all legal conversions losslessly
ALTER TABLE public.inventory_items
    ALTER COLUMN current_stock TYPE NUMERIC(18, 3);

COMMENT ON COLUMN public.inventory_items.current_stock IS
    'Stock quantity in stock_unit. Derived from current_stock_base / stock_unit_factor.';
COMMENT ON COLUMN public.inventory_items.current_stock_base IS
    'Authoritative inventory balance stored in canonical base_unit (g, ml, pcs) as NUMERIC(18,3).';
COMMENT ON COLUMN public.inventory_items.unit IS
    'Human-facing stock unit. Existing meaning is preserved; purchase/sale units convert to it through the factors below.';
COMMENT ON COLUMN public.inventory_items.base_unit IS
    'Canonical arithmetic base unit: g (mass), ml (volume) or pcs (count).';
COMMENT ON COLUMN public.inventory_items.stock_unit_factor IS
    'Base units per one stock unit. kg = 1000 g, L = 1000 ml, pcs = 1.';
COMMENT ON COLUMN public.inventory_items.purchase_unit IS
    'Default supplier ordering unit. Defaults to the stock unit.';
COMMENT ON COLUMN public.inventory_items.sale_unit IS
    'Default POS selling unit. Defaults to the stock unit.';
COMMENT ON COLUMN public.inventory_items.pack_size_base IS
    'Explicit net content of one package unit, in base_unit. Never inferred from a product name.';
COMMENT ON COLUMN public.inventory_items.quantity_version IS
    'Incremented on every stock change for optimistic conflict detection and offline replay.';

-- ----------------------------------------------------------------------------
-- 1.1 Identity backfill
--
-- Guarded by `base_unit IS NULL` so a second run (or a user's customised
-- factor) is never overwritten. Existing balances are preserved losslessly.
-- ----------------------------------------------------------------------------
UPDATE public.inventory_items
SET base_unit = CASE
        WHEN lower(unit) IN ('kg', 'g') THEN 'g'
        WHEN lower(unit) IN ('l', 'ml') THEN 'ml'
        ELSE 'pcs'
    END,
    stock_unit_factor = CASE
        WHEN lower(unit) IN ('kg', 'l') THEN 1000
        ELSE 1
    END,
    purchase_unit = COALESCE(purchase_unit, unit),
    purchase_unit_factor = CASE
        WHEN lower(COALESCE(purchase_unit, unit)) IN ('kg', 'l') THEN 1000
        ELSE 1
    END,
    sale_unit = COALESCE(sale_unit, unit),
    sale_unit_factor = CASE
        WHEN lower(COALESCE(sale_unit, unit)) IN ('kg', 'l') THEN 1000
        ELSE 1
    END
WHERE base_unit IS NULL;

-- Backfill authoritative base-stock balance losslessly from stock_unit * factor
UPDATE public.inventory_items
SET current_stock_base = ROUND((COALESCE(current_stock, 0) * stock_unit_factor)::numeric, 3)
WHERE current_stock_base IS NULL;

-- ----------------------------------------------------------------------------
-- 1.2 Defaults for new rows
--
-- Clients that have not been upgraded yet omit the new columns. This trigger
-- keeps their inserts correct and makes the identity contract explicit.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.populate_inventory_unit_foundation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    stock_base TEXT;
    purchase_factor NUMERIC(18, 6);
    sale_factor NUMERIC(18, 6);
    is_insert BOOLEAN;
BEGIN
    is_insert := (TG_OP = 'INSERT');

    -- 1. Determine canonical base unit
    stock_base := CASE
        WHEN lower(NEW.unit) IN ('kg', 'g') THEN 'g'
        WHEN lower(NEW.unit) IN ('l', 'ml') THEN 'ml'
        WHEN NEW.base_unit IN ('g', 'ml', 'pcs') THEN NEW.base_unit
        ELSE 'pcs'
    END;

    IF NEW.base_unit IS NULL THEN
        -- A pack size is meaningless without the unit it is expressed in.
        -- Never infer the dimension from the product name or the unit label.
        IF NEW.pack_size_base IS NOT NULL THEN
            RAISE EXCEPTION
                'inventory_items.base_unit is required when pack_size_base is set'
                USING ERRCODE = '23514';
        END IF;
        NEW.base_unit := stock_base;
    END IF;

    -- 2. Fixed factors for universal units; explicit sizes for packages
    IF lower(NEW.unit) IN ('kg', 'l') THEN
        NEW.stock_unit_factor := 1000;
    ELSIF lower(NEW.unit) IN ('g', 'ml', 'pcs') THEN
        NEW.stock_unit_factor := 1;
    ELSIF NEW.pack_size_base IS NOT NULL AND NEW.pack_size_base > 0 THEN
        NEW.stock_unit_factor := NEW.pack_size_base;
    ELSIF is_insert OR NEW.stock_unit_factor IS NULL OR NEW.stock_unit_factor <= 0 THEN
        NEW.stock_unit_factor := COALESCE(NULLIF(NEW.stock_unit_factor, 0), 1);
    END IF;

    NEW.purchase_unit := COALESCE(NEW.purchase_unit, NEW.unit);
    NEW.sale_unit := COALESCE(NEW.sale_unit, NEW.unit);

    -- 3. Preserve configured factors on unrelated UPDATEs unless unit/pack_size changed
    IF is_insert OR NEW.purchase_unit IS DISTINCT FROM OLD.purchase_unit OR NEW.pack_size_base IS DISTINCT FROM OLD.pack_size_base THEN
        purchase_factor := CASE
            WHEN lower(NEW.purchase_unit) IN ('kg', 'l') THEN 1000
            WHEN lower(NEW.purchase_unit) IN ('g', 'ml', 'pcs') THEN 1
            WHEN NEW.pack_size_base IS NOT NULL AND NEW.pack_size_base > 0 THEN NEW.pack_size_base
            ELSE COALESCE(NULLIF(NEW.purchase_unit_factor, 0), 1)
        END;
        NEW.purchase_unit_factor := purchase_factor;
    ELSE
        NEW.purchase_unit_factor := COALESCE(NEW.purchase_unit_factor, OLD.purchase_unit_factor);
    END IF;

    IF is_insert OR NEW.sale_unit IS DISTINCT FROM OLD.sale_unit OR NEW.pack_size_base IS DISTINCT FROM OLD.pack_size_base THEN
        sale_factor := CASE
            WHEN lower(NEW.sale_unit) IN ('kg', 'l') THEN 1000
            WHEN lower(NEW.sale_unit) IN ('g', 'ml', 'pcs') THEN 1
            WHEN NEW.pack_size_base IS NOT NULL AND NEW.pack_size_base > 0 THEN NEW.pack_size_base
            ELSE COALESCE(NULLIF(NEW.sale_unit_factor, 0), 1)
        END;
        NEW.sale_unit_factor := sale_factor;
    ELSE
        NEW.sale_unit_factor := COALESCE(NEW.sale_unit_factor, OLD.sale_unit_factor);
    END IF;

    -- 4. Authoritative stock synchronization
    IF is_insert THEN
        IF NEW.current_stock_base IS NOT NULL THEN
            -- Authoritative base stock provided on insert
            NEW.current_stock := ROUND((NEW.current_stock_base / NULLIF(NEW.stock_unit_factor, 0))::numeric, 3);
        ELSE
            -- Stock-unit quantity provided (e.g. legacy client)
            NEW.current_stock := COALESCE(NEW.current_stock, 0);
            NEW.current_stock_base := ROUND((NEW.current_stock * NEW.stock_unit_factor)::numeric, 3);
        END IF;
    ELSE
        -- On UPDATE
        IF NEW.current_stock_base IS DISTINCT FROM OLD.current_stock_base THEN
            -- Authoritative base stock was mutated
            NEW.current_stock := ROUND((NEW.current_stock_base / NULLIF(NEW.stock_unit_factor, 0))::numeric, 3);
        ELSIF NEW.current_stock IS DISTINCT FROM OLD.current_stock THEN
            -- Legacy client updated current_stock
            NEW.current_stock_base := ROUND((NEW.current_stock * NEW.stock_unit_factor)::numeric, 3);
        ELSIF NEW.stock_unit_factor IS DISTINCT FROM OLD.stock_unit_factor THEN
            -- Conversion factor changed: base stock is authoritative, re-derive current_stock
            NEW.current_stock := ROUND((NEW.current_stock_base / NULLIF(NEW.stock_unit_factor, 0))::numeric, 3);
        END IF;
    END IF;

    IF NEW.quantity_version IS NULL OR NEW.quantity_version < 1 THEN
        NEW.quantity_version := 1;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_populate_inventory_unit_foundation
    ON public.inventory_items;
CREATE TRIGGER trg_populate_inventory_unit_foundation
    BEFORE INSERT OR UPDATE ON public.inventory_items
    FOR EACH ROW
    EXECUTE FUNCTION public.populate_inventory_unit_foundation();

-- ----------------------------------------------------------------------------
-- 1.3 Constraints (NOT VALID)
--
-- NOT VALID enforces the rule for new writes immediately while leaving legacy
-- rows untouched. Run VALIDATE CONSTRAINT only after the audit queries pass.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'inventory_unit_allowed'
          AND conrelid = 'public.inventory_items'::regclass
    ) THEN
        ALTER TABLE public.inventory_items
            ADD CONSTRAINT inventory_unit_allowed
            CHECK (unit IN ('pcs', 'kg', 'g', 'L', 'ml', 'pack', 'cup', 'box', 'bag', 'pouch', 'bottle'))
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'inventory_base_unit_allowed'
          AND conrelid = 'public.inventory_items'::regclass
    ) THEN
        ALTER TABLE public.inventory_items
            ADD CONSTRAINT inventory_base_unit_allowed
            CHECK (base_unit IS NULL OR base_unit IN ('g', 'ml', 'pcs'))
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'inventory_base_unit_matches_unit'
          AND conrelid = 'public.inventory_items'::regclass
    ) THEN
        ALTER TABLE public.inventory_items
            ADD CONSTRAINT inventory_base_unit_matches_unit
            CHECK (
                base_unit IS NULL
                OR (unit IN ('kg', 'g') AND base_unit = 'g')
                OR (unit IN ('L', 'ml') AND base_unit = 'ml')
                OR (unit NOT IN ('kg', 'g', 'L', 'ml') AND base_unit IN ('pcs', 'g', 'ml'))
            )
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'inventory_factors_positive'
          AND conrelid = 'public.inventory_items'::regclass
    ) THEN
        ALTER TABLE public.inventory_items
            ADD CONSTRAINT inventory_factors_positive
            CHECK (
                stock_unit_factor > 0
                AND purchase_unit_factor > 0
                AND sale_unit_factor > 0
            )
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'inventory_pack_size_positive'
          AND conrelid = 'public.inventory_items'::regclass
    ) THEN
        ALTER TABLE public.inventory_items
            ADD CONSTRAINT inventory_pack_size_positive
            CHECK (pack_size_base IS NULL OR pack_size_base > 0)
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'inventory_quantity_version_positive'
          AND conrelid = 'public.inventory_items'::regclass
    ) THEN
        ALTER TABLE public.inventory_items
            ADD CONSTRAINT inventory_quantity_version_positive
            CHECK (quantity_version >= 1)
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'inventory_pack_size_requires_base'
          AND conrelid = 'public.inventory_items'::regclass
    ) THEN
        ALTER TABLE public.inventory_items
            ADD CONSTRAINT inventory_pack_size_requires_base
            CHECK (pack_size_base IS NULL OR base_unit IS NOT NULL)
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'inventory_pack_size_only_for_packages'
          AND conrelid = 'public.inventory_items'::regclass
    ) THEN
        ALTER TABLE public.inventory_items
            ADD CONSTRAINT inventory_pack_size_only_for_packages
            CHECK (
                pack_size_base IS NULL
                OR unit IN ('pack', 'box', 'bag', 'pouch', 'cup', 'bottle')
            )
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'inventory_current_stock_base_non_negative'
          AND conrelid = 'public.inventory_items'::regclass
    ) THEN
        ALTER TABLE public.inventory_items
            ADD CONSTRAINT inventory_current_stock_base_non_negative
            CHECK (current_stock_base IS NULL OR current_stock_base >= 0)
            NOT VALID;
    END IF;
END
$$;

-- ============================================================================
-- 2. TRANSACTION SNAPSHOT COLUMNS
--
-- Legacy rows stay NULL. A NULL unit means "stock unit at the time of
-- writing, unknown" and must never be backfilled by multiplying with the
-- item's current factor.
-- ============================================================================

ALTER TABLE public.purchase_order_items
    ADD COLUMN IF NOT EXISTS unit TEXT,
    ADD COLUMN IF NOT EXISTS unit_factor NUMERIC(18, 6),
    ADD COLUMN IF NOT EXISTS base_unit TEXT,
    ADD COLUMN IF NOT EXISTS quantity_base NUMERIC(18, 3),
    ADD COLUMN IF NOT EXISTS stock_unit TEXT,
    ADD COLUMN IF NOT EXISTS stock_unit_factor NUMERIC(18, 6);

ALTER TABLE public.grn_items
    ADD COLUMN IF NOT EXISTS unit TEXT,
    ADD COLUMN IF NOT EXISTS unit_factor NUMERIC(18, 6),
    ADD COLUMN IF NOT EXISTS base_unit TEXT,
    ADD COLUMN IF NOT EXISTS quantity_base NUMERIC(18, 3),
    ADD COLUMN IF NOT EXISTS stock_unit TEXT,
    ADD COLUMN IF NOT EXISTS stock_unit_factor NUMERIC(18, 6);

ALTER TABLE public.purchase_return_items
    ADD COLUMN IF NOT EXISTS unit TEXT,
    ADD COLUMN IF NOT EXISTS unit_factor NUMERIC(18, 6),
    ADD COLUMN IF NOT EXISTS base_unit TEXT,
    ADD COLUMN IF NOT EXISTS quantity_base NUMERIC(18, 3),
    ADD COLUMN IF NOT EXISTS stock_unit TEXT,
    ADD COLUMN IF NOT EXISTS stock_unit_factor NUMERIC(18, 6);

ALTER TABLE public.stock_movements
    ADD COLUMN IF NOT EXISTS unit TEXT,
    ADD COLUMN IF NOT EXISTS unit_factor NUMERIC(18, 6),
    ADD COLUMN IF NOT EXISTS base_unit TEXT,
    ADD COLUMN IF NOT EXISTS quantity_base NUMERIC(18, 3),
    ADD COLUMN IF NOT EXISTS stock_unit TEXT,
    ADD COLUMN IF NOT EXISTS stock_unit_factor NUMERIC(18, 6),
    ADD COLUMN IF NOT EXISTS balance_after NUMERIC(18, 3);

COMMENT ON COLUMN public.stock_movements.quantity_base IS
    'Signed base-unit delta: positive stock in, negative stock out. NULL for legacy rows.';
COMMENT ON COLUMN public.stock_movements.balance_after IS
    'Base-unit balance after applying this movement, when known.';

-- Snapshot constraints. quantity_base is signed on stock_movements, so it has
-- no positivity check there.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'po_items_unit_snapshot_valid'
          AND conrelid = 'public.purchase_order_items'::regclass
    ) THEN
        ALTER TABLE public.purchase_order_items
            ADD CONSTRAINT po_items_unit_snapshot_valid
            CHECK (
                (unit_factor IS NULL OR unit_factor > 0)
                AND (base_unit IS NULL OR base_unit IN ('g', 'ml', 'pcs'))
                AND (quantity_base IS NULL OR quantity_base > 0)
                AND (stock_unit_factor IS NULL OR stock_unit_factor > 0)
            )
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'grn_items_unit_snapshot_valid'
          AND conrelid = 'public.grn_items'::regclass
    ) THEN
        ALTER TABLE public.grn_items
            ADD CONSTRAINT grn_items_unit_snapshot_valid
            CHECK (
                (unit_factor IS NULL OR unit_factor > 0)
                AND (base_unit IS NULL OR base_unit IN ('g', 'ml', 'pcs'))
                AND (quantity_base IS NULL OR quantity_base >= 0)
                AND (stock_unit_factor IS NULL OR stock_unit_factor > 0)
            )
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'return_items_unit_snapshot_valid'
          AND conrelid = 'public.purchase_return_items'::regclass
    ) THEN
        ALTER TABLE public.purchase_return_items
            ADD CONSTRAINT return_items_unit_snapshot_valid
            CHECK (
                (unit_factor IS NULL OR unit_factor > 0)
                AND (base_unit IS NULL OR base_unit IN ('g', 'ml', 'pcs'))
                AND (quantity_base IS NULL OR quantity_base > 0)
                AND (stock_unit_factor IS NULL OR stock_unit_factor > 0)
            )
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'stock_movements_unit_snapshot_valid'
          AND conrelid = 'public.stock_movements'::regclass
    ) THEN
        ALTER TABLE public.stock_movements
            ADD CONSTRAINT stock_movements_unit_snapshot_valid
            CHECK (
                (unit_factor IS NULL OR unit_factor > 0)
                AND (base_unit IS NULL OR base_unit IN ('g', 'ml', 'pcs'))
                AND (stock_unit_factor IS NULL OR stock_unit_factor > 0)
                AND (balance_after IS NULL OR balance_after >= 0)
            )
            NOT VALID;
    END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 2.2 Snapshot Immutability Trigger
--
-- Historical audit trail protection: once a transaction snapshot column is
-- written, it cannot be modified by any UPDATE.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_snapshot_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF OLD.quantity_base IS NOT NULL AND NEW.quantity_base IS DISTINCT FROM OLD.quantity_base THEN
        RAISE EXCEPTION 'Security Violation: Cannot modify immutable transaction snapshot (quantity_base)'
            USING ERRCODE = '42501';
    END IF;
    IF OLD.unit_factor IS NOT NULL AND NEW.unit_factor IS DISTINCT FROM OLD.unit_factor THEN
        RAISE EXCEPTION 'Security Violation: Cannot modify immutable transaction snapshot (unit_factor)'
            USING ERRCODE = '42501';
    END IF;
    IF OLD.base_unit IS NOT NULL AND NEW.base_unit IS DISTINCT FROM OLD.base_unit THEN
        RAISE EXCEPTION 'Security Violation: Cannot modify immutable transaction snapshot (base_unit)'
            USING ERRCODE = '42501';
    END IF;
    IF OLD.stock_unit_factor IS NOT NULL AND NEW.stock_unit_factor IS DISTINCT FROM OLD.stock_unit_factor THEN
        RAISE EXCEPTION 'Security Violation: Cannot modify immutable transaction snapshot (stock_unit_factor)'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_po_items_snapshot_immutable ON public.purchase_order_items;
CREATE TRIGGER trg_po_items_snapshot_immutable
    BEFORE UPDATE ON public.purchase_order_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_snapshot_modification();

DROP TRIGGER IF EXISTS trg_grn_items_snapshot_immutable ON public.grn_items;
CREATE TRIGGER trg_grn_items_snapshot_immutable
    BEFORE UPDATE ON public.grn_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_snapshot_modification();

DROP TRIGGER IF EXISTS trg_return_items_snapshot_immutable ON public.purchase_return_items;
CREATE TRIGGER trg_return_items_snapshot_immutable
    BEFORE UPDATE ON public.purchase_return_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_snapshot_modification();

DROP TRIGGER IF EXISTS trg_stock_movements_snapshot_immutable ON public.stock_movements;
CREATE TRIGGER trg_stock_movements_snapshot_immutable
    BEFORE UPDATE ON public.stock_movements
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_snapshot_modification();

-- ============================================================================
-- 3. PARENT-STORE CONSISTENCY
--
-- RLS checks the row's own store_id. A malicious member could otherwise pair
-- a child row from store A with a parent row from store B. These triggers
-- enforce the tenant relationship at the database boundary, independently of
-- the client.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enforce_child_store_matches_parent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    parent_store UUID;
    item_store UUID;
BEGIN
    IF TG_TABLE_NAME = 'purchase_orders' THEN
        SELECT s.store_id INTO parent_store
        FROM public.suppliers AS s
        WHERE s.id = NEW.supplier_id;
        IF parent_store IS NULL OR parent_store IS DISTINCT FROM NEW.store_id THEN
            RAISE EXCEPTION
                'Security Violation: purchase order store_id does not match its supplier'
                USING ERRCODE = '42501';
        END IF;

    ELSIF TG_TABLE_NAME = 'purchase_order_items' THEN
        SELECT p.store_id INTO parent_store
        FROM public.purchase_orders AS p
        WHERE p.id = NEW.po_id;
        IF parent_store IS NULL OR parent_store IS DISTINCT FROM NEW.store_id THEN
            RAISE EXCEPTION
                'Security Violation: purchase order item store_id does not match its purchase order'
                USING ERRCODE = '42501';
        END IF;

    ELSIF TG_TABLE_NAME = 'goods_received_notes' THEN
        IF NEW.po_id IS NOT NULL THEN
            SELECT p.store_id INTO parent_store
            FROM public.purchase_orders AS p
            WHERE p.id = NEW.po_id;
            IF parent_store IS NULL OR parent_store IS DISTINCT FROM NEW.store_id THEN
                RAISE EXCEPTION
                    'Security Violation: GRN store_id does not match its purchase order'
                    USING ERRCODE = '42501';
            END IF;
        END IF;

    ELSIF TG_TABLE_NAME = 'grn_items' THEN
        SELECT g.store_id INTO parent_store
        FROM public.goods_received_notes AS g
        WHERE g.id = NEW.grn_id;
        IF parent_store IS NULL OR parent_store IS DISTINCT FROM NEW.store_id THEN
            RAISE EXCEPTION
                'Security Violation: GRN item store_id does not match its GRN'
                USING ERRCODE = '42501';
        END IF;

        SELECT p.store_id INTO parent_store
        FROM public.purchase_order_items AS p
        WHERE p.id = NEW.po_item_id;
        IF parent_store IS NULL OR parent_store IS DISTINCT FROM NEW.store_id THEN
            RAISE EXCEPTION
                'Security Violation: GRN item store_id does not match its purchase order item'
                USING ERRCODE = '42501';
        END IF;

    ELSIF TG_TABLE_NAME = 'purchase_invoices' THEN
        SELECT s.store_id INTO parent_store
        FROM public.suppliers AS s
        WHERE s.id = NEW.supplier_id;
        IF parent_store IS NULL OR parent_store IS DISTINCT FROM NEW.store_id THEN
            RAISE EXCEPTION
                'Security Violation: purchase invoice store_id does not match its supplier'
                USING ERRCODE = '42501';
        END IF;
        IF NEW.po_id IS NOT NULL THEN
            SELECT p.store_id INTO parent_store
            FROM public.purchase_orders AS p
            WHERE p.id = NEW.po_id;
            IF parent_store IS NULL OR parent_store IS DISTINCT FROM NEW.store_id THEN
                RAISE EXCEPTION
                    'Security Violation: purchase invoice store_id does not match its purchase order'
                    USING ERRCODE = '42501';
            END IF;
        END IF;

    ELSIF TG_TABLE_NAME = 'purchase_payments' THEN
        SELECT i.store_id INTO parent_store
        FROM public.purchase_invoices AS i
        WHERE i.id = NEW.invoice_id;
        IF parent_store IS NULL OR parent_store IS DISTINCT FROM NEW.store_id THEN
            RAISE EXCEPTION
                'Security Violation: purchase payment store_id does not match its invoice'
                USING ERRCODE = '42501';
        END IF;

    ELSIF TG_TABLE_NAME = 'purchase_returns' THEN
        SELECT s.store_id INTO parent_store
        FROM public.suppliers AS s
        WHERE s.id = NEW.supplier_id;
        IF parent_store IS NULL OR parent_store IS DISTINCT FROM NEW.store_id THEN
            RAISE EXCEPTION
                'Security Violation: purchase return store_id does not match its supplier'
                USING ERRCODE = '42501';
        END IF;
        IF NEW.po_id IS NOT NULL THEN
            SELECT p.store_id INTO parent_store
            FROM public.purchase_orders AS p
            WHERE p.id = NEW.po_id;
            IF parent_store IS NULL OR parent_store IS DISTINCT FROM NEW.store_id THEN
                RAISE EXCEPTION
                    'Security Violation: purchase return store_id does not match its purchase order'
                    USING ERRCODE = '42501';
            END IF;
        END IF;

    ELSIF TG_TABLE_NAME = 'purchase_return_items' THEN
        SELECT r.store_id INTO parent_store
        FROM public.purchase_returns AS r
        WHERE r.id = NEW.return_id;
        IF parent_store IS NULL OR parent_store IS DISTINCT FROM NEW.store_id THEN
            RAISE EXCEPTION
                'Security Violation: purchase return item store_id does not match its return'
                USING ERRCODE = '42501';
        END IF;

    ELSIF TG_TABLE_NAME = 'stock_movements' THEN
        SELECT i.store_id INTO item_store
        FROM public.inventory_items AS i
        WHERE i.id = NEW.inventory_item_id;
        IF item_store IS NULL OR item_store IS DISTINCT FROM NEW.store_id THEN
            RAISE EXCEPTION
                'Security Violation: stock movement store_id does not match its inventory item'
                USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    -- Line tables may optionally reference an inventory item. When they do,
    -- the item must belong to the same store as the line. Nested IF keeps the
    -- NEW.inventory_item_id access limited to tables that actually have it.
    IF TG_TABLE_NAME IN (
        'purchase_order_items',
        'grn_items',
        'purchase_return_items'
    ) THEN
        IF NEW.inventory_item_id IS NOT NULL THEN
            SELECT i.store_id INTO item_store
            FROM public.inventory_items AS i
            WHERE i.id = NEW.inventory_item_id;
            IF item_store IS NULL OR item_store IS DISTINCT FROM NEW.store_id THEN
                RAISE EXCEPTION
                    'Security Violation: line item inventory item belongs to a different store'
                    USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_po_store ON public.purchase_orders;
CREATE TRIGGER trg_enforce_po_store
    BEFORE INSERT OR UPDATE ON public.purchase_orders
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_child_store_matches_parent();

DROP TRIGGER IF EXISTS trg_enforce_po_items_store ON public.purchase_order_items;
CREATE TRIGGER trg_enforce_po_items_store
    BEFORE INSERT OR UPDATE ON public.purchase_order_items
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_child_store_matches_parent();

DROP TRIGGER IF EXISTS trg_enforce_grn_store ON public.goods_received_notes;
CREATE TRIGGER trg_enforce_grn_store
    BEFORE INSERT OR UPDATE ON public.goods_received_notes
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_child_store_matches_parent();

DROP TRIGGER IF EXISTS trg_enforce_grn_items_store ON public.grn_items;
CREATE TRIGGER trg_enforce_grn_items_store
    BEFORE INSERT OR UPDATE ON public.grn_items
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_child_store_matches_parent();

DROP TRIGGER IF EXISTS trg_enforce_invoices_store ON public.purchase_invoices;
CREATE TRIGGER trg_enforce_invoices_store
    BEFORE INSERT OR UPDATE ON public.purchase_invoices
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_child_store_matches_parent();

DROP TRIGGER IF EXISTS trg_enforce_payments_store ON public.purchase_payments;
CREATE TRIGGER trg_enforce_payments_store
    BEFORE INSERT OR UPDATE ON public.purchase_payments
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_child_store_matches_parent();

DROP TRIGGER IF EXISTS trg_enforce_returns_store ON public.purchase_returns;
CREATE TRIGGER trg_enforce_returns_store
    BEFORE INSERT OR UPDATE ON public.purchase_returns
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_child_store_matches_parent();

DROP TRIGGER IF EXISTS trg_enforce_return_items_store ON public.purchase_return_items;
CREATE TRIGGER trg_enforce_return_items_store
    BEFORE INSERT OR UPDATE ON public.purchase_return_items
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_child_store_matches_parent();

DROP TRIGGER IF EXISTS trg_enforce_stock_movements_store ON public.stock_movements;
CREATE TRIGGER trg_enforce_stock_movements_store
    BEFORE INSERT OR UPDATE ON public.stock_movements
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_child_store_matches_parent();

COMMENT ON FUNCTION public.enforce_child_store_matches_parent() IS
    'Rejects child rows whose store_id does not match their parent row or linked inventory item.';

COMMIT;
