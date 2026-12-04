'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Copy,
  Lock,
  Mail,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  Store,
  StoreInvitation,
  StoreMember,
  User,
  UserRole,
} from '@/lib/types';
import {
  canManageMembers,
  filterMembers,
  invitationDisplayStatus,
  isStoreOwner,
  memberRemovalDenial,
  memberRoleChangeDenial,
} from '@/lib/member-permissions';
import {
  getMemberErrorKey,
  MemberService,
  toMemberServiceError,
} from '@/lib/member-service';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { triggerHaptic } from '@/lib/utils';

interface MemberManagementProps {
  currentStore: Store;
  currentUser: User | null;
}

type StatusFilter = 'all' | 'active' | 'invited';

/**
 * Email pattern for validating invitee email addresses.
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Roles a store owner can invite through the member-management RPC.
 * The primary owner is always identified by stores.owner_id; a secondary
 * role = 'owner' label cannot be assigned through the invitation flow.
 */
const INVITABLE_ROLES: UserRole[] = ['manager', 'cashier', 'staff'];

/**
 * All system roles. Owner may appear on legacy membership rows but is
 * never assignable through the invitation or role-change UI.
 * This alias is only used locally for the role filter/select dropdown;
 * the authoritative role vocabulary lives in src/lib/types.ts.
 */
type LocalUserRole = 'owner' | 'manager' | 'cashier' | 'staff';

function memberInitial(member: StoreMember): string {
  const label = member.name?.trim() || member.email?.trim() || 'U';
  return label.charAt(0).toUpperCase();
}

function memberLabel(member: StoreMember): string {
  return member.name?.trim() || member.email?.trim() || member.user_id;
}

function formatDate(value: string | undefined, language: 'en' | 'hi'): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function invitationStatusKey(status: StoreInvitation['status']): string {
  switch (status) {
    case 'accepted':
      return 'members.statusAccepted';
    case 'revoked':
      return 'members.statusRevoked';
    case 'expired':
      return 'members.statusExpired';
    default:
      return 'members.statusPending';
  }
}

/**
 * Maps service failures to a localized message. Unexpected/invalid failures
 * use the action-specific fallback so the user gets useful guidance.
 */
function actionErrorKey(error: unknown, fallbackKey: string): string {
  const code = toMemberServiceError(error).code;
  if (code === 'invalid' || code === 'unknown') return fallbackKey;
  return getMemberErrorKey(error);
}

export function MemberManagement({
  currentStore,
  currentUser,
}: MemberManagementProps) {
  const { t, language } = useLanguage();
  const { refreshSession } = useAuth();
  const toast = useToast();

  const canManage = canManageMembers(currentUser, currentStore);
  const storeOwner = isStoreOwner(currentUser, currentStore);

  const [members, setMembers] = useState<StoreMember[]>([]);
  const [ownerUserId, setOwnerUserId] = useState<string | null>(null);
  const [invitations, setInvitations] = useState<StoreInvitation[]>([]);
  const [myInvitations, setMyInvitations] = useState<StoreInvitation[]>([]);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [inboxError, setInboxError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('cashier');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [isInviting, setIsInviting] = useState(false);

  const [memberToRemove, setMemberToRemove] = useState<StoreMember | null>(
    null
  );
  const [isRemoving, setIsRemoving] = useState(false);
  const [updatingMemberId, setUpdatingMemberId] = useState<string | null>(null);

  const [invitationToCancel, setInvitationToCancel] =
    useState<StoreInvitation | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  const [invitationToAccept, setInvitationToAccept] =
    useState<StoreInvitation | null>(null);
  const [isAccepting, setIsAccepting] = useState(false);

  const loadSequence = useRef(0);

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (!currentUser) {
        setMembers([]);
        setInvitations([]);
        setMyInvitations([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const sequence = ++loadSequence.current;
      if (mode === 'initial') setLoading(true);
      else setRefreshing(true);
      setLoadError(null);
      setInboxError(null);

      try {
        const [directoryResult, sentResult, inboxResult] =
          await Promise.allSettled([
            canManage
              ? MemberService.getMemberDirectory(currentStore, currentUser)
              : Promise.resolve(null),
            canManage
              ? MemberService.getInvitations(currentStore, currentUser)
              : Promise.resolve<StoreInvitation[]>([]),
            MemberService.getMyInvitations(),
          ]);

        if (sequence !== loadSequence.current) return;

        let nextLoadError: string | null = null;

        if (directoryResult.status === 'fulfilled' && directoryResult.value) {
          setMembers(directoryResult.value.members);
          setOwnerUserId(directoryResult.value.ownerUserId);
        } else if (directoryResult.status === 'rejected') {
          setMembers([]);
          setOwnerUserId(null);
          nextLoadError = getMemberErrorKey(directoryResult.reason);
        }

        if (sentResult.status === 'fulfilled') {
          setInvitations(sentResult.value);
        } else if (canManage) {
          setInvitations([]);
          nextLoadError =
            nextLoadError || getMemberErrorKey(sentResult.reason);
        }

        if (inboxResult.status === 'fulfilled') {
          setMyInvitations(inboxResult.value);
        } else {
          setMyInvitations([]);
          // Missing setup is expected until the staged migration is applied.
          // Only a connectivity failure deserves a visible inbox warning.
          if (toMemberServiceError(inboxResult.reason).code === 'network') {
            setInboxError(getMemberErrorKey(inboxResult.reason));
          }
        }

        setLoadError(nextLoadError);
      } finally {
        if (sequence === loadSequence.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [canManage, currentStore, currentUser]
  );

  useEffect(() => {
    void load('initial');
    return () => {
      loadSequence.current += 1;
    };
  }, [load]);

  const visibleMembers = useMemo(() => {
    const filtered = filterMembers(members, query, roleFilter);
    if (statusFilter === 'all') return filtered;
    return filtered.filter(
      (member) => (member.status === 'invited' ? 'invited' : 'active') === statusFilter
    );
  }, [members, query, roleFilter, statusFilter]);

  const memberCountLabel = t('members.memberCount', {
    count: members.length,
  });

  const openInviteModal = () => {
    triggerHaptic(15);
    setInviteError(null);
    setIsInviteOpen(true);
  };

  /**
   * Builds the message the owner can send over WhatsApp/SMS. The recipient
   * signs up with the invited email, confirms it, and lands on /join, where
   * the server verifies that the signed-in email matches the invitation.
   */
  const buildInviteShareMessage = (invitation: StoreInvitation): string => {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : '';
    const params = new URLSearchParams({
      email: invitation.email,
      next: '/join',
    });
    const inviteLink = `${origin}/auth?${params.toString()}`;
    return t('members.shareInviteMessage', {
      storeName: currentStore.name,
      role: t(`members.${invitation.role}`),
      invitationId: invitation.id,
      email: invitation.email,
      inviteLink,
    });
  };

  const handleShareInvitation = async (invitation: StoreInvitation) => {
    triggerHaptic(15);
    const message = buildInviteShareMessage(invitation);
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard?.writeText
      ) {
        await navigator.clipboard.writeText(message);
        toast.success(t('members.shareInviteCopied'));
        return;
      }
      throw new Error('Clipboard unavailable');
    } catch {
      // Older webviews (Android APK) may not expose the async clipboard API.
      // Show the message so the owner can copy it manually.
      if (typeof window !== 'undefined') {
        window.prompt(t('members.shareInvite'), message);
      }
    }
  };

  const handleInvite = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setInviteError(null);

    if (!canManage || !currentUser) {
      setInviteError(t('members.ownerOnly'));
      return;
    }

    const email = inviteEmail.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email)) {
      setInviteError(t('members.invalidEmail'));
      return;
    }

    setIsInviting(true);
    try {
      triggerHaptic(20);
      const created = await MemberService.inviteMember(
        currentStore,
        currentUser,
        { email, role: inviteRole }
      );

      setInvitations((current) => [
        created,
        ...current.filter(
          (invitation) => invitation.email.toLowerCase() !== created.email.toLowerCase()
        ),
      ]);
      setIsInviteOpen(false);
      setInviteEmail('');
      setInviteRole('cashier');
      toast.success(t('members.inviteSent'), {
        messageKey: t('members.inviteSentBody'),
      });
    } catch (error) {
      setInviteError(t(actionErrorKey(error, 'members.inviteFailed')));
    } finally {
      setIsInviting(false);
    }
  };

  const handleRoleChange = async (member: StoreMember, nextRole: UserRole) => {
    if (!canManage || !currentUser) {
      toast.error(t('members.ownerOnly'));
      return;
    }

    const denial = memberRoleChangeDenial(
      currentUser,
      currentStore,
      member,
      nextRole,
      ownerUserId
    );
    if (denial) {
      toast.error(
        t(
          denial === 'primary_owner'
            ? 'members.cannotChangeOwner'
            : denial === 'self'
              ? 'members.cannotChangeSelfRole'
              : denial === 'invalid_role'
                ? 'members.invalidRequest'
                : 'members.permissionDenied'
        )
      );
      return;
    }

    setUpdatingMemberId(member.id);
    try {
      triggerHaptic(15);
      await MemberService.updateMemberRole(
        currentStore,
        currentUser,
        member,
        nextRole,
        ownerUserId
      );
      setMembers((current) =>
        current.map((row) =>
          row.id === member.id ? { ...row, role: nextRole } : row
        )
      );
      toast.success(t('members.roleUpdated'));
    } catch (error) {
      toast.error(t(actionErrorKey(error, 'members.roleUpdateFailed')));
      void load('refresh');
    } finally {
      setUpdatingMemberId(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!memberToRemove) return;

    if (!canManage || !currentUser) {
      toast.error(t('members.ownerOnly'));
      setMemberToRemove(null);
      return;
    }

    const denial = memberRemovalDenial(
      currentUser,
      currentStore,
      memberToRemove,
      ownerUserId
    );
    if (denial) {
      toast.error(
        t(
          denial === 'primary_owner'
            ? 'members.cannotRemoveOwner'
            : denial === 'self'
              ? 'members.cannotRemoveSelf'
              : 'members.permissionDenied'
        )
      );
      setMemberToRemove(null);
      return;
    }

    setIsRemoving(true);
    try {
      triggerHaptic(25);
      await MemberService.removeMember(
        currentStore,
        currentUser,
        memberToRemove,
        ownerUserId
      );
      setMembers((current) =>
        current.filter((row) => row.id !== memberToRemove.id)
      );
      toast.success(t('members.memberRemoved'));
      setMemberToRemove(null);
    } catch (error) {
      toast.error(t(actionErrorKey(error, 'members.removeFailed')));
      void load('refresh');
    } finally {
      setIsRemoving(false);
    }
  };

  const handleConfirmCancelInvitation = async () => {
    if (!invitationToCancel || !currentUser) return;

    setIsCancelling(true);
    try {
      triggerHaptic(15);
      await MemberService.cancelInvitation(
        currentStore,
        currentUser,
        invitationToCancel.id
      );
      setInvitations((current) =>
        current.filter(
          (invitation) => invitation.id !== invitationToCancel.id
        )
      );
      toast.success(t('members.inviteCancelled'));
      setInvitationToCancel(null);
    } catch (error) {
      toast.error(t(actionErrorKey(error, 'members.cancelFailed')));
      void load('refresh');
    } finally {
      setIsCancelling(false);
    }
  };

  const handleConfirmAcceptInvitation = async () => {
    if (!invitationToAccept) return;

    setIsAccepting(true);
    try {
      triggerHaptic(20);
      await MemberService.acceptInvitation(invitationToAccept.id);
      setMyInvitations((current) =>
        current.filter(
          (invitation) => invitation.id !== invitationToAccept.id
        )
      );
      setInvitationToAccept(null);
      toast.success(t('members.invitationAccepted'), {
        messageKey: t('members.invitationAcceptedBody'),
      });
      await refreshSession();
      void load('refresh');
    } catch (error) {
      toast.error(t(actionErrorKey(error, 'members.acceptFailed')));
    } finally {
      setIsAccepting(false);
    }
  };

  const isSetupRequired = loadError === 'members.migrationRequiredBody';

  return (
    <div className="space-y-5">
      {!currentUser && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center dark:border-amber-800 dark:bg-amber-950/30">
          <Lock className="mx-auto mb-3 h-7 w-7 text-amber-700 dark:text-amber-400" />
          <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            {t('members.notAuthenticated')}
          </p>
        </section>
      )}

      {currentUser && !canManage && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xs dark:border-slate-800 dark:bg-slate-900 sm:p-8">
          <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-400">
            <Lock className="h-6 w-6" />
          </span>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {t('members.ownerOnlyTitle')}
          </h2>
          <p className="mx-auto mt-1.5 max-w-xl text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            {t('members.ownerOnlyBody')}
          </p>
          {!storeOwner && (
            <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-slate-400 dark:text-slate-500">
              {t('members.employeeNoSelfRemoval')}
            </p>
          )}
        </section>
      )}

      {currentUser && canManage && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-4 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 text-[#1E3A8A] dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300">
                <Users className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    {t('members.teamMembers')}
                  </h2>
                  <Badge variant="neutral" size="sm">
                    {memberCountLabel}
                  </Badge>
                </div>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {t('members.teamMembersHint')}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(15);
                  void load('refresh');
                }}
                disabled={loading || refreshing}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white"
                aria-label={t('members.refresh')}
                title={t('members.refresh')}
              >
                <RefreshCw
                  className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
                />
              </button>
              <Button
                type="button"
                size="sm"
                onClick={openInviteModal}
                className="bg-[#1E3A8A] hover:bg-[#1D4ED8] dark:bg-blue-700 dark:hover:bg-blue-600"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>{t('members.invite')}</span>
              </Button>
            </div>
          </div>

          <div className="grid gap-2 border-b border-slate-200 p-4 dark:border-slate-800 sm:grid-cols-[minmax(0,1fr)_160px_160px] sm:p-5">
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('members.searchPlaceholder')}
                aria-label={t('members.searchPlaceholder')}
                className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-blue-500"
              />
            </div>

            <select
              value={roleFilter}
              onChange={(event) =>
                setRoleFilter(event.target.value as UserRole | 'all')
              }
              aria-label={t('members.filterRole')}
              className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 outline-none transition-colors focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-blue-500"
            >
              <option value="all">{t('members.allRoles')}</option>
              {INVITABLE_ROLES.map((role) => (
                <option key={role} value={role}>
                  {t(`members.${role}`)}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(event) =>
                setStatusFilter(event.target.value as StatusFilter)
              }
              aria-label={t('members.filterStatus')}
              className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 outline-none transition-colors focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-blue-500"
            >
              <option value="all">{t('members.allStatuses')}</option>
              <option value="active">{t('members.statusActive')}</option>
              <option value="invited">{t('members.statusInvited')}</option>
            </select>
          </div>

          {loading ? (
            <div className="space-y-3 p-4 sm:p-5" aria-busy="true">
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className="flex animate-pulse items-center gap-3"
                >
                  <div className="h-10 w-10 rounded-xl bg-slate-100 dark:bg-slate-800" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="h-3 w-1/3 rounded bg-slate-100 dark:bg-slate-800" />
                    <div className="h-3 w-1/2 rounded bg-slate-100 dark:bg-slate-800" />
                  </div>
                </div>
              ))}
              <p className="pt-1 text-center text-xs text-slate-400 dark:text-slate-500">
                {t('members.loadingMembers')}
              </p>
            </div>
          ) : loadError ? (
            <div className="p-4 sm:p-5">
              <div
                className={`rounded-xl border p-4 ${
                  isSetupRequired
                    ? 'border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30'
                    : 'border-rose-200 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/30'
                }`}
              >
                <div className="flex items-start gap-3">
                  <AlertCircle
                    className={`mt-0.5 h-5 w-5 shrink-0 ${
                      isSetupRequired
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  />
                  <div className="min-w-0">
                    <h3
                      className={`text-sm font-bold ${
                        isSetupRequired
                          ? 'text-amber-900 dark:text-amber-200'
                          : 'text-rose-900 dark:text-rose-200'
                      }`}
                    >
                      {isSetupRequired
                        ? t('members.migrationRequiredTitle')
                        : t('members.loadErrorTitle')}
                    </h3>
                    <p
                      className={`mt-1 text-xs leading-relaxed ${
                        isSetupRequired
                          ? 'text-amber-800 dark:text-amber-300'
                          : 'text-rose-800 dark:text-rose-300'
                      }`}
                    >
                      {t(loadError)}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(15);
                        void load('refresh');
                      }}
                      className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${
                          refreshing ? 'animate-spin' : ''
                        }`}
                      />
                      <span>{t('members.retry')}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : members.length === 0 ? (
            <div className="p-8 text-center">
              <Users className="mx-auto mb-2 h-7 w-7 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                {t('members.noMembers')}
              </p>
            </div>
          ) : visibleMembers.length === 0 ? (
            <div className="p-8 text-center">
              <Search className="mx-auto mb-2 h-7 w-7 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                {t('members.noMembersMatch')}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {visibleMembers.map((member) => {
                const isSelf = member.user_id === currentUser.id;
                const isPrimaryOwner =
                  (ownerUserId && member.user_id === ownerUserId) ||
                  member.role === 'owner';
                const isInvited = member.status === 'invited';
                const canChangeRole = !isPrimaryOwner && !isSelf;
                const canRemove = !isPrimaryOwner && !isSelf;
                const displayName = memberLabel(member);

                return (
                  <li
                    key={member.id}
                    className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1E3A8A] text-sm font-bold text-white dark:bg-blue-700">
                        {memberInitial(member)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="max-w-full truncate text-sm font-semibold text-slate-900 dark:text-white">
                            {displayName}
                          </span>
                          {isSelf && (
                            <Badge variant="info" size="sm">
                              {t('members.you')}
                            </Badge>
                          )}
                          {isPrimaryOwner && (
                            <Badge variant="ok" size="sm">
                              <ShieldCheck className="h-3 w-3" />
                              {t('members.primaryOwner')}
                            </Badge>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <span className="max-w-full truncate font-mono text-[11px]">
                            {member.email || t('members.noEmail')}
                          </span>
                          <span
                            className="hidden text-slate-300 dark:text-slate-600 sm:inline"
                            aria-hidden="true"
                          >
                            •
                          </span>
                          <Badge
                            variant={isInvited ? 'warning' : 'ok'}
                            size="sm"
                          >
                            {t(
                              isInvited
                                ? 'members.statusInvited'
                                : 'members.statusActive'
                            )}
                          </Badge>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pl-[52px] sm:justify-end sm:pl-0">
                      {canChangeRole ? (
                        <label className="relative">
                          <span className="sr-only">
                            {t('members.role')} — {displayName}
                          </span>
                          <select
                            value={member.role}
                            onChange={(event) => {
                              void handleRoleChange(
                                member,
                                event.target.value as UserRole
                              );
                            }}
                            disabled={updatingMemberId !== null}
                            aria-busy={updatingMemberId === member.id}
                            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 outline-none transition-colors focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 disabled:opacity-60 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-blue-500"
                          >
                            {INVITABLE_ROLES.map((role) => (
                              <option key={role} value={role}>
                                {t(`members.${role}`)}
                              </option>
                            ))}
                          </select>
                          {updatingMemberId === member.id && (
                            <RefreshCw className="pointer-events-none absolute -right-1 -top-1 h-3 w-3 animate-spin text-blue-600" />
                          )}
                        </label>
                      ) : (
                        <Badge
                          variant={isPrimaryOwner ? 'ok' : 'neutral'}
                          size="sm"
                        >
                          {t(`members.${member.role}`)}
                        </Badge>
                      )}

                      {canRemove && (
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(15);
                            setMemberToRemove(member);
                          }}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:hover:border-rose-900 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                          aria-label={`${t('members.remove')} ${displayName}`}
                          title={t('members.remove')}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {currentUser && canManage && !isSetupRequired && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-4 dark:border-slate-800 sm:px-5">
            <div className="flex min-w-0 items-start gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-300">
                <Mail className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    {t('members.pendingInvitations')}
                  </h2>
                  {invitations.length > 0 && (
                    <Badge variant="info" size="sm">
                      {invitations.length}
                    </Badge>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {t('members.pendingInvitationsHint')}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {t('members.inviteRequiresSignup')}
                </p>
              </div>
            </div>
          </div>

          {invitations.length === 0 ? (
            <div className="p-6 text-center">
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                {t('members.noPendingInvitations')}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {invitations.map((invitation) => {
                const displayStatus = invitationDisplayStatus(invitation);
                const isPending = displayStatus === 'pending';

                return (
                  <li
                    key={invitation.id}
                    className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                        <Mail className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                          {invitation.email}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <span>
                            {t('members.invitationFor', {
                              role: t(`members.${invitation.role}`),
                            })}
                          </span>
                          <span
                            className="text-slate-300 dark:text-slate-600"
                            aria-hidden="true"
                          >
                            •
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock3 className="h-3 w-3" />
                            {t('members.invitationExpires', {
                              date: formatDate(invitation.expires_at, language),
                            })}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      <Badge
                        variant={isPending ? 'info' : 'warning'}
                        size="sm"
                      >
                        {t(invitationStatusKey(displayStatus))}
                      </Badge>
                      {isPending && (
                        <button
                          type="button"
                          onClick={() => {
                            void handleShareInvitation(invitation);
                          }}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950/70"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          {t('members.shareInvite')}
                        </button>
                      )}
                      {isPending && (
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(15);
                            setInvitationToCancel(invitation);
                          }}
                          className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-rose-900 dark:hover:bg-rose-950/40 dark:hover:text-rose-300"
                        >
                          {t('members.cancelInvitation')}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {currentUser && myInvitations.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-blue-200 bg-white shadow-2xs dark:border-blue-900 dark:bg-slate-900">
          <div className="border-b border-blue-100 bg-blue-50/70 px-4 py-4 dark:border-blue-900 dark:bg-blue-950/30 sm:px-5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300">
                <CheckCircle2 className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  {t('members.yourInvitations')}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {t('members.yourInvitationsHint')}
                </p>
              </div>
            </div>
          </div>

          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {myInvitations.map((invitation) => (
              <li
                key={invitation.id}
                className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                    {invitation.store_name || t('members.unknownStore')}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      {t('members.invitationFor', {
                        role: t(`members.${invitation.role}`),
                      })}
                    </span>
                    {invitation.invited_by_name && (
                      <>
                        <span
                          className="text-slate-300 dark:text-slate-600"
                          aria-hidden="true"
                        >
                          •
                        </span>
                        <span>
                          {t('members.invitedBy', {
                            name: invitation.invited_by_name,
                          })}
                        </span>
                      </>
                    )}
                    <span
                      className="text-slate-300 dark:text-slate-600"
                      aria-hidden="true"
                    >
                      •
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock3 className="h-3 w-3" />
                      {t('members.invitationExpires', {
                        date: formatDate(invitation.expires_at, language),
                      })}
                    </span>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  className="shrink-0"
                  onClick={() => {
                    triggerHaptic(15);
                    setInvitationToAccept(invitation);
                  }}
                >
                  {t('members.acceptInvitation')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {inboxError && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{t(inboxError)}</span>
        </div>
      )}

      <Modal
        isOpen={isInviteOpen}
        onClose={() => setIsInviteOpen(false)}
        title={t('members.inviteTitle')}
        subtitle={t('members.inviteHint')}
        maxWidth="md"
      >
        <form onSubmit={handleInvite} className="space-y-4">
          <div>
            <label
              htmlFor="member-invite-email"
              className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              {t('members.email')}
            </label>
            <input
              id="member-invite-email"
              type="email"
              autoComplete="email"
              inputMode="email"
              value={inviteEmail}
              onChange={(event) => {
                setInviteEmail(event.target.value);
                if (inviteError) setInviteError(null);
              }}
              placeholder={t('members.emailPlaceholder')}
              required
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="member-invite-role"
              className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              {t('members.role')}
            </label>
            <select
              id="member-invite-role"
              value={inviteRole}
              onChange={(event) =>
                setInviteRole(event.target.value as UserRole)
              }
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 outline-none transition-colors focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-blue-500"
            >
              {INVITABLE_ROLES.map((role) => (
                <option key={role} value={role}>
                  {t(`members.${role}`)}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            {t('members.inviteRequiresSignup')}
          </div>

          {inviteError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{inviteError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setIsInviteOpen(false)}
              disabled={isInviting}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={isInviting}
              className="bg-[#1E3A8A] hover:bg-[#1D4ED8] dark:bg-blue-700 dark:hover:bg-blue-600"
            >
              {!isInviting && <UserPlus className="h-4 w-4" />}
              {t('members.sendInvitation')}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(memberToRemove)}
        onClose={() => {
          if (!isRemoving) setMemberToRemove(null);
        }}
        onConfirm={handleConfirmRemove}
        title={t('members.removeTitle')}
        message={
          <span>
            {t('members.confirmRemove', {
              name: memberToRemove ? memberLabel(memberToRemove) : '',
            })}
            <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">
              {t('members.confirmRemoveBody')}
            </span>
          </span>
        }
        confirmLabel={t('members.remove')}
        cancelLabel={t('common.cancel')}
        tone="danger"
        loading={isRemoving}
      />

      <ConfirmDialog
        isOpen={Boolean(invitationToCancel)}
        onClose={() => {
          if (!isCancelling) setInvitationToCancel(null);
        }}
        onConfirm={handleConfirmCancelInvitation}
        title={t('members.cancelInvitationTitle')}
        message={t('members.confirmCancelInvitation', {
          email: invitationToCancel?.email || '',
        })}
        confirmLabel={t('members.cancelInvitation')}
        cancelLabel={t('common.cancel')}
        tone="danger"
        loading={isCancelling}
      />

      <ConfirmDialog
        isOpen={Boolean(invitationToAccept)}
        onClose={() => {
          if (!isAccepting) setInvitationToAccept(null);
        }}
        onConfirm={handleConfirmAcceptInvitation}
        title={t('members.acceptInvitationTitle')}
        message={t('members.confirmAcceptInvitation', {
          store:
            invitationToAccept?.store_name || t('members.unknownStore'),
          role: invitationToAccept
            ? t(`members.${invitationToAccept.role}`)
            : '',
        })}
        confirmLabel={t('members.acceptInvitation')}
        cancelLabel={t('common.cancel')}
        tone="primary"
        loading={isAccepting}
      />
    </div>
  );
}
