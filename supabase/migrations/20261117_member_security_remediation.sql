-- ============================================================================
-- KiranaAssist — Member Security Remediation (forward-only)
-- File: supabase/migrations/20261117_member_security_remediation.sql
-- Date: 2026-11-17
--
-- STATUS: STAGED — NOT APPLIED.
--   This migration has not been executed against any Supabase project. Apply it
--   in a dedicated, non-production staging project first, after the files below,
--   and only with explicit approval. Do not run it against production.
--
-- Requires (in order):
--   1. supabase/schema.sql
--   2. supabase/migrations/20261111_secure_rls_remediation.sql
--   3. supabase/migrations/20261116_member_management.sql
--
-- Why a forward-only migration exists
--   `20261116_member_management.sql` was staged but not approved. Some copies may
--   already have been applied to a staging/dev database, so editing that file is
--   not sufficient. This migration reconciles an existing installation with the
--   hardened model and is safe to run more than once.
--
-- Findings addressed
--   F-01  Catalog-wide reconciliation of store_members policies; no DELETE
--         policy may contain `user_id = auth.uid()`.
--   F-02  Invitation acceptance requires a confirmed, non-deleted, non-banned
--         email. The helper fails closed when the Auth schema is incomplete.
--   F-03  `owner` is no longer an assignable invitation/role-change value.
--         Only the row whose user_id = stores.owner_id may hold role = 'owner'.
--         stores.owner_id is immutable outside a controlled admin procedure.
--   F-04  Roster SELECT is primary owner OR self (option B). Coworker emails are
--         no longer readable by every employee.
--   F-05  The unused invitation token is removed. Authorization is the
--         invitation UUID plus the verified email of the caller.
--   F-06  The primary-owner delete guard is a deferred constraint trigger. It
--         blocks a direct membership delete but allows store/account cascades.
--   F-07  store_invitations is reconciled column-by-column and validated before
--         dependent RPCs/policies are created.
--   F-08  Forward-only. Rollback is documented in the remediation report and
--         must never restore the permissive self-delete policy.
--   F-10  Guard triggers are SECURITY DEFINER, search_path pinned, and their
--         EXECUTE privilege is revoked.
--   F-11  accept_store_invitation(uuid) requires an explicit invitation id.
--   F-12  `status = 'active'` is enforced by the membership helpers.
--   F-13  store_members.email is normalized on insert/update and constrained.
--   F-14  revoke_store_invitation looks up ownership first; accepted_by_email
--         preserves audit evidence; direct owner INSERT is guarded.
--
-- Safety
--   * One transaction. A failure rolls back all changes.
--   * No production connection, no Supabase API call, and no service-role
--     credential is used by this file or by the client.
--   * Existing stores.owner_id values are preserved. Non-primary legacy
--     `role = 'owner'` labels are repaired to `manager`; the legitimate primary
--     owner membership is not modified.
--   * The migration does not disable RLS and does not grant TRUNCATE.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. Preconditions
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('public.store_members') IS NULL
       OR to_regclass('public.stores') IS NULL
       OR to_regclass('public.store_invitations') IS NULL THEN
        RAISE EXCEPTION
            'member security remediation requires stores, store_members and store_invitations; apply schema.sql, 20261111 and 20261116 first';
    END IF;

    IF to_regprocedure('private.is_store_owner(uuid)') IS NULL
       OR to_regprocedure('private.member_current_email()') IS NULL THEN
        RAISE EXCEPTION
            'member security remediation requires the private authorization helpers; apply 20261111 and 20261116 first';
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM information_schema.columns
         WHERE table_schema = 'auth'
           AND table_name = 'users'
           AND column_name = 'email'
    ) THEN
        RAISE EXCEPTION
            'member security remediation requires auth.users.email for invitation identity; verify the Supabase Auth schema before applying';
    END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 1. Drop dependent RPCs and guard triggers before changing table shapes.
--    The whole migration is transactional, so callers never observe a gap.
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_guard_store_membership_insert
    ON public.store_members;
DROP TRIGGER IF EXISTS trg_guard_store_membership_update
    ON public.store_members;
DROP TRIGGER IF EXISTS trg_guard_store_membership_delete
    ON public.store_members;
DROP TRIGGER IF EXISTS trg_guard_store_owner_id
    ON public.stores;

DROP FUNCTION IF EXISTS public.guard_store_membership_insert();
DROP FUNCTION IF EXISTS public.guard_store_membership_update();
DROP FUNCTION IF EXISTS public.guard_store_membership_delete();
DROP FUNCTION IF EXISTS public.guard_store_owner_id();

DROP FUNCTION IF EXISTS public.invite_store_member_by_email(UUID, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.revoke_store_invitation(UUID);
DROP FUNCTION IF EXISTS public.my_store_invitations();
DROP FUNCTION IF EXISTS public.accept_store_invitation(UUID);

-- ----------------------------------------------------------------------------
-- 2. Reconcile public.store_invitations
--
--    `CREATE TABLE IF NOT EXISTS` alone cannot repair a pre-existing table.
--    Add every expected column, repair legacy values, validate the shape, and
--    only then create the unique index and constraints that the RPCs assume.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.store_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    role TEXT NOT NULL,
    invited_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    expires_at TIMESTAMPTZ NOT NULL
        DEFAULT (timezone('utc'::text, now()) + interval '7 days'),
    accepted_at TIMESTAMPTZ,
    accepted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    accepted_by_email TEXT
);

ALTER TABLE public.store_invitations
    ADD COLUMN IF NOT EXISTS store_id UUID,
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS role TEXT,
    ADD COLUMN IF NOT EXISTS invited_by UUID,
    ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ
        DEFAULT (timezone('utc'::text, now()) + interval '7 days'),
    ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS accepted_by UUID,
    ADD COLUMN IF NOT EXISTS accepted_by_email TEXT;

-- The token was generated but never validated anywhere in the application.
-- Option A from the review: remove it. The invitation UUID plus the verified
-- caller email is the capability; no bearer secret is stored or exposed.
ALTER TABLE public.store_invitations
    DROP COLUMN IF EXISTS token;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'store_invitations'
           AND column_name = 'id'
    ) THEN
        RAISE EXCEPTION
            'store_invitations.id is missing; repair or archive the incompatible table before applying this migration';
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM pg_catalog.pg_constraint
         WHERE conrelid = 'public.store_invitations'::regclass
           AND contype = 'p'
    ) THEN
        RAISE EXCEPTION
            'store_invitations has no primary key; repair the incompatible table before applying this migration';
    END IF;
END
$$;

UPDATE public.store_invitations
   SET email = lower(btrim(email))
 WHERE email IS NOT NULL
   AND email IS DISTINCT FROM lower(btrim(email));

UPDATE public.store_invitations
   SET status = 'pending'
 WHERE status IS NULL;

UPDATE public.store_invitations
   SET created_at = timezone('utc'::text, now())
 WHERE created_at IS NULL;

UPDATE public.store_invitations
   SET expires_at = created_at + interval '7 days'
 WHERE expires_at IS NULL;

UPDATE public.store_invitations
   SET accepted_by_email = COALESCE(
           accepted_by_email,
           (
               SELECT lower(btrim(u.email))
                 FROM auth.users AS u
                WHERE u.id = store_invitations.accepted_by
           )
       )
 WHERE accepted_by IS NOT NULL
   AND accepted_by_email IS NULL;

-- Preserve audit evidence when the accepting account is later deleted.
-- Legacy `owner` invitations are revoked while pending and relabelled as
-- manager. `owner` is never an assignable invitation role.
UPDATE public.store_invitations
   SET status = 'revoked'
 WHERE role = 'owner'
   AND status = 'pending';

UPDATE public.store_invitations
   SET role = 'manager'
 WHERE role = 'owner';

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM public.store_invitations
         WHERE email IS NULL
            OR pg_catalog.btrim(email) = ''
            OR role IS NULL
            OR role NOT IN ('manager', 'cashier', 'staff')
            OR invited_by IS NULL
            OR status IS NULL
            OR status NOT IN ('pending', 'accepted', 'revoked', 'expired')
            OR expires_at IS NULL
    ) THEN
        RAISE EXCEPTION
            'store_invitations contains rows that cannot be reconciled (missing email/role/inviter/status or invalid role/status); repair the data before applying this migration';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM public.store_invitations
         WHERE status = 'pending'
         GROUP BY store_id, lower(pg_catalog.btrim(email))
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION
            'store_invitations contains duplicate pending invitations for the same store and email; revoke or archive the duplicates before applying this migration';
    END IF;
END
$$;

ALTER TABLE public.store_invitations
    ALTER COLUMN id SET NOT NULL,
    ALTER COLUMN store_id SET NOT NULL,
    ALTER COLUMN email SET NOT NULL,
    ALTER COLUMN role SET NOT NULL,
    ALTER COLUMN invited_by SET NOT NULL,
    ALTER COLUMN status SET NOT NULL,
    ALTER COLUMN status SET DEFAULT 'pending',
    ALTER COLUMN created_at SET NOT NULL,
    ALTER COLUMN created_at SET DEFAULT timezone('utc'::text, now()),
    ALTER COLUMN expires_at SET NOT NULL,
    ALTER COLUMN expires_at SET DEFAULT (timezone('utc'::text, now()) + interval '7 days');

ALTER TABLE public.store_invitations
    DROP CONSTRAINT IF EXISTS store_invitations_email_normalized;
ALTER TABLE public.store_invitations
    ADD CONSTRAINT store_invitations_email_normalized
    CHECK (email = lower(btrim(email)));

ALTER TABLE public.store_invitations
    DROP CONSTRAINT IF EXISTS store_invitations_role_check;
ALTER TABLE public.store_invitations
    ADD CONSTRAINT store_invitations_role_check
    CHECK (role IN ('manager', 'cashier', 'staff'));

ALTER TABLE public.store_invitations
    DROP CONSTRAINT IF EXISTS store_invitations_status_check;
ALTER TABLE public.store_invitations
    ADD CONSTRAINT store_invitations_status_check
    CHECK (status IN ('pending', 'accepted', 'revoked', 'expired'));

CREATE UNIQUE INDEX IF NOT EXISTS store_invitations_pending_email_key
    ON public.store_invitations (store_id, lower(email))
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS store_invitations_store_status_idx
    ON public.store_invitations (store_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS store_invitations_pending_email_idx
    ON public.store_invitations (lower(email))
    WHERE status = 'pending';

-- Reassert the foreign keys when a pre-existing table was missing them. NOT
-- VALID keeps legacy orphan rows visible to the operator while still enforcing
-- the relationship for every new row.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
         WHERE conrelid = 'public.store_invitations'::regclass
           AND conname = 'store_invitations_store_id_fkey'
    ) THEN
        ALTER TABLE public.store_invitations
            ADD CONSTRAINT store_invitations_store_id_fkey
            FOREIGN KEY (store_id) REFERENCES public.stores(id)
            ON DELETE CASCADE NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
         WHERE conrelid = 'public.store_invitations'::regclass
           AND conname = 'store_invitations_invited_by_fkey'
    ) THEN
        ALTER TABLE public.store_invitations
            ADD CONSTRAINT store_invitations_invited_by_fkey
            FOREIGN KEY (invited_by) REFERENCES auth.users(id)
            ON DELETE CASCADE NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
         WHERE conrelid = 'public.store_invitations'::regclass
           AND conname = 'store_invitations_accepted_by_fkey'
    ) THEN
        ALTER TABLE public.store_invitations
            ADD CONSTRAINT store_invitations_accepted_by_fkey
            FOREIGN KEY (accepted_by) REFERENCES auth.users(id)
            ON DELETE SET NULL NOT VALID;
    END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 3. Reconcile public.store_members
-- ----------------------------------------------------------------------------
ALTER TABLE public.store_members
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS display_name TEXT,
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

UPDATE public.store_members
   SET status = 'active'
 WHERE status IS NULL;

UPDATE public.store_members
   SET email = lower(btrim(email))
 WHERE email IS NOT NULL
   AND email IS DISTINCT FROM lower(btrim(email));

UPDATE public.store_members
   SET email = NULL
 WHERE email = '';

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM public.store_members
         WHERE status NOT IN ('active', 'invited')
    ) THEN
        RAISE EXCEPTION
            'store_members contains an invalid status; repair it before applying this migration';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM public.store_members
         WHERE role NOT IN ('owner', 'manager', 'cashier', 'staff')
    ) THEN
        RAISE EXCEPTION
            'store_members contains an invalid role; repair it before applying this migration';
    END IF;
END
$$;

ALTER TABLE public.store_members
    ALTER COLUMN status SET DEFAULT 'active',
    ALTER COLUMN status SET NOT NULL;

ALTER TABLE public.store_members
    DROP CONSTRAINT IF EXISTS store_members_status_check;
ALTER TABLE public.store_members
    ADD CONSTRAINT store_members_status_check
    CHECK (status IN ('active', 'invited'));

ALTER TABLE public.store_members
    DROP CONSTRAINT IF EXISTS store_members_email_normalized;
ALTER TABLE public.store_members
    ADD CONSTRAINT store_members_email_normalized
    CHECK (email IS NULL OR email = lower(btrim(email)));

-- Repair legacy second `owner` labels. The primary owner is defined only by
-- stores.owner_id; every other row is a manager/employee label.
UPDATE public.store_members AS m
   SET role = 'manager'
  FROM public.stores AS s
 WHERE m.store_id = s.id
   AND m.role = 'owner'
   AND m.user_id IS DISTINCT FROM s.owner_id;

CREATE UNIQUE INDEX IF NOT EXISTS store_members_single_owner_per_store
    ON public.store_members (store_id)
    WHERE role = 'owner';

-- ----------------------------------------------------------------------------
-- 4. Private authorization helpers (non-exposed schema)
-- ----------------------------------------------------------------------------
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

-- Returns the caller's verified email or NULL. It fails closed when Auth
-- columns are missing, the address is unconfirmed, the account is deleted or
-- banned, a change is pending, or the account is anonymous.
--
-- `to_jsonb(u)` lets one definition inspect optional Auth columns without
-- referencing a column that may not exist in a given Supabase version. The
-- extra out-of-band proof check (confirmation/recovery/email-change/invite
-- timestamps) distinguishes a real confirmation from GoTrue "autoconfirm",
-- which sets email_confirmed_at without any verification message.
CREATE OR REPLACE FUNCTION private.member_current_email()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user JSONB;
    v_email TEXT;
    v_provider TEXT;
    v_has_proof BOOLEAN := false;
    v_confirmed BOOLEAN := false;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NULL;
    END IF;

    IF pg_catalog.to_regclass('auth.users') IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT pg_catalog.to_jsonb(u)
      INTO v_user
      FROM auth.users AS u
     WHERE u.id = auth.uid();

    IF v_user IS NULL OR NOT (v_user ? 'email') THEN
        RETURN NULL;
    END IF;

    v_email := pg_catalog.lower(pg_catalog.btrim(v_user ->> 'email'));
    IF v_email IS NULL OR v_email = '' THEN
        RETURN NULL;
    END IF;

    IF v_user ? 'email_confirmed_at' THEN
        v_confirmed := (v_user ->> 'email_confirmed_at') IS NOT NULL;
    ELSIF v_user ? 'confirmed_at' THEN
        v_confirmed := (v_user ->> 'confirmed_at') IS NOT NULL;
    ELSE
        RETURN NULL;
    END IF;

    IF NOT v_confirmed THEN
        RETURN NULL;
    END IF;

    IF v_user ? 'deleted_at'
       AND (v_user ->> 'deleted_at') IS NOT NULL THEN
        RETURN NULL;
    END IF;

    IF v_user ? 'banned_until'
       AND (v_user ->> 'banned_until') IS NOT NULL
       AND (v_user ->> 'banned_until')::timestamptz > pg_catalog.now() THEN
        RETURN NULL;
    END IF;

    IF v_user ? 'is_anonymous'
       AND COALESCE((v_user ->> 'is_anonymous')::boolean, false) THEN
        RETURN NULL;
    END IF;

    IF v_user ? 'email_change'
       AND COALESCE(pg_catalog.btrim(v_user ->> 'email_change'), '') <> '' THEN
        RETURN NULL;
    END IF;

    v_provider := COALESCE(v_user -> 'raw_app_meta_data' ->> 'provider', 'email');
    IF v_provider <> 'email' THEN
        RETURN v_email;
    END IF;

    IF v_user ? 'confirmation_sent_at'
       AND (v_user ->> 'confirmation_sent_at') IS NOT NULL THEN
        v_has_proof := true;
    END IF;
    IF v_user ? 'recovery_sent_at'
       AND (v_user ->> 'recovery_sent_at') IS NOT NULL THEN
        v_has_proof := true;
    END IF;
    IF v_user ? 'email_change_sent_at'
       AND (v_user ->> 'email_change_sent_at') IS NOT NULL THEN
        v_has_proof := true;
    END IF;
    IF v_user ? 'invited_at'
       AND (v_user ->> 'invited_at') IS NOT NULL THEN
        v_has_proof := true;
    END IF;

    IF NOT v_has_proof THEN
        RETURN NULL;
    END IF;

    RETURN v_email;
EXCEPTION WHEN OTHERS THEN
    -- A schema/version mismatch must never become an authorization bypass.
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.is_store_owner(UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.is_store_member(UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.has_store_role(UUID, TEXT[])
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.member_current_email()
    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION private.is_store_owner(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_store_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.has_store_role(UUID, TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION private.member_current_email() TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Membership and ownership guards
--
--    The guards are SECURITY DEFINER so they do not fail open when the caller
--    cannot see public.stores under RLS. They only read stores/store_members.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_store_membership_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.email IS NOT NULL THEN
        NEW.email := lower(btrim(NEW.email));
    END IF;

    IF NEW.role = 'owner' AND NOT EXISTS (
        SELECT 1
          FROM public.stores AS s
         WHERE s.id = NEW.store_id
           AND s.owner_id = NEW.user_id
    ) THEN
        RAISE EXCEPTION
            'Security Violation: only the primary store owner may hold the owner role'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_store_membership_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.store_id IS DISTINCT FROM OLD.store_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
        RAISE EXCEPTION
            'Security Violation: membership store_id and user_id are immutable'
            USING ERRCODE = '42501';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM public.stores AS s
         WHERE s.id = OLD.store_id
           AND s.owner_id = OLD.user_id
    ) AND (
        NEW.role IS DISTINCT FROM OLD.role
        OR NEW.status IS DISTINCT FROM OLD.status
    ) THEN
        RAISE EXCEPTION
            'Security Violation: the primary store owner membership cannot be changed'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.role = 'owner' AND NOT EXISTS (
        SELECT 1
          FROM public.stores AS s
         WHERE s.id = NEW.store_id
           AND s.owner_id = NEW.user_id
    ) THEN
        RAISE EXCEPTION
            'Security Violation: only the primary store owner may hold the owner role'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.email IS NOT NULL THEN
        NEW.email := lower(btrim(NEW.email));
    END IF;

    RETURN NEW;
END;
$$;

-- Deferred: the check runs at COMMIT. A direct delete of the primary owner's
-- membership still fails, while a store delete or auth.users account delete can
-- cascade both rows in one transaction and succeed.
CREATE OR REPLACE FUNCTION public.guard_store_membership_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM public.stores AS s
         WHERE s.id = OLD.store_id
           AND s.owner_id = OLD.user_id
    ) THEN
        RAISE EXCEPTION
            'Security Violation: the primary store owner cannot be removed'
            USING ERRCODE = '42501';
    END IF;

    RETURN OLD;
END;
$$;

-- Ownership transfer is a controlled administrative operation, not a client
-- write. RLS already blocks it for authenticated users; this trigger also
-- blocks service-role/direct SQL updates.
CREATE OR REPLACE FUNCTION public.guard_store_owner_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
        RAISE EXCEPTION
            'Security Violation: stores.owner_id is immutable; use a controlled ownership-transfer procedure'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_guard_store_membership_insert
    BEFORE INSERT ON public.store_members
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_store_membership_insert();

CREATE TRIGGER trg_guard_store_membership_update
    BEFORE UPDATE ON public.store_members
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_store_membership_update();

CREATE CONSTRAINT TRIGGER trg_guard_store_membership_delete
    AFTER DELETE ON public.store_members
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_store_membership_delete();

CREATE TRIGGER trg_guard_store_owner_id
    BEFORE UPDATE OF owner_id ON public.stores
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_store_owner_id();

REVOKE ALL ON FUNCTION public.guard_store_membership_insert()
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_store_membership_update()
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_store_membership_delete()
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_store_owner_id()
    FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. Policy reconciliation
--
--    PostgreSQL ORs permissive policies, so a single stale policy with another
--    name would re-open a table. Drop from the catalog, not by known names.
-- ----------------------------------------------------------------------------
ALTER TABLE public.store_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_invitations ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT schemaname, tablename, policyname
          FROM pg_catalog.pg_policies
         WHERE schemaname = 'public'
           AND tablename IN ('store_members', 'store_invitations')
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

-- Roster option B: the primary owner sees every row; everyone else sees only
-- their own membership. No coworker email is disclosed to an employee.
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

-- Employees must never delete their own membership. A separate deferred
-- trigger protects the primary owner's row even from service-role writes.
CREATE POLICY "store_members_delete_policy" ON public.store_members
    FOR DELETE TO authenticated
    USING (private.is_store_owner(store_id));

-- Invitations are readable by the owner or the addressed verified email.
-- Writes go through the RPCs; only SELECT is granted to authenticated.
CREATE POLICY "store_invitations_select_policy" ON public.store_invitations
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR lower(email) = private.member_current_email()
    );

-- Table privileges: no TRUNCATE, no anonymous access, no invitation writes.
REVOKE ALL ON TABLE public.stores, public.store_members, public.store_invitations
    FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE public.stores, public.store_members
    TO authenticated;
GRANT SELECT
    ON TABLE public.store_invitations
    TO authenticated;
GRANT ALL
    ON TABLE public.stores, public.store_members, public.store_invitations
    TO service_role;

-- ----------------------------------------------------------------------------
-- 7. RPC: invite_store_member_by_email
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.invite_store_member_by_email(
    p_target_store_id UUID,
    p_invite_email TEXT,
    p_invite_role TEXT
)
RETURNS public.store_invitations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_email TEXT := lower(btrim(COALESCE(p_invite_email, '')));
    v_role TEXT := lower(btrim(COALESCE(p_invite_role, '')));
    v_result public.store_invitations%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to invite a member.'
            USING ERRCODE = '42501';
    END IF;

    IF p_target_store_id IS NULL OR NOT EXISTS (
        SELECT 1
          FROM public.stores AS s
         WHERE s.id = p_target_store_id
           AND s.owner_id = v_uid
    ) THEN
        RAISE EXCEPTION 'Only the store owner can invite members.'
            USING ERRCODE = '42501';
    END IF;

    -- `owner` is deliberately excluded. Primary ownership comes only from
    -- stores.owner_id and is never granted by an invitation.
    IF v_role NOT IN ('manager', 'cashier', 'staff') THEN
        RAISE EXCEPTION 'Choose a valid member role.'
            USING ERRCODE = '22023';
    END IF;

    IF v_email = ''
       OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
        RAISE EXCEPTION 'Enter a valid email address.'
            USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM public.stores AS s
          JOIN auth.users AS u ON u.id = s.owner_id
         WHERE s.id = p_target_store_id
           AND lower(btrim(u.email)) = v_email
    ) THEN
        RAISE EXCEPTION 'That email belongs to the primary store owner.'
            USING ERRCODE = '23505';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM public.store_members AS m
          LEFT JOIN auth.users AS u ON u.id = m.user_id
         WHERE m.store_id = p_target_store_id
           AND (
               lower(btrim(COALESCE(m.email, ''))) = v_email
               OR lower(btrim(COALESCE(u.email, ''))) = v_email
           )
    ) THEN
        RAISE EXCEPTION 'This person is already a member of the store.'
            USING ERRCODE = '23505';
    END IF;

    UPDATE public.store_invitations
       SET status = 'expired'
     WHERE store_id = p_target_store_id
       AND lower(btrim(email)) = v_email
       AND status = 'pending'
       AND expires_at <= timezone('utc'::text, now());

    SELECT *
      INTO v_result
      FROM public.store_invitations
     WHERE store_id = p_target_store_id
       AND lower(btrim(email)) = v_email
       AND status = 'pending'
     FOR UPDATE;

    IF FOUND THEN
        UPDATE public.store_invitations
           SET role = v_role,
               invited_by = v_uid,
               created_at = timezone('utc'::text, now()),
               expires_at = timezone('utc'::text, now()) + interval '7 days'
         WHERE id = v_result.id
        RETURNING * INTO v_result;
    ELSE
        BEGIN
            INSERT INTO public.store_invitations
                (store_id, email, role, invited_by)
            VALUES
                (p_target_store_id, v_email, v_role, v_uid)
            RETURNING * INTO v_result;
        EXCEPTION WHEN unique_violation THEN
            UPDATE public.store_invitations
               SET role = v_role,
                   invited_by = v_uid,
                   created_at = timezone('utc'::text, now()),
                   expires_at = timezone('utc'::text, now()) + interval '7 days'
             WHERE store_id = p_target_store_id
               AND lower(btrim(email)) = v_email
               AND status = 'pending'
            RETURNING * INTO v_result;
        END;
    END IF;

    RETURN v_result;
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC: revoke_store_invitation
--
--    Ownership is checked in the same lookup as the invitation id, so a
--    non-owner cannot distinguish "not found" from "not owner".
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.revoke_store_invitation(
    p_invitation_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_id UUID;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to revoke an invitation.'
            USING ERRCODE = '42501';
    END IF;

    SELECT i.id
      INTO v_id
      FROM public.store_invitations AS i
      JOIN public.stores AS s ON s.id = i.store_id
     WHERE i.id = p_invitation_id
       AND i.status = 'pending'
       AND s.owner_id = v_uid
     FOR UPDATE;

    IF v_id IS NULL THEN
        RAISE EXCEPTION 'Invitation not found.'
            USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.store_invitations
       SET status = 'revoked'
     WHERE id = v_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. RPC: my_store_invitations
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_store_invitations()
RETURNS TABLE (
    id UUID,
    store_id UUID,
    store_name TEXT,
    role TEXT,
    invited_by_name TEXT,
    created_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT i.id,
           i.store_id,
           s.name AS store_name,
           i.role,
           s.owner_name AS invited_by_name,
           i.created_at,
           i.expires_at
      FROM public.store_invitations AS i
      JOIN public.stores AS s ON s.id = i.store_id
     WHERE lower(btrim(i.email)) = private.member_current_email()
       AND i.status = 'pending'
       AND i.expires_at > timezone('utc'::text, now())
     ORDER BY i.created_at DESC;
$$;

-- ----------------------------------------------------------------------------
-- 10. RPC: accept_store_invitation
--
--     The invitation id is required (F-11). The caller email must be verified
--     by private.member_current_email() (F-02). Acceptance can only insert the
--     invited (store, caller) membership; it never moves a user between tenants
--     and never demotes an existing membership.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_store_invitation(
    p_invitation_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_email TEXT := private.member_current_email();
    v_invitation public.store_invitations%ROWTYPE;
    v_role TEXT;
BEGIN
    IF v_uid IS NULL OR v_email IS NULL THEN
        RAISE EXCEPTION
            'Sign in with a confirmed email address to accept an invitation.'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
      INTO v_invitation
      FROM public.store_invitations AS i
     WHERE i.id = p_invitation_id
       AND lower(btrim(i.email)) = v_email
       AND i.status = 'pending'
       AND i.expires_at > timezone('utc'::text, now())
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invitation not found or expired.'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_invitation.role NOT IN ('manager', 'cashier', 'staff') THEN
        RAISE EXCEPTION 'Invitation role is not assignable.'
            USING ERRCODE = '42501';
    END IF;

    SELECT m.role
      INTO v_role
      FROM public.store_members AS m
     WHERE m.store_id = v_invitation.store_id
       AND m.user_id = v_uid;

    IF NOT FOUND THEN
        INSERT INTO public.store_members
            (store_id, user_id, role, email, status)
        VALUES
            (v_invitation.store_id, v_uid, v_invitation.role, v_email, 'active')
        RETURNING role INTO v_role;
    END IF;

    UPDATE public.store_invitations
       SET status = 'accepted',
           accepted_at = timezone('utc'::text, now()),
           accepted_by = v_uid,
           accepted_by_email = v_email
     WHERE id = v_invitation.id;

    RETURN jsonb_build_object(
        'store_id', v_invitation.store_id,
        'role', v_role
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 11. Execute grants: authenticated only. Private helpers and trigger
--     functions are not callable through PostgREST.
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.invite_store_member_by_email(UUID, TEXT, TEXT)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invite_store_member_by_email(UUID, TEXT, TEXT)
    TO authenticated;

REVOKE ALL ON FUNCTION public.revoke_store_invitation(UUID)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_store_invitation(UUID)
    TO authenticated;

REVOKE ALL ON FUNCTION public.my_store_invitations()
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_store_invitations()
    TO authenticated;

REVOKE ALL ON FUNCTION public.accept_store_invitation(UUID)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_store_invitation(UUID)
    TO authenticated;

-- ----------------------------------------------------------------------------
-- 12. Postconditions (fail the transaction if the hardened state is absent)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_delete_policies INTEGER;
    v_vulnerable INTEGER;
    v_token_columns INTEGER;
BEGIN
    SELECT count(*)
      INTO v_delete_policies
      FROM pg_catalog.pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'store_members'
       AND cmd = 'DELETE';

    IF v_delete_policies <> 1 THEN
        RAISE EXCEPTION
            'store_members must have exactly one DELETE policy after remediation (found %)',
            v_delete_policies;
    END IF;

    SELECT count(*)
      INTO v_vulnerable
      FROM pg_catalog.pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'store_members'
       AND cmd = 'DELETE'
       AND qual LIKE '%auth.uid()%';

    IF v_vulnerable <> 0 THEN
        RAISE EXCEPTION
            'store_members still has a DELETE policy containing auth.uid(); refusing to commit';
    END IF;

    SELECT count(*)
      INTO v_token_columns
      FROM pg_catalog.pg_attribute
     WHERE attrelid = 'public.store_invitations'::regclass
       AND attname = 'token'
       AND attnum > 0
       AND NOT attisdropped;

    IF v_token_columns <> 0 THEN
        RAISE EXCEPTION
            'store_invitations.token still exists; the unused bearer secret must be removed';
    END IF;
END
$$;

COMMIT;
