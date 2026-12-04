'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  MapPin,
  Phone,
  ShieldCheck,
  Store,
  User as UserIcon,
  Users,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage, LanguageCode } from '@/context/LanguageContext';
import { safeInternalNextPath } from '@/lib/auth-session';
import { triggerHaptic } from '@/lib/utils';
import { MemberService } from '@/lib/member-service';

const E164_PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;

function normalizePhoneE164(raw: string): string {
  const cleaned = raw.replace(/[\s()-]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned;
  if (/^\d{10}$/.test(cleaned)) return `+91${cleaned}`;
  return cleaned;
}

export default function OnboardingPage() {
  const router = useRouter();
  const { t, language, setLanguage } = useLanguage();
  const {
    user,
    currentStore,
    isLoading,
    hasResolvedStore,
    sendPhoneVerificationOtp,
    verifyPhoneOtp,
    completeOnboarding,
  } = useAuth();

  const [invitations, setInvitations] = useState<Array<{
    id: string;
    store_name?: string;
    role: string;
  }>>([]);
  const [invitesLoading, setInvitesLoading] = useState(true);

  const [fullName, setFullName] = useState('');
  const [storeName, setStoreName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [nextPath, setNextPath] = useState('/');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    setNextPath(safeInternalNextPath(params.get('next')));
  }, []);

  useEffect(() => {
    if (hasResolvedStore && user) {
      router.replace('/');
      return;
    }
  }, [hasResolvedStore, user, router]);

  useEffect(() => {
    const loadInvitations = async () => {
      if (!user) {
        setInvitesLoading(false);
        return;
      }
      try {
        const data = await MemberService.getMyInvitations();
        setInvitations(data);
      } catch {
        // Ignore errors - invitations are optional
      } finally {
        setInvitesLoading(false);
      }
    };
    loadInvitations();
  }, [user]);

  useEffect(() => {
    if (user?.name && !fullName) setFullName(user.name);
    if (user?.phone && !phone) {
      setPhone(user.phone);
      setPhoneVerified(true);
    }
    if (
      currentStore?.id &&
      currentStore.id !== 'store-branch-1' &&
      currentStore.name &&
      !storeName
    ) {
      setStoreName(currentStore.name);
      if (currentStore.address && !address) setAddress(currentStore.address);
    }
  }, [
    user?.name,
    user?.phone,
    currentStore?.id,
    currentStore?.name,
    currentStore?.address,
    fullName,
    phone,
    storeName,
    address,
  ]);

  const handleSendOtp = async () => {
    setErrorMsg('');
    setStatusMsg('');
    triggerHaptic(20);

    const normalized = normalizePhoneE164(phone);
    if (!normalized) {
      setErrorMsg(t('onboarding.phoneRequired'));
      return;
    }
    if (!E164_PHONE_PATTERN.test(normalized)) {
      setErrorMsg(t('onboarding.invalidPhone'));
      return;
    }
    setPhone(normalized);

    setIsSendingOtp(true);
    try {
      await sendPhoneVerificationOtp(normalized);
      setOtpSent(true);
      setStatusMsg(t('onboarding.otpSentNotice'));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to send verification OTP.'
      );
    } finally {
      setIsSendingOtp(false);
    }
  };

  const handleVerifyOtp = async () => {
    setErrorMsg('');
    setStatusMsg('');
    triggerHaptic(20);

    const normalized = normalizePhoneE164(phone);
    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMsg(t('onboarding.otpRequired'));
      return;
    }

    setIsVerifyingOtp(true);
    try {
      await verifyPhoneOtp(normalized, cleanOtp);
      setPhoneVerified(true);
      setOtpSent(false);
      setStatusMsg(t('onboarding.phoneVerified'));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Invalid or expired OTP.'
      );
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    triggerHaptic(25);

    if (!fullName.trim()) {
      setErrorMsg(t('onboarding.ownerNameRequired'));
      return;
    }
    if (!storeName.trim()) {
      setErrorMsg(t('onboarding.storeNameRequired'));
      return;
    }
    const normalized = normalizePhoneE164(phone);
    if (!normalized) {
      setErrorMsg(t('onboarding.phoneRequired'));
      return;
    }
    if (!E164_PHONE_PATTERN.test(normalized)) {
      setErrorMsg(t('onboarding.invalidPhone'));
      return;
    }

    setIsSaving(true);
    try {
      await completeOnboarding({
        fullName: fullName.trim(),
        storeName: storeName.trim(),
        phone: normalized,
        address: address.trim() || undefined,
      });
      router.replace(nextPath);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not save store details.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleLanguage = (next: LanguageCode) => {
    if (next === language) return;
    triggerHaptic(12);
    setLanguage(next);
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F7F4] dark:bg-slate-950">
        <Loader2 className="h-6 w-6 animate-spin text-[#1E3A8A] dark:text-blue-400" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6F7F4] px-4 py-6 text-slate-900 dark:bg-slate-950 dark:text-white sm:py-10">
      <div className="mx-auto w-full max-w-md space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img
              src="/images/smartself-logo.png"
              alt="SmartSelf"
              className="h-9 w-9 rounded-xl object-contain bg-white p-0.5 border border-slate-200 dark:border-slate-700"
            />
            <span className="text-sm font-bold tracking-tight">Smart Self</span>
          </div>

          <div
            className="inline-flex items-center rounded-full border border-slate-200 bg-white/80 p-0.5 dark:border-slate-700 dark:bg-slate-900/80"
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
                    ? 'bg-[#1E3A8A] text-white dark:bg-blue-700'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {code === 'en' ? 'EN' : 'हिं'}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-7">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[#1E3A8A] ring-1 ring-blue-100 dark:bg-blue-950/50 dark:text-blue-300 dark:ring-blue-900">
              <ShieldCheck className="h-3 w-3" />
              {t('onboarding.badge')}
            </div>
            <h1 className="pt-1 text-xl font-black tracking-tight">
              {t('onboarding.title')}
            </h1>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {t('onboarding.subtitle')}
            </p>
          </div>

          {!invitesLoading && invitations.length > 0 && (
            <div className="mt-4 rounded-2xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-900/70 dark:bg-blue-950/30">
              <div className="flex items-start gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-900/60">
                  <Users className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    {t('onboarding.pendingInvitationsTitle')}
                  </h2>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                    {t('onboarding.pendingInvitationsBody', { count: invitations.length })}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {invitations.slice(0, 3).map((inv) => (
                      <span
                        key={inv.id}
                        className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                      >
                        {inv.store_name || t('members.unknownStore')}
                        <span className="text-[9px] opacity-70">
                          {t(`members.${inv.role}`)}
                        </span>
                      </span>
                    ))}
                    {invitations.length > 3 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        +{invitations.length - 3} more
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => router.push('/join')}
                    className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-3 text-xs font-bold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-700"
                  >
                    <ArrowRight className="h-3.5 w-3.5" />
                    {t('onboarding.joinStore')}
                  </button>
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="onb-owner-name"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300"
              >
                {t('onboarding.ownerNameLabel')}
              </label>
              <div className="relative">
                <UserIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="onb-owner-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder={t('onboarding.ownerNamePlaceholder')}
                  className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm font-semibold outline-none focus:border-[#1E3A8A] dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-blue-500"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="onb-store-name"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300"
              >
                {t('onboarding.storeNameLabel')}
              </label>
              <div className="relative">
                <Store className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="onb-store-name"
                  type="text"
                  required
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  placeholder={t('onboarding.storeNamePlaceholder')}
                  className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm font-semibold outline-none focus:border-[#1E3A8A] dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-blue-500"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="onb-phone"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300"
                >
                  {t('onboarding.phoneLabel')}
                </label>
                {phoneVerified && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 dark:text-blue-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {t('onboarding.phoneVerified')}
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="onb-phone"
                    type="tel"
                    inputMode="tel"
                    required
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      if (phoneVerified) setPhoneVerified(false);
                    }}
                    placeholder="+919876543210"
                    className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm font-semibold outline-none focus:border-[#1E3A8A] dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-blue-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSendOtp}
                  disabled={isSendingOtp || !phone.trim()}
                  className="min-h-[46px] shrink-0 rounded-xl border border-blue-700/30 bg-blue-50 px-3.5 text-xs font-bold text-[#1E3A8A] transition-colors hover:bg-blue-100 disabled:opacity-50 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
                >
                  {isSendingOtp
                    ? t('onboarding.sendingOtp')
                    : t('onboarding.sendOtp')}
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                {t('onboarding.phoneHint')}
              </p>
            </div>

            {otpSent && !phoneVerified && (
              <div className="space-y-1.5 rounded-2xl border border-blue-200 bg-blue-50/60 p-3 dark:border-blue-900/70 dark:bg-blue-950/30">
                <label
                  htmlFor="onb-otp"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300"
                >
                  {t('onboarding.otpLabel')}
                </label>
                <div className="flex gap-2">
                  <input
                    id="onb-otp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder={t('onboarding.otpPlaceholder')}
                    className="min-h-[42px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold tracking-widest outline-none focus:border-[#1E3A8A] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={handleVerifyOtp}
                    disabled={isVerifyingOtp || otp.length !== 6}
                    className="min-h-[42px] shrink-0 rounded-xl bg-[#1E3A8A] px-3.5 text-xs font-bold text-white hover:bg-[#1D4ED8] disabled:opacity-50 dark:bg-blue-700"
                  >
                    {isVerifyingOtp
                      ? t('onboarding.verifyingPhone')
                      : t('onboarding.verifyPhone')}
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="onb-address"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300"
              >
                {t('onboarding.addressLabel')}
              </label>
              <div className="relative">
                <MapPin className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="onb-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={t('onboarding.addressPlaceholder')}
                  className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm font-semibold outline-none focus:border-[#1E3A8A] dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-blue-500"
                />
              </div>
            </div>

            {statusMsg && (
              <div
                role="status"
                className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs font-semibold text-blue-900 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-blue-200"
              >
                {statusMsg}
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-300"
              >
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={isSaving}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#1E3A8A] px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#1D4ED8] disabled:opacity-50 dark:bg-blue-700 dark:hover:bg-blue-600"
            >
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {isSaving
                  ? t('onboarding.savingSetup')
                  : t('onboarding.completeSetup')}
              </span>
              {!isSaving && <ArrowRight className="h-4 w-4" />}
            </button>

            <p className="text-center text-[11px] text-slate-400 dark:text-slate-500">
              {t('onboarding.skipPhoneNote')}
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}
