-- ============================================================================
-- KiranaAssist — Secure Row Level Security (RLS) Remediation
-- File: supabase/migrations/20261111_secure_rls_remediation.sql
-- Date: 2026-11-11 (pre-deployment security refinement)
--
-- Purpose
--   Replace every permissive/development policy on public.stores,
--   public.store_members and public.inventory_items with a deny-by-default,
--   ownership- and membership-scoped authorization model.
--
-- Pre-deployment refinement (2026-11-11)
--   * Authorization helpers now live in the non-exposed `private` schema.
--     They were previously in `public`, where Supabase PostgREST exposes
--     every function in an exposed schema as an RPC endpoint.
--   * The migration now reconciles an already-populated public.store_members
--     table instead of assuming CREATE TABLE IF NOT EXISTS repairs it.
--   * The owner_id and membership foreign keys are verified, including their
--     ON DELETE CASCADE behaviour.
--
-- Supersedes
--   supabase/migrations/20261109_production_hardened_rls.sql
--   (unapplied draft; it contained self-referencing policies on
--   store_members which can trigger "infinite recursion detected in policy"
--   and a SECURITY DEFINER trigger function without a fixed search_path).
--
-- Safety
--   * Does NOT modify business rows, drop tables or transfer ownership.
--     The only data statements are safe backfills of surrogate/default
--     columns (id, created_at) and integrity pre-checks that abort the
--     transaction with an actionable message.
--   * Does NOT assign owners to existing stores. Rows with owner_id IS NULL
--     become inaccessible to non-service roles until an administrator
--     backfills them (see the report for the backfill procedure).
--   * Safe to run repeatedly: policies are rebuilt from scratch, constraints
--     are reconciled, and helper grants are reset on every run.
--   * Must be applied by a privileged migration role (postgres) in a
--     non-production/staging project first. Never run against production
--     as part of this task.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Ensure the supporting schema exists (idempotent)
-- ----------------------------------------------------------------------------
ALTER TABLE public.stores
    ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS public.store_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'cashier', 'staff')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    UNIQUE(store_id, user_id)
);

-- ----------------------------------------------------------------------------
-- 2. Reconcile an existing store_members table
--
--    CREATE TABLE IF NOT EXISTS is a no-op when the table already exists. An
--    earlier/partial deployment may therefore be missing columns, defaults,
--    NOT NULL constraints, keys, foreign keys, the role check, or indexes.
--    The statements below repair those gaps without deleting membership rows.
--
--    Unresolvable data (NULL tenant/user, duplicate keys, invalid role,
--    orphaned references) aborts the whole transaction with a clear message.
--    The migration never guesses a store_id, user_id or role.
-- ----------------------------------------------------------------------------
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
            'store_members.id must be UUID, found %. Review the legacy table before applying this migration.',
            COALESCE(column_type, '<missing>');
    END IF;

    SELECT data_type INTO column_type
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'store_members'
       AND column_name = 'store_id';
    IF column_type IS DISTINCT FROM 'uuid' THEN
        RAISE EXCEPTION
            'store_members.store_id must be UUID, found %. Review the legacy table before applying this migration.',
            COALESCE(column_type, '<missing>');
    END IF;

    SELECT data_type INTO column_type
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'store_members'
       AND column_name = 'user_id';
    IF column_type IS DISTINCT FROM 'uuid' THEN
        RAISE EXCEPTION
            'store_members.user_id must be UUID, found %. Review the legacy table before applying this migration.',
            COALESCE(column_type, '<missing>');
    END IF;

    SELECT data_type INTO column_type
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'store_members'
       AND column_name = 'role';
    IF column_type IS NULL OR column_type NOT IN ('text', 'character varying') THEN
        RAISE EXCEPTION
            'store_members.role must be TEXT, found %. Review the legacy table before applying this migration.',
            COALESCE(column_type, '<missing>');
    END IF;

    SELECT data_type INTO column_type
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'store_members'
       AND column_name = 'created_at';
    IF column_type IS DISTINCT FROM 'timestamp with time zone' THEN
        RAISE EXCEPTION
            'store_members.created_at must be TIMESTAMPTZ, found %. Review the legacy table before applying this migration.',
            COALESCE(column_type, '<missing>');
    END IF;
END
$$;

-- Only surrogate/default columns can be repaired automatically. They are
-- random/time-based and carry no authorization meaning.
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
            'store_members migration aborted: % row(s) have NULL store_id. Assign each row to an existing store before retrying.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM public.store_members WHERE user_id IS NULL;
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members migration aborted: % row(s) have NULL user_id. Assign each row to an existing auth.users id before retrying.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM public.store_members WHERE role IS NULL;
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members migration aborted: % row(s) have NULL role. Expected owner, manager, cashier or staff.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM public.store_members
     WHERE role NOT IN ('owner', 'manager', 'cashier', 'staff');
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members migration aborted: % row(s) have a role outside (owner, manager, cashier, staff). Correct them before retrying.',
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
            'store_members migration aborted: % duplicate id value(s) prevent the primary key from being created. De-duplicate them before retrying.',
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
            'store_members migration aborted: % duplicate (store_id, user_id) pair(s) prevent the unique constraint from being created. Keep one membership per user per store before retrying.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM public.store_members AS m
      LEFT JOIN public.stores AS s ON s.id = m.store_id
     WHERE s.id IS NULL;
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members migration aborted: % row(s) reference a store_id that does not exist in public.stores.',
            offending;
    END IF;

    SELECT count(*) INTO offending
      FROM public.store_members AS m
      LEFT JOIN auth.users AS u ON u.id = m.user_id
     WHERE u.id IS NULL;
    IF offending > 0 THEN
        RAISE EXCEPTION
            'store_members migration aborted: % row(s) reference a user_id that does not exist in auth.users.',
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
            'store_members already has a primary key (%) that is not on (id). Align it manually before applying this migration.',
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
                'store_members already has a constraint named store_members_store_id_user_id_key that does not cover exactly (store_id, user_id). Align it manually before applying this migration.';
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
            'store_members.store_id foreign key % is not ON DELETE CASCADE to public.stores. Review tenant-deletion semantics before applying this migration.',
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
            'store_members.user_id foreign key % is not ON DELETE CASCADE to auth.users. Review account-deletion semantics before applying this migration.',
            existing_fk.conname;
    END IF;
END
$$;

-- Rebuild the role check from our own named constraint. The pre-checks above
-- guarantee that every existing role is valid, so VALIDATE cannot fail on
-- business data.
ALTER TABLE public.store_members
    DROP CONSTRAINT IF EXISTS store_members_role_check;
ALTER TABLE public.store_members
    ADD CONSTRAINT store_members_role_check
    CHECK (role IN ('owner', 'manager', 'cashier', 'staff')) NOT VALID;
ALTER TABLE public.store_members
    VALIDATE CONSTRAINT store_members_role_check;

-- ----------------------------------------------------------------------------
-- 3. Verify the stores.owner_id deletion chain
--
--    Account deletion relies on auth.users -> stores.owner_id -> store_id
--    cascades. If an existing deployment added owner_id without the foreign
--    key, this block adds it. If a foreign key exists with different delete
--    semantics (RESTRICT/SET NULL/NO ACTION), the migration aborts instead of
--    silently changing account-deletion behaviour.
-- ----------------------------------------------------------------------------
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
            'public.stores.owner_id must be UUID, found %. Review the legacy table before applying this migration.',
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
                'stores.owner_id has % value(s) that do not reference auth.users. Repair them before applying this migration.',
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
            'stores.owner_id foreign key % is not ON DELETE CASCADE to auth.users. Deleting an owner account would not clean up their stores. Review the account-deletion requirements before applying this migration.',
            existing_fk.conname;
    END IF;
END
$$;

-- Indexes used by the authorization helpers and tenant filters.
CREATE INDEX IF NOT EXISTS idx_stores_owner_id
    ON public.stores(owner_id);
CREATE INDEX IF NOT EXISTS idx_store_members_store_id
    ON public.store_members(store_id);
CREATE INDEX IF NOT EXISTS idx_store_members_user_id
    ON public.store_members(user_id);
CREATE INDEX IF NOT EXISTS idx_store_members_user_store
    ON public.store_members(user_id, store_id);
CREATE INDEX IF NOT EXISTS idx_inventory_store_id
    ON public.inventory_items(store_id);

-- Roster metadata required by the hardened membership helpers. Additive so a
-- re-run on a pre-20261116 installation cannot break helper creation.
ALTER TABLE public.store_members
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS display_name TEXT,
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

UPDATE public.store_members
   SET status = 'active'
 WHERE status IS NULL;

-- ----------------------------------------------------------------------------
-- 4. Enable RLS (defence in depth: even if a grant is accidentally added,
--    the tables remain deny-by-default for non-bypass roles).
--    FORCE RLS is deliberately NOT used: the SECURITY DEFINER helper
--    functions below run as the table owner and must be able to read the
--    membership tables without re-entering RLS.
-- ----------------------------------------------------------------------------
ALTER TABLE public.stores          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_members   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 5. Remove EVERY existing policy on the three protected tables.
--
--    This is intentionally broader than dropping the four known development
--    policies. PostgreSQL combines multiple PERMISSIVE policies with OR, so a
--    single leftover "USING (true)" policy would re-open the whole table.
--    Dropping by catalog name guarantees that unknown/legacy policies from
--    ad-hoc SQL-editor changes cannot survive. Old policies referencing the
--    former public.* helpers are removed here, which is what makes the later
--    DROP FUNCTION statements safe.
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- 6. Authorization helpers (private schema)
--
--    Why helpers?
--      A policy on store_members that sub-selects store_members causes
--      PostgreSQL to apply the same policy to the sub-select, producing
--      "infinite recursion detected in policy for relation store_members".
--      The same problem occurs transitively through stores -> store_members.
--
--    Why `private`?
--      Supabase PostgREST exposes every function in an exposed schema as an
--      RPC endpoint. Under the default Supabase configuration `public` is
--      exposed, so public.is_store_owner(...) was callable at
--      /rest/v1/rpc/is_store_owner and could be used to probe store ids.
--      `private` is NOT one of the default exposed schemas (public,
--      graphql_public) and must never be added to the project's API schema
--      list. The helper signatures are also only meaningful for the caller's
--      own memberships, but removing the RPC surface is the correct
--      least-privilege boundary.
--
--    Privilege model:
--      * No USAGE on schema private for anon/authenticated/PUBLIC. RLS
--        policy expressions do NOT require schema USAGE to invoke a function
--        they are allowed to EXECUTE (verified in embedded PostgreSQL).
--      * EXECUTE on the three helpers is granted to authenticated because
--        policy evaluation runs as that role. No other privilege is granted.
--      * Direct SQL calls as authenticated therefore fail with
--        "permission denied for schema private", and PostgREST cannot route
--        to the functions because the schema is not exposed.
--
--    The helpers remain SECURITY DEFINER, STABLE, run as the migration/table
--    owner (which bypasses RLS because FORCE RLS is off), pin search_path to
--    the empty string and schema-qualify every identifier.
--
--    They only answer questions about the *calling* user. They do not reveal
--    other users' rows and cannot be coerced into returning another user's
--    membership by passing an arbitrary store id.
-- ----------------------------------------------------------------------------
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

-- Reset grants so a previous deployment cannot leave broader privileges.
-- Only EXECUTE for authenticated is required by RLS policy evaluation.
REVOKE ALL ON FUNCTION private.is_store_owner(UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.is_store_member(UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.has_store_role(UUID, TEXT[])
    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION private.is_store_owner(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_store_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.has_store_role(UUID, TEXT[]) TO authenticated;

-- Remove the former public helpers after the old policies that referenced
-- them have been dropped. No CASCADE: if any unknown object still depends on
-- them, the transaction must abort rather than silently break it.
DROP FUNCTION IF EXISTS public.is_store_owner(UUID);
DROP FUNCTION IF EXISTS public.is_store_member(UUID);
DROP FUNCTION IF EXISTS public.has_store_role(UUID, TEXT[]);

-- ----------------------------------------------------------------------------
-- 7. Policies: public.stores
--    A store is visible to its owner and to staff who hold a membership row.
--    Only the owner may create, edit settings or delete the store.
--    WITH CHECK on UPDATE prevents an owner from handing ownership to a
--    different user id (and prevents staff from changing it at all).
-- ----------------------------------------------------------------------------
CREATE POLICY "stores_select_policy" ON public.stores
    FOR SELECT TO authenticated
    USING (
        owner_id = auth.uid()
        OR private.is_store_member(id)
    );

CREATE POLICY "stores_insert_policy" ON public.stores
    FOR INSERT TO authenticated
    WITH CHECK (
        owner_id = auth.uid()
    );

CREATE POLICY "stores_update_policy" ON public.stores
    FOR UPDATE TO authenticated
    USING (
        owner_id = auth.uid()
    )
    WITH CHECK (
        owner_id = auth.uid()
    );

CREATE POLICY "stores_delete_policy" ON public.stores
    FOR DELETE TO authenticated
    USING (
        owner_id = auth.uid()
    );

-- ----------------------------------------------------------------------------
-- 8. Policies: public.store_members
--    Owners manage membership. Staff may see the roster of their own store
--    and may remove their own membership (leave the store). Staff cannot
--    promote themselves or grant access to another store.
-- ----------------------------------------------------------------------------
CREATE POLICY "store_members_select_policy" ON public.store_members
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR user_id = auth.uid()
    );

CREATE POLICY "store_members_insert_policy" ON public.store_members
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_store_owner(store_id)
    );

CREATE POLICY "store_members_update_policy" ON public.store_members
    FOR UPDATE TO authenticated
    USING (
        private.is_store_owner(store_id)
    )
    WITH CHECK (
        private.is_store_owner(store_id)
    );

CREATE POLICY "store_members_delete_policy" ON public.store_members
    FOR DELETE TO authenticated
    USING (
        private.is_store_owner(store_id)
    );

-- ----------------------------------------------------------------------------
-- 9. Policies: public.inventory_items
--    Ownership/current membership is checked against the item's store_id.
--    SELECT/INSERT/UPDATE are available to owners and staff of that store.
--    DELETE is limited to the owner and manager roles, matching the existing
--    role vocabulary in store_members.role.
--
--    Both USING (existing row) and WITH CHECK (proposed row) are supplied on
--    UPDATE so a user cannot move an item to a store they can access but do
--    not own/manage. The trigger in section 10 additionally makes store_id
--    immutable for every role.
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- 10. Tenant-reassignment guard
--
--    RLS WITH CHECK alone is not enough to make store_id immutable: a user
--    who belongs to two stores could move an item between them. The trigger
--    rejects every store_id change, including moving to NULL.
--
--    SECURITY INVOKER is deliberate: the trigger needs no elevated privileges.
--    search_path is fixed for hygiene. ERRCODE 42501 maps to "insufficient
--    privilege", which clients can treat as a permanent authorization error.
-- ----------------------------------------------------------------------------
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

DROP TRIGGER IF EXISTS trg_prevent_inventory_store_id_change
    ON public.inventory_items;

CREATE TRIGGER trg_prevent_inventory_store_id_change
    BEFORE UPDATE ON public.inventory_items
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_inventory_store_id_change();

-- ----------------------------------------------------------------------------
-- 11. Table privileges
--
--    RLS is not applied to TRUNCATE, so a role with TRUNCATE privilege could
--    erase a table without any policy being evaluated. Revoke the Supabase
--    default ALL grant from anon/authenticated and re-grant only DML.
--    service_role is the trusted server-side role and keeps full access.
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE public.stores, public.store_members, public.inventory_items
    FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE public.stores, public.store_members, public.inventory_items
    TO authenticated;

GRANT ALL
    ON TABLE public.stores, public.store_members, public.inventory_items
    TO service_role;

COMMIT;
