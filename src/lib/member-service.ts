'use client';

import type {
  Store,
  StoreInvitation,
  StoreMember,
  User,
  UserRole,
} from './types';
import { getSupabase } from './supabase';
import {
  canManageMembers,
  INVITABLE_ROLES,
  isUuid,
  isStoreOwner,
  memberRemovalDenial,
  memberRoleChangeDenial,
  normalizeMemberRole,
  resolveMemberStoreId,
} from './member-permissions';

export type MemberServiceErrorCode =
  | 'not_configured'
  | 'not_authenticated'
  | 'forbidden'
  | 'store_unresolved'
  | 'migration_required'
  | 'conflict'
  | 'invalid'
  | 'network'
  | 'unknown';

export class MemberServiceError extends Error {
  readonly code: MemberServiceErrorCode;

  constructor(code: MemberServiceErrorCode, message: string) {
    super(message);
    this.name = 'MemberServiceError';
    this.code = code;
    // Required when the bundle targets ES5, where extending Error loses the
    // prototype chain and `instanceof` would otherwise fail.
    Object.setPrototypeOf(this, MemberServiceError.prototype);
  }
}

export interface MemberDirectory {
  /** UUID tenant used for the cloud query. */
  storeId: string;
  ownerUserId: string | null;
  members: StoreMember[];
}

export interface InviteMemberInput {
  email: string;
  role: UserRole;
}

interface PostgrestLikeError {
  code?: string;
  message?: string;
  details?: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function mapPostgrestError(error: PostgrestLikeError): MemberServiceError {
  const code = error.code || '';
  const message = error.message || 'Member operation failed.';
  const normalized = message.toLowerCase();

  if (
    code === '42P01' ||
    code === '42883' ||
    code === 'PGRST202' ||
    code === 'PGRST205'
  ) {
    return new MemberServiceError('migration_required', message);
  }
  if (
    code === '42501' ||
    normalized.includes('permission denied') ||
    normalized.includes('row-level security') ||
    normalized.includes('only the store owner')
  ) {
    return new MemberServiceError('forbidden', message);
  }
  if (code === '23505') {
    return new MemberServiceError('conflict', message);
  }
  if (
    code === '22023' ||
    code === '23514' ||
    code === 'P0002' ||
    normalized.includes('invalid') ||
    normalized.includes('not found')
  ) {
    return new MemberServiceError('invalid', message);
  }
  if (
    normalized.includes('failed to fetch') ||
    normalized.includes('network') ||
    normalized.includes('timeout') ||
    normalized.includes('timed out')
  ) {
    return new MemberServiceError('network', message);
  }

  return new MemberServiceError('unknown', message);
}

export function toMemberServiceError(error: unknown): MemberServiceError {
  if (error instanceof MemberServiceError) return error;
  if (error && typeof error === 'object') {
    return mapPostgrestError(error as PostgrestLikeError);
  }
  return new MemberServiceError(
    'unknown',
    error instanceof Error ? error.message : 'Member operation failed.'
  );
}

export function getMemberErrorKey(error: unknown): string {
  const serviceError = toMemberServiceError(error);
  switch (serviceError.code) {
    case 'not_configured':
      return 'members.notConfigured';
    case 'not_authenticated':
      return 'members.notAuthenticated';
    case 'forbidden':
      return 'members.permissionDenied';
    case 'store_unresolved':
      return 'members.storeUnavailable';
    case 'migration_required':
      return 'members.migrationRequiredBody';
    case 'conflict':
      return 'members.alreadyMember';
    case 'invalid':
      return 'members.invalidRequest';
    case 'network':
      return 'members.networkError';
    default:
      return 'members.unknownError';
  }
}

function requireSupabase() {
  const supabase = getSupabase();
  if (!supabase) {
    throw new MemberServiceError(
      'not_configured',
      'Supabase is not configured. Member management requires the cloud project.'
    );
  }
  return supabase;
}

function requireStoreId(store: Store, user: User | null): string {
  const storeId = resolveMemberStoreId(store, user);
  if (!storeId) {
    throw new MemberServiceError(
      'store_unresolved',
      'This store is not connected to a cloud store yet.'
    );
  }
  return storeId;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function mapInvitation(row: Record<string, unknown>): StoreInvitation {
  const status =
    row.status === 'accepted' ||
    row.status === 'revoked' ||
    row.status === 'expired'
      ? row.status
      : 'pending';

  return {
    id: String(row.id ?? ''),
    store_id: String(row.store_id ?? ''),
    email: normalizeEmail(String(row.email ?? '')),
    role: normalizeMemberRole(row.role),
    invited_by: row.invited_by ? String(row.invited_by) : undefined,
    created_at: String(row.created_at ?? ''),
    expires_at: String(row.expires_at ?? ''),
    accepted_at: row.accepted_at ? String(row.accepted_at) : null,
    status,
    store_name: row.store_name ? String(row.store_name) : undefined,
    invited_by_name: row.invited_by_name
      ? String(row.invited_by_name)
      : undefined,
  };
}

function mapMember(
  row: Record<string, unknown>,
  currentUser: User | null
): StoreMember {
  const userId = String(row.user_id ?? '');
  const isCurrentUser = Boolean(currentUser && currentUser.id === userId);

  return {
    id: String(row.id ?? ''),
    store_id: String(row.store_id ?? ''),
    user_id: userId,
    role: normalizeMemberRole(row.role),
    created_at: String(row.created_at ?? ''),
    name:
      (row.display_name ? String(row.display_name) : undefined) ||
      (isCurrentUser ? currentUser?.name : undefined),
    email:
      (row.email ? normalizeEmail(String(row.email)) : undefined) ||
      (isCurrentUser ? currentUser?.email : undefined),
    status: row.status === 'invited' ? 'invited' : 'active',
  };
}

function roleRank(role: UserRole): number {
  switch (role) {
    case 'owner':
      return 0;
    case 'manager':
      return 1;
    case 'cashier':
      return 2;
    default:
      return 3;
  }
}

/**
 * Member operations are remote-first and fail closed.
 *
 * There is deliberately no browser-storage mirror and no offline mutation queue:
 * showing a fabricated member or queuing a membership change would make an
 * authorization decision look successful when PostgreSQL never accepted it.
 */
export class MemberService {
  static async getMemberDirectory(
    store: Store,
    currentUser: User | null
  ): Promise<MemberDirectory> {
    const supabase = requireSupabase();
    if (!currentUser) {
      throw new MemberServiceError(
        'not_authenticated',
        'Sign in to load store members.'
      );
    }

    const storeId = requireStoreId(store, currentUser);

    const [membersResult, storeResult] = await Promise.all([
      supabase
        .from('store_members')
        .select('*')
        .eq('store_id', storeId)
        .order('created_at', { ascending: true }),
      supabase
        .from('stores')
        .select('id, owner_id, name, owner_name, phone, created_at')
        .eq('id', storeId)
        .maybeSingle(),
    ]);

    if (membersResult.error) {
      throw mapPostgrestError(membersResult.error as PostgrestLikeError);
    }

    const storeRow = (storeResult.error ? null : storeResult.data) as
      | Record<string, unknown>
      | null;

    const members = (Array.isArray(membersResult.data)
      ? membersResult.data
      : []
    ).map((row) => mapMember(row as Record<string, unknown>, currentUser));

    const ownerUserId =
      (storeRow?.owner_id ? String(storeRow.owner_id) : undefined) ||
      store.owner_id ||
      (currentUser.role === 'owner' ? currentUser.id : undefined) ||
      members.find((member) => member.role === 'owner')?.user_id ||
      null;

    if (ownerUserId) {
      const ownerIndex = members.findIndex(
        (member) => member.user_id === ownerUserId
      );

      if (ownerIndex >= 0) {
        // The primary owner's authority comes from stores.owner_id, not from a
        // membership label. Display it as Owner even if the row drifted.
        members[ownerIndex] = {
          ...members[ownerIndex],
          role: 'owner',
          status: 'active',
          name:
            members[ownerIndex].name ||
            (storeRow?.owner_name ? String(storeRow.owner_name) : undefined) ||
            (currentUser.id === ownerUserId ? currentUser.name : undefined),
          email:
            members[ownerIndex].email ||
            (currentUser.id === ownerUserId ? currentUser.email : undefined),
          phone:
            members[ownerIndex].phone ||
            (storeRow?.phone ? String(storeRow.phone) : undefined),
        };
      } else {
        members.push({
          id: `owner-${storeId}`,
          store_id: storeId,
          user_id: ownerUserId,
          role: 'owner',
          created_at: String(storeRow?.created_at ?? ''),
          name:
            (storeRow?.owner_name ? String(storeRow.owner_name) : undefined) ||
            (currentUser.id === ownerUserId ? currentUser.name : undefined) ||
            'Store Owner',
          email:
            currentUser.id === ownerUserId ? currentUser.email : undefined,
          phone: storeRow?.phone ? String(storeRow.phone) : undefined,
          status: 'active',
        });
      }
    }

    members.sort((left, right) => {
      const rank = roleRank(left.role) - roleRank(right.role);
      if (rank !== 0) return rank;
      return (left.name || left.email || '').localeCompare(
        right.name || right.email || ''
      );
    });

    return { storeId, ownerUserId, members };
  }

  static async getInvitations(
    store: Store,
    currentUser: User | null
  ): Promise<StoreInvitation[]> {
    if (!canManageMembers(currentUser, store)) {
      throw new MemberServiceError(
        'forbidden',
        'Only the store owner can view invitations.'
      );
    }

    const supabase = requireSupabase();
    const storeId = requireStoreId(store, currentUser);

    const { data, error } = await supabase
      .from('store_invitations')
      .select('*')
      .eq('store_id', storeId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false });

    if (error) throw mapPostgrestError(error as PostgrestLikeError);

    return (Array.isArray(data) ? data : []).map((row) =>
      mapInvitation(row as Record<string, unknown>)
    );
  }

  static async inviteMember(
    store: Store,
    currentUser: User | null,
    input: InviteMemberInput
  ): Promise<StoreInvitation> {
    if (!canManageMembers(currentUser, store)) {
      throw new MemberServiceError(
        'forbidden',
        'Only the store owner can invite members.'
      );
    }

    const email = normalizeEmail(input.email);
    if (!EMAIL_PATTERN.test(email)) {
      throw new MemberServiceError('invalid', 'Enter a valid email address.');
    }
    if (!INVITABLE_ROLES.includes(input.role)) {
      throw new MemberServiceError('invalid', 'Choose a valid role.');
    }

    const supabase = requireSupabase();
    const storeId = requireStoreId(store, currentUser);

    const { data, error } = await supabase.rpc(
      'invite_store_member_by_email',
      {
        p_target_store_id: storeId,
        p_invite_email: email,
        p_invite_role: input.role,
      }
    );

    if (error) throw mapPostgrestError(error as PostgrestLikeError);

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      throw new MemberServiceError(
        'unknown',
        'The invitation was not returned by the server.'
      );
    }
    return mapInvitation(row as Record<string, unknown>);
  }

  static async updateMemberRole(
    store: Store,
    currentUser: User | null,
    member: StoreMember,
    newRole: UserRole,
    ownerUserId?: string | null
  ): Promise<void> {
    const denial = memberRoleChangeDenial(
      currentUser,
      store,
      member,
      newRole,
      ownerUserId
    );
    if (denial) {
      throw new MemberServiceError(
        denial === 'invalid_role' ? 'invalid' : 'forbidden',
        denial === 'primary_owner'
          ? 'The primary store owner role cannot be changed.'
          : denial === 'self'
            ? 'You cannot change your own role.'
            : 'Only the store owner can change member roles.'
      );
    }

    if (member.role === newRole) return;

    const supabase = requireSupabase();
    const storeId = requireStoreId(store, currentUser);

    // The explicit select lets us detect an RLS no-op: PostgREST reports a
    // successful update with zero rows when the policy filters the target.
    const { data, error } = await supabase
      .from('store_members')
      .update({ role: newRole })
      .eq('id', member.id)
      .eq('store_id', storeId)
      .select('id, role');

    if (error) throw mapPostgrestError(error as PostgrestLikeError);
    if (!Array.isArray(data) || data.length === 0) {
      throw new MemberServiceError(
        'forbidden',
        'The role change was not applied. Only the store owner can change roles.'
      );
    }
  }

  static async removeMember(
    store: Store,
    currentUser: User | null,
    member: StoreMember,
    ownerUserId?: string | null
  ): Promise<void> {
    const denial = memberRemovalDenial(
      currentUser,
      store,
      member,
      ownerUserId
    );
    if (denial) {
      throw new MemberServiceError(
        denial === 'invalid_role' ? 'invalid' : 'forbidden',
        denial === 'primary_owner'
          ? 'The primary store owner cannot be removed.'
          : denial === 'self'
            ? 'You cannot remove your own membership.'
            : 'Only the store owner can remove team members.'
      );
    }

    const supabase = requireSupabase();
    const storeId = requireStoreId(store, currentUser);

    const { data, error } = await supabase
      .from('store_members')
      .delete()
      .eq('id', member.id)
      .eq('store_id', storeId)
      .select('id');

    if (error) throw mapPostgrestError(error as PostgrestLikeError);
    if (!Array.isArray(data) || data.length === 0) {
      throw new MemberServiceError(
        'forbidden',
        'The member was not removed. Only the store owner can remove members.'
      );
    }
  }

  static async cancelInvitation(
    store: Store,
    currentUser: User | null,
    invitationId: string
  ): Promise<void> {
    if (!canManageMembers(currentUser, store)) {
      throw new MemberServiceError(
        'forbidden',
        'Only the store owner can cancel invitations.'
      );
    }
    if (!isUuid(invitationId)) {
      throw new MemberServiceError('invalid', 'Invalid invitation id.');
    }

    const supabase = requireSupabase();
    const { error } = await supabase.rpc('revoke_store_invitation', {
      p_invitation_id: invitationId,
    });

    if (error) throw mapPostgrestError(error as PostgrestLikeError);
  }

  /**
   * Invitations addressed to the signed-in account. The RPC derives the email
   * from the authenticated identity; the client cannot request another user's
   * invitations.
   */
  static async getMyInvitations(): Promise<StoreInvitation[]> {
    const supabase = requireSupabase();
    const { data, error } = await supabase.rpc('my_store_invitations');

    if (error) throw mapPostgrestError(error as PostgrestLikeError);

    return (Array.isArray(data) ? data : []).map((row) =>
      mapInvitation(row as Record<string, unknown>)
    );
  }

  static async acceptInvitation(
    invitationId?: string
  ): Promise<{ storeId: string; role: UserRole }> {
    if (invitationId !== undefined && !isUuid(invitationId)) {
      throw new MemberServiceError('invalid', 'Invalid invitation id.');
    }

    const supabase = requireSupabase();
    const { data, error } = await supabase.rpc('accept_store_invitation', {
      p_invitation_id: invitationId ?? null,
    });

    if (error) throw mapPostgrestError(error as PostgrestLikeError);

    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row !== 'object') {
      throw new MemberServiceError(
        'unknown',
        'The invitation could not be accepted.'
      );
    }

    const result = row as Record<string, unknown>;
    return {
      storeId: String(result.store_id ?? ''),
      role: normalizeMemberRole(result.role),
    };
  }

  static isOwner(
    currentUser: User | null,
    store: Store
  ): boolean {
    return isStoreOwner(currentUser, store);
  }
}
