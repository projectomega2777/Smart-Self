'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Clock3,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  Users,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage, LanguageCode } from '@/context/LanguageContext';
import { MemberService, getMemberErrorKey } from '@/lib/member-service';
import { useToast } from '@/context/ToastContext';
import { triggerHaptic } from '@/lib/utils';
import { Badge } from '@/components/ui/Badge';

type StoreInvitation = {
  id: string;
  store_id: string;
  email: string;
  role: 'manager' | 'cashier' | 'staff' | 'owner';
  invited_by?: string;
  created_at: string;
  expires_at: string;
  accepted_at?: string | null;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  store_name?: string;
  invited_by_name?: string;
};

export default function JoinPage() {
  const router = useRouter();
  const { t, language, setLanguage } = useLanguage();
  const {
    user,
    isLoading,
    isAuthenticated,
    refreshSession,
    logout,
  } = useAuth();
  const toast = useToast();

  const [invitations, setInvitations] = useState<StoreInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace('/auth?next=%2Fjoin');
    }
  }, [isLoading, isAuthenticated, router]);

  useEffect(() => {
    const loadInvitations = async () => {
      if (!isAuthenticated || !user) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const data = await MemberService.getMyInvitations();
        setInvitations(data);
      } catch (err) {
        setError(t(getMemberErrorKey(err)));
      } finally {
        setLoading(false);
      }
    };
    loadInvitations();
  }, [isAuthenticated, user, t, reloadKey]);

  const handleAccept = async (invitation: StoreInvitation) => {
    setAcceptingId(invitation.id);
    try {
      triggerHaptic(20);
      await MemberService.acceptInvitation(invitation.id);
      toast.success(t('members.invitationAccepted'), {
        messageKey: t('members.invitationAcceptedBody'),
      });
      await refreshSession();
      router.replace('/');
    } catch (err) {
      toast.error(t('members.acceptFailed'));
    } finally {
      setAcceptingId(null);
    }
  };

  const handleCreateStore = () => {
    triggerHaptic(15);
    router.push('/onboarding');
  };

  const handleBackToApp = () => {
    triggerHaptic(15);
    router.push('/');
  };

  const handleSwitchAccount = async () => {
    triggerHaptic(15);
    await logout();
    router.push('/auth');
  };

  const formatDate = (value: string | undefined): string => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  };

  const handleLanguage = (next: LanguageCode) => {
    if (next === language) return;
    triggerHaptic(12);
    setLanguage(next);
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#F6F7F4] dark:bg-slate-950 flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[#14532D] dark:text-emerald-400" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#F6F7F4] dark:bg-slate-950 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#14532D] dark:text-emerald-400 mx-auto mb-4" />
          <p className="text-slate-500 dark:text-slate-400">{t('auth.checkingSession')}</p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F6F7F4] dark:bg-slate-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#14532D] dark:text-emerald-400" />
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {t('members.loadingInvitations')}
          </p>
        </div>
      </div>
    );
  }

  const languageToggle = (
    <div
      className="inline-flex items-center rounded-full border border-slate-200 bg-white/80 p-0.5 shadow-xs dark:border-slate-700 dark:bg-slate-900/80"
      role="group"
      aria-label={t('settings.language')}
    >
      {(['en', 'hi'] as const).map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => handleLanguage(code)}
          aria-pressed={language === code}
          className={`min-h-[30px] min-w-[36px] rounded-full px-2 text-[11px] font-bold transition-colors ${
            language === code
              ? 'bg-[#14532D] text-white shadow-xs dark:bg-emerald-700'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
          }`}
        >
          {code === 'en' ? 'EN' : 'हिं'}
        </button>
      ))}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F7F4] text-slate-900 dark:bg-slate-950 dark:text-white">
      <div className="mx-auto w-full max-w-2xl px-4 py-6 sm:px-8 sm:py-8">
        <div className="flex items-center justify-between mb-6">
          <Link
            href="/"
            onClick={() => triggerHaptic(15)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-2 text-xs font-semibold text-slate-500 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t('common.back')}</span>
          </Link>
          {languageToggle}
        </div>

        <div className="space-y-5">
          {/* Header */}
          <div className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-sm dark:border-emerald-900/70 dark:bg-slate-900">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 dark:bg-emerald-950/60">
                <Users className="h-6 w-6 text-emerald-700 dark:text-emerald-400" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                  {t('members.yourInvitations')}
                </h1>
                <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                  {t('members.yourInvitationsHint')}
                </p>
              </div>
            </div>
            {user?.email && (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                {t('members.signedInAs', { email: user.email })}
              </p>
            )}
          </div>

          {/* Invitations List or Empty State */}
          {error ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center dark:border-rose-800 dark:bg-rose-950/30">
              <AlertCircle className="mx-auto mb-3 h-7 w-7 text-rose-700 dark:text-rose-400" />
              <p className="text-sm font-semibold text-rose-900 dark:text-rose-200">
                {t('members.loadErrorTitle')}
              </p>
              <p className="mt-1 text-xs text-rose-800 dark:text-rose-300">{error}</p>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setReloadKey((key) => key + 1);
                }}
                className="mt-4 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-rose-700 px-4 text-xs font-bold text-white hover:bg-rose-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{t('members.retry')}</span>
              </button>
            </div>
          ) : invitations.length === 0 ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 text-center">
              <Mail className="mx-auto mb-4 h-12 w-12 text-slate-300 dark:text-slate-600" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {t('members.noPendingInvitations')}
              </h2>
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {t('members.noInvitationsBody')}
              </p>
              {user?.email && (
                <p className="mt-3 text-xs font-medium text-slate-600 dark:text-slate-400">
                  {t('members.signedInEmail', { email: user.email })}
                </p>
              )}
              <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
                <button
                  type="button"
                  onClick={handleCreateStore}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#14532D] px-6 text-sm font-bold text-white transition-colors hover:bg-[#0F3D22] dark:bg-emerald-700 dark:hover:bg-emerald-600"
                >
                  <Building2 className="h-4 w-4" />
                  <span>{t('members.createNewStore')}</span>
                </button>
                <Link
                  href="/"
                  onClick={handleBackToApp}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-6 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>{t('members.backToApp')}</span>
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {invitations.map((invitation) => (
                <div
                  key={invitation.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40">
                        <Building2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                          {invitation.store_name || t('members.unknownStore')}
                        </h3>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <Badge variant="info" size="sm">
                            {t(`members.${invitation.role}`)}
                          </Badge>
                          {invitation.invited_by_name && (
                            <>
                              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">•</span>
                              <span>{t('members.invitedBy', { name: invitation.invited_by_name })}</span>
                            </>
                          )}
                          <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">•</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock3 className="h-3 w-3" />
                            {t('members.invitationExpires', { date: formatDate(invitation.expires_at) })}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAccept(invitation)}
                      disabled={acceptingId === invitation.id}
                      className="flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#14532D] px-4 text-sm font-bold text-white transition-colors hover:bg-[#0F3D22] disabled:opacity-50 dark:bg-emerald-700 dark:hover:bg-emerald-600"
                    >
                      {acceptingId === invitation.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <span>{t('members.acceptInvitation')}</span>
                          <ArrowRight className="h-4 w-4" />
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))}

              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {t('members.mustMatchEmail')}
                </p>
              </div>
            </div>
          )}

          {/* Account Switcher */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 text-xs font-mono">
                  {user?.name?.charAt(0).toUpperCase() || 'U'}
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    {user?.name || user?.email || 'User'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {user?.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSwitchAccount}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{t('members.switchAccount')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}