-- ============================================================================
-- KiranaAssist — Member Management (invitations, roster metadata, owner locks)
-- File: supabase/migrations/20261116_member_management.sql
-- Date: 2026-11-16
--
-- STATUS: STAGED — NOT APPLIED.
--   Review and apply in a non-production Supabase project first. Do not run
--   against production until the security review is approved.
--
-- Requires:
--   supabase/schema.sql
--   supabase/migrations/20261111_secure_rls_remediation.sql
--
-- Purpose
--   1. Add roster metadata (email, display name, status) to store_members.
--   2. Add email invitations in public.store_invitations. Clients never write
--      this table directly; owner-scoped SECURITY DEFINER RPCs create, list,
--      revoke and accept invitations.
--   3. Tighten store_members deletion to the primary store owner only. The
--      earlier policy let any member delete their own row.
--   4. Prevent changing store_id/user_id, demoting the primary owner, or
--      deleting the primary owner's membership through direct table writes.
--
-- Security model
--   * "Owner" means public.stores.owner_id = auth.uid(), exactly as in the
--     existing private.is_store_owner() helper. A store_members row with
--     role = 'owner' is a label only; it does not grant owner authority.
--   * The invitation email is derived from auth.users for the authenticated
--     caller. A caller cannot accept an invitation addressed to someone else.
--   * An invitation can never move a user to another tenant: acceptance only
--     inserts the invited (store_id, auth.uid()) membership.
--   * No service-role credential is used or referenced by client code.
--
-- Safety
--   * Additive except for the deliberate store_members DELETE policy
--     replacement and the membership guard triggers described above.
--   * Does not modify stores.owner_id or transfer ownership.
--   * Safe to re-run: columns/indexes use IF NOT EXISTS, policies/triggers are
--     dropped and recreated, and functions use CREATE OR REPLACE.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. Preconditions
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('public.store_members') IS NULL THEN
        RAISE EXCEPTION
            'member management migration requires public.store_members; apply schema.sql first';
    END IF;

    IF to_regclass('public.stores') IS NULL THEN
        RAISE EXCEPTION
            'member management migration requires public.stores; apply schema.sql first';
    END IF;

    IF to_regprocedure('private.is_store_owner(uuid)') IS NULL THEN
        RAISE EXCEPTION
            'member management migration requires private.is_store_owner; apply 20261111_secure_rls_remediation.sql first';
    END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 1. Roster metadata on store_members
-- ----------------------------------------------------------------------------
ALTER TABLE public.store_members
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS display_name TEXT,
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

ALTER TABLE public.store_members
    DROP CONSTRAINT IF EXISTS store_members_status_check;
ALTER TABLE public.store_members
    ADD CONSTRAINT store_members_status_check
    CHECK (status IN ('active', 'invited')) NOT VALID;
ALTER TABLE public.store_members
    VALIDATE CONSTRAINT store_members_status_check;

UPDATE public.store_members
   SET email = lower(btrim(email))
 WHERE email IS NOT NULL
   AND email IS DISTINCT FROM lower(btrim(email));

-- Backfill roster identity from the auth directory when the columns exist.
-- These blocks keep the migration runnable against minimal test databases.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM information_schema.columns
         WHERE table_schema = 'auth'
           AND table_name = 'users'
           AND column_name = 'email'
    ) THEN
        EXECUTE $backfill$
            UPDATE public.store_members AS m
               SET email = COALESCE(m.email, lower(btrim(u.email)))
              FROM auth.users AS u
             WHERE u.id = m.user_id
               AND m.email IS NULL
        $backfill$;
    END IF;

    IF EXISTS (
        SELECT 1
          FROM information_schema.columns
         WHERE table_schema = 'auth'
           AND table_name = 'users'
           AND column_name = 'email'
    ) AND EXISTS (
        SELECT 1
          FROM information_schema.columns
         WHERE table_schema = 'auth'
           AND table_name = 'users'
           AND column_name = 'raw_user_meta_data'
    ) THEN
        EXECUTE $backfill$
            UPDATE public.store_members AS m
               SET display_name = COALESCE(
                       m.display_name,
                       NULLIF(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                       NULLIF(btrim(u.raw_user_meta_data ->> 'name'), ''),
                       NULLIF(btrim(u.raw_user_meta_data ->> 'display_name'), '')
                   )
              FROM auth.users AS u
             WHERE u.id = m.user_id
               AND m.display_name IS NULL
        $backfill$;
    END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 2. Invitations table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.store_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    role TEXT NOT NULL
        CHECK (role IN ('owner', 'manager', 'cashier', 'staff')),
    invited_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    token UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    expires_at TIMESTAMPTZ NOT NULL
        DEFAULT (timezone('utc'::text, now()) + interval '7 days'),
    accepted_at TIMESTAMPTZ,
    accepted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT store_invitations_email_normalized
        CHECK (email = lower(btrim(email)))
);

CREATE UNIQUE INDEX IF NOT EXISTS store_invitations_pending_email_key
    ON public.store_invitations (store_id, lower(email))
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS store_invitations_store_status_idx
    ON public.store_invitations (store_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS store_invitations_pending_email_idx
    ON public.store_invitations (lower(email))
    WHERE status = 'pending';

-- ----------------------------------------------------------------------------
-- 3. Private helper: current authenticated email (never exposed via PostgREST)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.member_current_email()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT lower(btrim(u.email))
      FROM auth.users AS u
     WHERE u.id = auth.uid();
$$;

REVOKE ALL ON FUNCTION private.member_current_email()
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.member_current_email()
    TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. RLS and privileges: store_invitations
--
--    Clients may SELECT their own invitations. All writes go through the RPCs
--    below, so INSERT is intentionally not granted to authenticated.
-- ----------------------------------------------------------------------------
ALTER TABLE public.store_invitations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "store_invitations_select_policy"
    ON public.store_invitations;
CREATE POLICY "store_invitations_select_policy"
    ON public.store_invitations
    FOR SELECT TO authenticated
    USING (
        private.is_store_owner(store_id)
        OR lower(email) = private.member_current_email()
    );

DROP POLICY IF EXISTS "store_invitations_update_policy"
    ON public.store_invitations;
CREATE POLICY "store_invitations_update_policy"
    ON public.store_invitations
    FOR UPDATE TO authenticated
    USING (private.is_store_owner(store_id))
    WITH CHECK (private.is_store_owner(store_id));

DROP POLICY IF EXISTS "store_invitations_delete_policy"
    ON public.store_invitations;
CREATE POLICY "store_invitations_delete_policy"
    ON public.store_invitations
    FOR DELETE TO authenticated
    USING (private.is_store_owner(store_id));

REVOKE ALL ON TABLE public.store_invitations
    FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.store_invitations TO authenticated;
GRANT ALL ON TABLE public.store_invitations TO service_role;

-- ----------------------------------------------------------------------------
-- 5. Tighten store_members deletion to the primary store owner only
--
--    The previous policy also allowed `user_id = auth.uid()`. That let an
--    employee remove their own membership (and potentially re-invite
--    themselves into a different state) without the owner's involvement.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "store_members_delete_policy"
    ON public.store_members;
CREATE POLICY "store_members_delete_policy"
    ON public.store_members
    FOR DELETE TO authenticated
    USING (private.is_store_owner(store_id));

-- ----------------------------------------------------------------------------
-- 6. Membership integrity triggers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_store_membership_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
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

    IF NEW.email IS NOT NULL THEN
        NEW.email := lower(btrim(NEW.email));
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_store_membership_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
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

DROP TRIGGER IF EXISTS trg_guard_store_membership_update
    ON public.store_members;
CREATE TRIGGER trg_guard_store_membership_update
    BEFORE UPDATE ON public.store_members
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_store_membership_update();

DROP TRIGGER IF EXISTS trg_guard_store_membership_delete
    ON public.store_members;
CREATE TRIGGER trg_guard_store_membership_delete
    BEFORE DELETE ON public.store_members
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_store_membership_delete();

-- ----------------------------------------------------------------------------
-- 7. RPC: invite_store_member_by_email
--
--    Owner-only. Normalizes the email, rejects existing members/owners,
--    expires stale invitations, and reuses a still-pending invitation.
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

    IF v_role NOT IN ('owner', 'manager', 'cashier', 'staff') THEN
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
               expires_at = timezone('utc'::text, now()) + interval '7 days',
               token = gen_random_uuid()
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
                   expires_at = timezone('utc'::text, now()) + interval '7 days',
                   token = gen_random_uuid()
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
    v_store_id UUID;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to revoke an invitation.'
            USING ERRCODE = '42501';
    END IF;

    SELECT i.store_id
      INTO v_store_id
      FROM public.store_invitations AS i
     WHERE i.id = p_invitation_id
       AND i.status = 'pending'
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invitation not found.'
            USING ERRCODE = 'P0002';
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM public.stores AS s
         WHERE s.id = v_store_id
           AND s.owner_id = v_uid
    ) THEN
        RAISE EXCEPTION 'Only the store owner can revoke invitations.'
            USING ERRCODE = '42501';
    END IF;

    UPDATE public.store_invitations
       SET status = 'revoked'
     WHERE id = p_invitation_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. RPC: my_store_invitations
--
--    The invitee's email comes from auth.users for auth.uid(); a caller cannot
--    ask for another account's invitations.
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
--     Locks the invitation, verifies the caller's email, inserts only the
--     (invited store, caller) membership, and marks the invitation accepted.
--     An existing membership is never demoted by accepting an invitation.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_store_invitation(
    p_invitation_id UUID DEFAULT NULL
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
        RAISE EXCEPTION 'Sign in to accept an invitation.'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
      INTO v_invitation
      FROM public.store_invitations AS i
     WHERE lower(btrim(i.email)) = v_email
       AND i.status = 'pending'
       AND i.expires_at > timezone('utc'::text, now())
       AND (p_invitation_id IS NULL OR i.id = p_invitation_id)
     ORDER BY i.created_at ASC
     LIMIT 1
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invitation not found or expired.'
            USING ERRCODE = 'P0002';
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
           accepted_by = v_uid
     WHERE id = v_invitation.id;

    RETURN jsonb_build_object(
        'store_id', v_invitation.store_id,
        'role', v_role
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 11. Execute grants: RPCs are authenticated-only, never anon/service-role
--     credentials in the client.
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

COMMIT;
