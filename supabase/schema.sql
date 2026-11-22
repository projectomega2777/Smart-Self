-- KiranaAssist Database Schema for Supabase
-- Tables: stores, store_members, inventory_items
-- This file is the fresh-install schema. It intentionally mirrors the
-- authorization model in
-- supabase/migrations/20261111_secure_rls_remediation.sql.

BEGIN;

-- 1. Create stores table
CREATE TABLE IF NOT EXISTS public.stores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    address TEXT,
    upi_id TEXT,
    currency TEXT NOT NULL DEFAULT '₹',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 2. Create store_members table for staff role-based access control (RBAC)
CREATE TABLE IF NOT EXISTS public.store_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'cashier', 'staff')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    UNIQUE(store_id, user_id)
);

-- 3. Create inventory_items table
CREATE TABLE IF NOT EXISTS public.inventory_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID REFERENCES public.stores(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'General',
    barcode TEXT,
    current_stock NUMERIC(12, 2) NOT NULL DEFAULT 0,
    min_stock_threshold INTEGER NOT NULL DEFAULT 5,
    unit TEXT NOT NULL DEFAULT 'pcs', -- 'pcs', 'kg', 'g', 'L', 'ml', 'pack'
    -- Unit-aware foundation (20261119_unit_aware_foundation.sql).
    -- `unit` above stays the human-facing stock unit; these columns add the
    -- conversion metadata. Identity defaults reproduce pre-migration
    -- behaviour exactly.
    base_unit TEXT,
    stock_unit_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
    purchase_unit TEXT,
    purchase_unit_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
    sale_unit TEXT,
    sale_unit_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
    pack_size_base NUMERIC(18, 3),
    quantity_version INTEGER NOT NULL DEFAULT 1,
    cost_price NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    selling_price NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    expiry_date DATE,
    batch_number TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 4. Reconcile an existing store_members table.
-- CREATE TABLE IF NOT EXISTS does not repair a table that was created by an
-- earlier/partial deployment. The same reconciliation is applied by the
-- versioned migration; unresolvable data aborts with a clear message.
ALTER TABLE public.store_members
    ADD COLUMN IF NOT EXISTS id UUID,
    ADD COLUMN IF NOT EXISTS store_id UUID,
    ADD COLUMN IF NOT EXISTS user_id UUID,
    ADD COLUMN IF NOT EXISTS role TEXT,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ;

DO $$
DECLARE
    column_type TEXT;
BEGIN
    SELECT data_type INTO column_type
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'store_members'
       AND column_name = 'id';
    IF column_type IS DISTINCT FROM 'uuid' THEN
        RAISE EXCEPTION
            'store_members.id must be UUID, found %. Review the legacy table before applying this schema.',
            COALESCE(column_type, '<missing>');
    END IF;

    SELECT data_type INTO column_type
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'store_members'
       AND column_name = 'store_id';
    IF column_type IS DISTINCT FROM 'uuid' THEN
        RAISE EXCEPTION
            'store_members.store_id must be UUID, found %. Review the legacy table before applying this schema.',
            COALESCE(column_type, '<missing>');
    END IF;

    SELECT data_type INTO column_type
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'store_members'
       AND column_name = 'user_id';
    IF column_type IS DISTINCT FROM 'uuid' THEN
        RAISE EXCEPTION
            'store_members.user_id must be UUID, found %. Review the legacy table before applying this schema.',
            COALESCE(column_type, '<missing>');
    END IF;

    SELECT data_type INTO column_type
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'store_members'
       AND column_name = 'role';
    IF column_type IS NULL OR column_type NOT IN ('text', 'character varying') THEN
        RAISE EXCEPTION
            'store_members.role must be TEXT, found %. Review the legacy table before applying this schema.',
            COALESCE(column_type, '<missing>');
    END IF;

    SELECT data_type INTO column_type
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'store_members'
       AND column_name = 'created_at';
    IF column_type IS DISTINCT FROM 'timestamp with time zone' THEN
        RAISE EXCEPTION
            'store_members.created_at must be TIMESTAMPTZ, found %. Review the legacy table before applying this schema.',
            COALESCE(column_type, '<missing>');
    END IF;
END
$$;

UPDATE public.store_members SET id = gen_random_uuid() WHERE id IS NULL;
UPDATE public.store_members
   SET created_at = timezone('utc'::text, now())
 WHERE created_at IS NULL;

DO $$
DECLARE
    offending BIGINT;
BEGIN
    SELECT count(*) INTO offending
      FROM public.store_members WHERE store_id IS NULL;
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members schema aborted: % row(s) have NULL store_id. Assign each row to an existing store before retrying.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM public.store_members WHERE user_id IS NULL;
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members schema aborted: % row(s) have NULL user_id. Assign each row to an existing auth.users id before retrying.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM public.store_members WHERE role IS NULL;
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members schema aborted: % row(s) have NULL role. Expected owner, manager, cashier or staff.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM public.store_members
     WHERE role NOT IN ('owner', 'manager', 'cashier', 'staff');
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members schema aborted: % row(s) have a role outside (owner, manager, cashier, staff). Correct them before retrying.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM (
          SELECT id
            FROM public.store_members
           GROUP BY id
          HAVING count(*) > 1
      ) duplicates;
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members schema aborted: % duplicate id value(s) prevent the primary key from being created. De-duplicate them before retrying.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM (
          SELECT store_id, user_id
            FROM public.store_members
           GROUP BY store_id, user_id
          HAVING count(*) > 1
      ) duplicates;
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members schema aborted: % duplicate (store_id, user_id) pair(s) prevent the unique constraint from being created. Keep one membership per user per store before retrying.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM public.store_members AS m
      LEFT JOIN public.stores AS s ON s.id = m.store_id
     WHERE s.id IS NULL;
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members schema aborted: % row(s) reference a store_id that does not exist in public.stores.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM public.store_members AS m
      LEFT JOIN auth.users AS u ON u.id = m.user_id
     WHERE u.id IS NULL;
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members schema aborted: % row(s) reference a user_id that does not exist in auth.users.',
            offending;
    END IF;
END
$$;

ALTER TABLE public.store_members
    ALTER COLUMN id SET DEFAULT gen_random_uuid(),
    ALTER COLUMN id SET NOT NULL,
    ALTER COLUMN store_id SET NOT NULL,
    ALTER COLUMN user_id SET NOT NULL,
    ALTER COLUMN role SET NOT NULL,
    ALTER COLUMN created_at SET DEFAULT timezone('utc'::text, now()),
    ALTER COLUMN created_at SET NOT NULL;

DO $$
DECLARE
    id_attnum SMALLINT;
    existing_pk RECORD;
BEGIN
    SELECT attnum INTO id_attnum
      FROM pg_attribute
     WHERE attrelid = 'public.store_members'::regclass
       AND attname = 'id'
       AND NOT attisdropped;

    SELECT c.conname, c.conkey INTO existing_pk
      FROM pg_constraint AS c
     WHERE c.conrelid = 'public.store_members'::regclass
       AND c.contype = 'p'
     LIMIT 1;

    IF existing_pk.conname IS NULL THEN
        ALTER TABLE public.store_members
            ADD CONSTRAINT store_members_pkey PRIMARY KEY (id);
    ELSIF existing_pk.conkey <> ARRAY[id_attnum]::SMALLINT[] THEN
        RAISE EXCEPTION
            'store_members already has a primary key (%) that is not on (id). Align it manually before applying this schema.',
            existing_pk.conname;
    END IF;
END
$$;

DO $$
DECLARE
    store_attnum SMALLINT;
    user_attnum SMALLINT;
    expected SMALLINT[];
    has_unique BOOLEAN;
BEGIN
    SELECT attnum INTO store_attnum
      FROM pg_attribute
     WHERE attrelid = 'public.store_members'::regclass
       AND attname = 'store_id'
       AND NOT attisdropped;

    SELECT attnum INTO user_attnum
      FROM pg_attribute
     WHERE attrelid = 'public.store_members'::regclass
       AND attname = 'user_id'
       AND NOT attisdropped;

    expected := ARRAY(
        SELECT column_number
          FROM unnest(ARRAY[store_attnum, user_attnum]) AS column_number
         ORDER BY column_number
    );

    SELECT EXISTS (
        SELECT 1
          FROM pg_constraint AS c
         WHERE c.conrelid = 'public.store_members'::regclass
           AND c.contype = 'u'
           AND ARRAY(
                   SELECT column_number
                     FROM unnest(c.conkey) AS column_number
                    ORDER BY column_number
               ) = expected
    ) INTO has_unique;

    IF NOT has_unique THEN
        IF EXISTS (
            SELECT 1
              FROM pg_constraint
             WHERE conrelid = 'public.store_members'::regclass
               AND conname = 'store_members_store_id_user_id_key'
        ) THEN
            RAISE EXCEPTION
                'store_members already has a constraint named store_members_store_id_user_id_key that does not cover exactly (store_id, user_id). Align it manually before applying this schema.';
        END IF;

        ALTER TABLE public.store_members
            ADD CONSTRAINT store_members_store_id_user_id_key
            UNIQUE (store_id, user_id);
    END IF;
END
$$;

DO $$
DECLARE
    store_attnum SMALLINT;
    existing_fk RECORD;
BEGIN
    SELECT attnum INTO store_attnum
      FROM pg_attribute
     WHERE attrelid = 'public.store_members'::regclass
       AND attname = 'store_id'
       AND NOT attisdropped;

    SELECT c.conname, c.confrelid, c.confdeltype INTO existing_fk
      FROM pg_constraint AS c
     WHERE c.conrelid = 'public.store_members'::regclass
       AND c.contype = 'f'
       AND c.conkey = ARRAY[store_attnum]::SMALLINT[]
     LIMIT 1;

    IF existing_fk.conname IS NULL THEN
        ALTER TABLE public.store_members
            ADD CONSTRAINT store_members_store_id_fkey
            FOREIGN KEY (store_id) REFERENCES public.stores(id)
            ON DELETE CASCADE NOT VALID;
        ALTER TABLE public.store_members
            VALIDATE CONSTRAINT store_members_store_id_fkey;
    ELSIF existing_fk.confrelid <> 'public.stores'::regclass
          OR existing_fk.confdeltype <> 'c' THEN
        RAISE EXCEPTION
            'store_members.store_id foreign key % is not ON DELETE CASCADE to public.stores. Review tenant-deletion semantics before applying this schema.',
            existing_fk.conname;
    END IF;
END
$$;

DO $$
DECLARE
    user_attnum SMALLINT;
    existing_fk RECORD;
BEGIN
    SELECT attnum INTO user_attnum
      FROM pg_attribute
     WHERE attrelid = 'public.store_members'::regclass
       AND attname = 'user_id'
       AND NOT attisdropped;

    SELECT c.conname, c.confrelid, c.confdeltype INTO existing_fk
      FROM pg_constraint AS c
     WHERE c.conrelid = 'public.store_members'::regclass
       AND c.contype = 'f'
       AND c.conkey = ARRAY[user_attnum]::SMALLINT[]
     LIMIT 1;

    IF existing_fk.conname IS NULL THEN
        ALTER TABLE public.store_members
            ADD CONSTRAINT store_members_user_id_fkey
            FOREIGN KEY (user_id) REFERENCES auth.users(id)
            ON DELETE CASCADE NOT VALID;
        ALTER TABLE public.store_members
            VALIDATE CONSTRAINT store_members_user_id_fkey;
    ELSIF existing_fk.confrelid <> 'auth.users'::regclass
          OR existing_fk.confdeltype <> 'c' THEN
        RAISE EXCEPTION
            'store_members.user_id foreign key % is not ON DELETE CASCADE to auth.users. Review account-deletion semantics before applying this schema.',
            existing_fk.conname;
    END IF;
END
$$;

ALTER TABLE public.store_members
    DROP CONSTRAINT IF EXISTS store_members_role_check;
ALTER TABLE public.store_members
    ADD CONSTRAINT store_members_role_check
    CHECK (role IN ('owner', 'manager', 'cashier', 'staff')) NOT VALID;
ALTER TABLE public.store_members
    VALIDATE CONSTRAINT store_members_role_check;

-- 5. Verify the stores.owner_id deletion chain.
DO $$
DECLARE
    column_type TEXT;
    owner_attnum SMALLINT;
    existing_fk RECORD;
    orphan_count BIGINT;
BEGIN
    SELECT data_type INTO column_type
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'stores'
       AND column_name = 'owner_id';
    IF column_type IS DISTINCT FROM 'uuid' THEN
        RAISE EXCEPTION
            'public.stores.owner_id must be UUID, found %. Review the legacy table before applying this schema.',
            COALESCE(column_type, '<missing>');
    END IF;

    SELECT attnum INTO owner_attnum
      FROM pg_attribute
     WHERE attrelid = 'public.stores'::regclass
       AND attname = 'owner_id'
       AND NOT attisdropped;

    SELECT c.conname, c.confrelid, c.confdeltype INTO existing_fk
      FROM pg_constraint AS c
     WHERE c.conrelid = 'public.stores'::regclass
       AND c.contype = 'f'
       AND c.conkey = ARRAY[owner_attnum]::SMALLINT[]
     LIMIT 1;

    IF existing_fk.conname IS NULL THEN
        SELECT count(*) INTO orphan_count
          FROM public.stores AS s
          LEFT JOIN auth.users AS u ON u.id = s.owner_id
         WHERE s.owner_id IS NOT NULL
           AND u.id IS NULL;
        IF orphan_count > 0 THEN
            RAISE EXCEPTION
                'stores.owner_id has % value(s) that do not reference auth.users. Repair them before applying this schema.',
                orphan_count;
        END IF;

        ALTER TABLE public.stores
            ADD CONSTRAINT stores_owner_id_fkey
            FOREIGN KEY (owner_id) REFERENCES auth.users(id)
            ON DELETE CASCADE NOT VALID;
        ALTER TABLE public.stores
            VALIDATE CONSTRAINT stores_owner_id_fkey;
    ELSIF existing_fk.confrelid <> 'auth.users'::regclass
          OR existing_fk.confdeltype <> 'c' THEN
        RAISE EXCEPTION
            'stores.owner_id foreign key % is not ON DELETE CASCADE to auth.users. Deleting an owner account would not clean up their stores. Review the account-deletion requirements before applying this schema.',
            existing_fk.conname;
    END IF;
END
$$;

-- 6. Add Indexes for performance
CREATE INDEX IF NOT EXISTS idx_inventory_store_id ON public.inventory_items(store_id);
CREATE INDEX IF NOT EXISTS idx_inventory_expiry_date ON public.inventory_items(expiry_date);
CREATE INDEX IF NOT EXISTS idx_inventory_current_stock ON public.inventory_items(current_stock);
CREATE INDEX IF NOT EXISTS idx_inventory_category ON public.inventory_items(category);
CREATE INDEX IF NOT EXISTS idx_store_members_store_id ON public.store_members(store_id);
CREATE INDEX IF NOT EXISTS idx_store_members_user_id ON public.store_members(user_id);
CREATE INDEX IF NOT EXISTS idx_store_members_user_store ON public.store_members(user_id, store_id);
CREATE INDEX IF NOT EXISTS idx_stores_owner_id ON public.stores(owner_id);

-- 6b. Roster metadata required by the hardened membership helpers.
-- These are additive so this file can be re-run on an installation that
-- predates 20261116. `status` defaults to active, matching existing membership
-- semantics before the member-management migration.
ALTER TABLE public.store_members
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS display_name TEXT,
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

UPDATE public.store_members
   SET status = 'active'
 WHERE status IS NULL;

-- 6c. Unit-aware inventory foundation.
-- Additive metadata only: no existing balance or unit is changed. Identity
-- defaults reproduce the pre-migration behaviour exactly:
--   kg -> base g (factor 1000), L -> base ml (factor 1000),
--   g/ml/pcs -> factor 1, package units without a size -> count, factor 1.
ALTER TABLE public.inventory_items
    ADD COLUMN IF NOT EXISTS base_unit TEXT,
    ADD COLUMN IF NOT EXISTS stock_unit_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS purchase_unit TEXT,
    ADD COLUMN IF NOT EXISTS purchase_unit_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS sale_unit TEXT,
    ADD COLUMN IF NOT EXISTS sale_unit_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS pack_size_base NUMERIC(18, 3),
    ADD COLUMN IF NOT EXISTS quantity_version INTEGER NOT NULL DEFAULT 1;

-- Guarded by `base_unit IS NULL` so a re-run never overwrites a factor that
-- an operator has deliberately configured.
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
BEGIN
    stock_base := CASE
        WHEN lower(NEW.unit) IN ('kg', 'g') THEN 'g'
        WHEN lower(NEW.unit) IN ('l', 'ml') THEN 'ml'
        WHEN NEW.base_unit IN ('g', 'ml') THEN NEW.base_unit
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

    IF lower(NEW.unit) IN ('kg', 'l') THEN
        NEW.stock_unit_factor := 1000;
    ELSIF lower(NEW.unit) IN ('g', 'ml', 'pcs') THEN
        NEW.stock_unit_factor := 1;
    ELSIF NEW.pack_size_base IS NOT NULL AND NEW.pack_size_base > 0 THEN
        NEW.stock_unit_factor := NEW.pack_size_base;
    ELSIF NEW.stock_unit_factor IS NULL OR NEW.stock_unit_factor <= 0 THEN
        NEW.stock_unit_factor := 1;
    END IF;

    NEW.purchase_unit := COALESCE(NEW.purchase_unit, NEW.unit);
    NEW.sale_unit := COALESCE(NEW.sale_unit, NEW.unit);

    purchase_factor := CASE
        WHEN lower(NEW.purchase_unit) IN ('kg', 'l') THEN 1000
        WHEN lower(NEW.purchase_unit) IN ('g', 'ml', 'pcs') THEN 1
        WHEN NEW.pack_size_base IS NOT NULL AND NEW.pack_size_base > 0 THEN NEW.pack_size_base
        ELSE COALESCE(NULLIF(NEW.purchase_unit_factor, 0), 1)
    END;

    sale_factor := CASE
        WHEN lower(NEW.sale_unit) IN ('kg', 'l') THEN 1000
        WHEN lower(NEW.sale_unit) IN ('g', 'ml', 'pcs') THEN 1
        WHEN NEW.pack_size_base IS NOT NULL AND NEW.pack_size_base > 0 THEN NEW.pack_size_base
        ELSE COALESCE(NULLIF(NEW.sale_unit_factor, 0), 1)
    END;

    NEW.purchase_unit_factor := purchase_factor;
    NEW.sale_unit_factor := sale_factor;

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

-- Constraints are NOT VALID so legacy rows are never rewritten by the schema
-- file. They are enforced for every new write. Validate them only after the
-- audit queries in UNIT_AWARE_INVENTORY_AUDIT.md pass on real data.
DO $$
BEGIN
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
                OR unit IN ('pack', 'box', 'bag', 'pouch', 'cup')
            )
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
END
$$;

-- 7. Enable Row Level Security (RLS) on all tables
-- FORCE RLS is intentionally not used: the SECURITY DEFINER helpers below
-- run as the table owner and must read the membership table without RLS.
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;

-- 8. Remove every existing policy on the protected tables.
-- PostgreSQL ORs permissive policies together, so one leftover public policy
-- re-opens the table. Dropping from the catalog also removes ad-hoc policies.
DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT schemaname, tablename, policyname
        FROM pg_catalog.pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('stores', 'store_members', 'inventory_items')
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

-- 9. Authorization helpers in the non-exposed private schema.
-- A policy on store_members that sub-selects store_members recurses forever.
-- These SECURITY DEFINER helpers avoid that by reading the tables as the
-- owner, with a fixed empty search_path and fully qualified identifiers.
-- PostgREST exposes functions from public, not private. No schema USAGE is
-- granted; EXECUTE for authenticated is sufficient for policy evaluation.
CREATE SCHEMA IF NOT EXISTS private;

REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE ALL ON SCHEMA private FROM anon;
REVOKE ALL ON SCHEMA private FROM authenticated;

COMMENT ON SCHEMA private IS
    'Internal KiranaAssist authorization helpers. Never add this schema to the Supabase API exposed schema list.';

CREATE OR REPLACE FUNCTION private.is_store_owner(target_store_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.stores AS s
        WHERE s.id = target_store_id
          AND s.owner_id = auth.uid()
    );
$$;

CREATE OR REPLACE FUNCTION private.is_store_member(target_store_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.store_members AS m
        WHERE m.store_id = target_store_id
          AND m.user_id = auth.uid()
          AND m.status = 'active'
    );
$$;

CREATE OR REPLACE FUNCTION private.has_store_role(target_store_id UUID, allowed_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.store_members AS m
        WHERE m.store_id = target_store_id
          AND m.user_id = auth.uid()
          AND m.status = 'active'
          AND m.role = ANY (allowed_roles)
    );
$$;

REVOKE ALL ON FUNCTION private.is_store_owner(UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.is_store_member(UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.has_store_role(UUID, TEXT[])
    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION private.is_store_owner(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_store_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.has_store_role(UUID, TEXT[]) TO authenticated;

DROP FUNCTION IF EXISTS public.is_store_owner(UUID);
DROP FUNCTION IF EXISTS public.is_store_member(UUID);
DROP FUNCTION IF EXISTS public.has_store_role(UUID, TEXT[]);

-- 10. Policies: stores
CREATE POLICY "stores_select_policy" ON public.stores
    FOR SELECT TO authenticated
    USING (
        owner_id = auth.uid()
        OR private.is_store_member(id)
    );

CREATE POLICY "stores_insert_policy" ON public.stores
    FOR INSERT TO authenticated
    WITH CHECK (owner_id = auth.uid());

CREATE POLICY "stores_update_policy" ON public.stores
    FOR UPDATE TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

CREATE POLICY "stores_delete_policy" ON public.stores
    FOR DELETE TO authenticated
    USING (owner_id = auth.uid());

-- 11. Policies: store_members
-- Roster privacy option B: the primary owner sees the full roster; every other
-- member sees only their own row. Do not widen this to is_store_member(); that
-- would disclose every coworker's email to every employee.
CREATE POLICY "store_members_select_policy" ON public.store_members
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR user_id = auth.uid()
    );

CREATE POLICY "store_members_insert_policy" ON public.store_members
    FOR INSERT TO authenticated
    WITH CHECK (private.is_store_owner(store_id));

CREATE POLICY "store_members_update_policy" ON public.store_members
    FOR UPDATE TO authenticated
    USING (private.is_store_owner(store_id))
    WITH CHECK (private.is_store_owner(store_id));

-- Employees must never delete their own membership. Removal is owner-only.
-- A baseline re-run must not restore `OR user_id = auth.uid()` here.
CREATE POLICY "store_members_delete_policy" ON public.store_members
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- 12. Policies: inventory_items
CREATE POLICY "inventory_items_select_policy" ON public.inventory_items
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

CREATE POLICY "inventory_items_insert_policy" ON public.inventory_items
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

CREATE POLICY "inventory_items_update_policy" ON public.inventory_items
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    )
    WITH CHECK (
        private.is_store_owner(store_id)
        OR private.is_store_member(store_id)
    );

CREATE POLICY "inventory_items_delete_policy" ON public.inventory_items
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR private.has_store_role(store_id, ARRAY['owner', 'manager']::TEXT[])
    );

-- 13. Trigger to guarantee store_id immutability (prevent tenant reassignment)
-- IS DISTINCT FROM also blocks moving an item to NULL.
CREATE OR REPLACE FUNCTION public.prevent_inventory_store_id_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF NEW.store_id IS DISTINCT FROM OLD.store_id THEN
        RAISE EXCEPTION
            'Security Violation: Cannot reassign inventory item from store_id % to %',
            OLD.store_id, NEW.store_id
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_inventory_store_id_change ON public.inventory_items;
CREATE TRIGGER trg_prevent_inventory_store_id_change
    BEFORE UPDATE ON public.inventory_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_inventory_store_id_change();

-- 14. Table privileges: RLS does not protect TRUNCATE. Grant only DML to
-- authenticated clients and keep full access for the server-side role.
REVOKE ALL ON TABLE public.stores, public.store_members, public.inventory_items
    FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE public.stores, public.store_members, public.inventory_items
    TO authenticated;

GRANT ALL
    ON TABLE public.stores, public.store_members, public.inventory_items
    TO service_role;

COMMIT;
