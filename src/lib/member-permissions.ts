import type {
  Store,
  StoreInvitation,
  StoreMember,
  User,
} from './types';

/**
 * Client-side member-management rules.
 *
 * These checks only decide what the UI may offer. The authoritative rules are
 * PostgreSQL RLS policies and the security-definer RPCs in the staged member
 * management migration. A stale or tampered client role can therefore never
 * grant access.
 */

export type UserRole = 'owner' | 'manager' | 'cashier' | 'staff';

/**
 * Roles that can be assigned through the invitation RPC.
 * The primary owner is identified solely by stores.owner_id;
 * a non-primary owner label is never assigned through the client RPC.
 */
export const INVITABLE_ROLES: UserRole[] = ['manager', 'cashier', 'staff'];

/**
 * All system roles. Owner may appear on legacy membership rows but is
 * never assignable through the invitation or role-change UI.
 * Alias for the imported type from '@/lib/types' (which is the same shape).
 */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

const VALID_ROLES = new Set<string>(['owner', 'manager', 'cashier', 'staff']);

export function normalizeMemberRole(value: unknown): UserRole {
  return typeof value === 'string' && VALID_ROLES.has(value)
    ? (value as UserRole)
    : 'staff';
}

/**
 * The store id used for cloud membership calls.
 *
 * Local demo branches use non-UUID ids such as `store-branch-1`. When the
 * active branch cannot be used with the UUID-backed membership tables, the
 * signed-in user's authoritative cloud store id is used instead. Returning
 * null disables cloud member actions rather than falling back to fake data.
 */
export function resolveMemberStoreId(
  store: Store | null | undefined,
  user: User | null | undefined
): string | null {
  if (isUuid(store?.id)) return store.id;
  if (isUuid(user?.store_id)) return user.store_id;
  return null;
}

/**
 * Owners are identified by the store's authoritative `owner_id` only,
 * and by the `role = 'owner'` membership label when it matches the
 * primary owner's `user_id`. A secondary `role = 'owner'` label that
 * does not match `stores.owner_id` does not grant management authority.
 *
 * A mismatched owner id denies management so a stale local store object
 * cannot grant access to a different tenant.
 */
export function isStoreOwner(
  user: User | null | undefined,
  store: Store | null | undefined
): boolean {
  if (!user || !store) return false;
  if (user.role !== 'owner') return false;
  if (store.owner_id && store.owner_id !== user.id) return false;
  return true;
}

export function canManageMembers(
  user: User | null | undefined,
  store: Store | null | undefined
): boolean {
  return isStoreOwner(user, store);
}

export type MemberActionDenial =
  | 'not_owner'
  | 'primary_owner'
  | 'self'
  | 'invalid_role';

export function memberRoleChangeDenial(
  user: User | null | undefined,
  store: Store | null | undefined,
  member: StoreMember | null | undefined,
  nextRole: unknown,
  ownerUserId?: string | null
): MemberActionDenial | null {
  if (!isStoreOwner(user, store)) return 'not_owner';
  if (typeof nextRole !== 'string' || !INVITABLE_ROLES.includes(nextRole as UserRole)) {
    return 'invalid_role';
  }
  if (!member) return 'invalid_role';
  if (
    member.role === 'owner' ||
    (ownerUserId && member.user_id === ownerUserId)
  ) {
    return 'primary_owner';
  }
  if (user && member.user_id === user.id) return 'self';
  return null;
}

export function memberRemovalDenial(
  user: User | null | undefined,
  store: Store | null | undefined,
  member: StoreMember | null | undefined,
  ownerUserId?: string | null
): MemberActionDenial | null {
  if (!isStoreOwner(user, store)) return 'not_owner';
  if (!member) return 'invalid_role';
  if (
    member.role === 'owner' ||
    (ownerUserId && member.user_id === ownerUserId)
  ) {
    return 'primary_owner';
  }
  if (user && member.user_id === user.id) return 'self';
  return null;
}

export function filterMembers(
  members: StoreMember[],
  query: string,
  role: UserRole | 'all'
): StoreMember[] {
  const needle = query.trim().toLowerCase();

  return members.filter((member) => {
    if (role !== 'all' && member.role !== role) return false;
    if (!needle) return true;

    return [member.name, member.email, member.phone, member.role, member.status]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(needle);
  });
}

export function invitationDisplayStatus(
  invitation: StoreInvitation,
  now = Date.now()
): StoreInvitation['status'] {
  if (
    invitation.status === 'pending' &&
    new Date(invitation.expires_at).getTime() <= now
  ) {
    return 'expired';
  }
  return invitation.status;
}