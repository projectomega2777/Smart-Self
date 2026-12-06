'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogOut,
  Mail,
  ShieldCheck,
  Sparkles,
  Store,
  User as UserIcon,
  Users,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage, LanguageCode } from '@/context/LanguageContext';
import { isSupabaseConfigured } from '@/lib/supabase';
import { triggerHaptic } from '@/lib/utils';
import { safeInternalNextPath } from '@/lib/auth-session';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AuthPage() {
  const router = useRouter();
  const { t, language, setLanguage } = useLanguage();
  const {
    user,
    currentStore,
    stores,
    isAuthenticated,
    isLoading,
    sessionExpired,
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    logout,
    switchStore,
    updateStoreProfile,
    resendConfirmationEmail,
    requestPasswordReset,
  } = useAuth();

  const [authMode, setAuthMode] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authSuccessNotice, setAuthSuccessNotice] = useState('');
  const [sessionNotice, setSessionNotice] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [nextPath, setNextPath] = useState('/');
  const [resendLoading, setResendLoading] = useState(false);
  const [resendNotice, setResendNotice] = useState('');

  // Store profile edit states (only rendered while signed in).
  const [editStoreName, setEditStoreName] = useState(currentStore.name);
  const [editBranchName, setEditBranchName] = useState(
    currentStore.branch_name || ''
  );
  const [editAddress, setEditAddress] = useState(currentStore.address || '');
  const [editUpi, setEditUpi] = useState(currentStore.upi_id || '');
  const [profileSaved, setProfileSaved] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const params = new URLSearchParams(window.location.search);
    setNextPath(safeInternalNextPath(params.get('next')));

    const emailParam = params.get('email');
    if (emailParam && EMAIL_PATTERN.test(emailParam)) {
      setEmail(emailParam);
    }

    if (params.get('reason') === 'expired' || sessionExpired) {
      setSessionNotice(t('auth.sessionExpired'));
    }
  }, [sessionExpired, t]);

  useEffect(() => {
    if (!isLoading && isAuthenticated && nextPath !== '/') {
      router.replace(nextPath);
    }
  }, [isLoading, isAuthenticated, nextPath, router]);

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccessNotice('');
    setSessionNotice('');
    triggerHaptic(30);

    const normalizedEmail = email.trim();
    const emailPattern = EMAIL_PATTERN;

    if (!normalizedEmail) {
      setAuthError(t('auth.emailRequired'));
      return;
    }
    if (!emailPattern.test(normalizedEmail)) {
      setAuthError(t('auth.invalidEmail'));
      return;
    }
    if (authMode !== 'forgot' && !password) {
      setAuthError(t('auth.passwordRequired'));
      return;
    }
    if (authMode === 'signup' && password.length < 6) {
      setAuthError(t('auth.passwordMinLength'));
      return;
    }

    setIsSubmitting(true);
    try {
      if (authMode === 'forgot') {
        await requestPasswordReset(normalizedEmail);
        setAuthSuccessNotice(t('auth.resetEmailSent'));
        return;
      }

      if (authMode === 'signup') {
        const result = await signUpWithEmail(
          normalizedEmail,
          password,
          fullName.trim() || undefined
        );
        if (result.needsEmailConfirmation) {
          setAuthSuccessNotice(t('auth.confirmEmailNotice'));
          setAuthMode('signin');
          setPassword('');
          return;
        }
        // Signup returned a session - redirect to join page
        router.replace('/join');
        return;
      }

      const result = await signInWithEmail(normalizedEmail, password);
      if (result.hasResolvedStore) {
        router.replace(nextPath);
      } else {
        router.replace('/join');
      }
    } catch (error) {
      setAuthError(
        error instanceof Error
          ? error.message
          : 'Authentication failed. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    setAuthError('');
    setSessionNotice('');
    triggerHaptic(30);
    setIsSubmitting(true);
    try {
      await signInWithGoogle(nextPath);
    } catch (error) {
      setAuthError(
        error instanceof Error
          ? error.message
          : 'Authentication failed. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogout = async () => {
    triggerHaptic(20);
    setIsSubmitting(true);
    try {
      await logout();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendConfirmation = async () => {
    if (!email.trim()) return;
    setResendLoading(true);
    setResendNotice('');
    try {
      await resendConfirmationEmail(email.trim());
      setResendNotice(t('auth.confirmationResent'));
    } catch (error) {
      setResendNotice(
        error instanceof Error
          ? error.message
          : 'Failed to resend confirmation email.'
      );
    } finally {
      setResendLoading(false);
    }
  };

  const handleSaveStoreProfile = (e: React.FormEvent) => {
    e.preventDefault();
    triggerHaptic(25);
    updateStoreProfile({
      ...currentStore,
      name: editStoreName,
      branch_name: editBranchName,
      address: editAddress,
      upi_id: editUpi,
    });
    setProfileSaved(true);
    setTimeout(() => setProfileSaved(false), 2500);
  };

  const handleLanguage = (next: LanguageCode) => {
    if (next === language) return;
    triggerHaptic(12);
    setLanguage(next);
  };

  const providerLabel =
    user?.auth_provider === 'google'
      ? 'Google'
      : user?.auth_provider === 'phone'
        ? 'Phone'
        : 'Email';

  const languageToggle = (
    <div
      className="inline-flex items-center rounded-full border border-slate-200 bg-white/80 p-0.5 shadow-xs dark:border-slate-700 dark:bg-slate-900/80"
      role="group"
      aria-label={t('settings.language')}
    >
      {(
        [
          { code: 'en' as LanguageCode, label: 'EN' },
          { code: 'hi' as LanguageCode, label: 'हिं' },
        ] as const
      ).map((option) => (
        <button
          key={option.code}
          type="button"
          onClick={() => handleLanguage(option.code)}
          aria-pressed={language === option.code}
          className={`min-h-[30px] min-w-[36px] rounded-full px-2 text-[11px] font-bold transition-colors ${
            language === option.code
              ? 'bg-[#1E3A8A] text-white shadow-xs dark:bg-blue-700'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F7F4] text-slate-900 dark:bg-slate-950 dark:text-white">
      <div className="mx-auto grid min-h-screen w-full max-w-6xl lg:grid-cols-[1.02fr_0.98fr]">
        {/* Brand panel */}
        <aside className="relative hidden overflow-hidden bg-[#1E3A8A] px-10 py-12 text-white lg:flex lg:flex-col lg:justify-between">
          <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-blue-400/20 blur-2xl" />
          <div className="pointer-events-none absolute -bottom-28 -left-20 h-80 w-80 rounded-full bg-lime-300/10 blur-2xl" />

          <div className="relative">
            <div className="flex items-center gap-3">
              <img
                src="/images/smartself-logo.png"
                alt="SmartSelf"
                className="h-11 w-11 rounded-2xl object-contain bg-white p-1 ring-1 ring-white/30 shadow-sm"
              />
              <div>
                <p className="text-lg font-bold tracking-tight">Smart Self</p>
                <p className="text-xs font-medium text-blue-100/70">
                  किराना स्टोर रजिस्टर
                </p>
              </div>
            </div>

            <div className="mt-16 max-w-md space-y-5">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold text-blue-50">
                <Sparkles className="h-3.5 w-3.5" />
                {t('auth.brandEyebrow')}
              </div>
              <h1 className="text-3xl font-black leading-tight tracking-tight">
                {t('auth.brandTitle')}
              </h1>
              <p className="text-sm leading-relaxed text-blue-50/80">
                {t('auth.brandSubtitle')}
              </p>
            </div>

            <ul className="mt-10 space-y-4">
              {[
                {
                  icon: ShieldCheck,
                  title: t('auth.featureSecureTitle'),
                  body: t('auth.featureSecureBody'),
                },
                {
                  icon: Users,
                  title: t('auth.featureTeamTitle'),
                  body: t('auth.featureTeamBody'),
                },
                {
                  icon: Building2,
                  title: t('auth.featureBranchesTitle'),
                  body: t('auth.featureBranchesBody'),
                },
              ].map((feature) => {
                const Icon = feature.icon;
                return (
                  <li key={feature.title} className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-sm font-semibold">{feature.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-blue-50/70">
                        {feature.body}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <p className="relative mt-12 text-[11px] font-medium text-blue-100/50">
            {t('auth.brandFooter')}
          </p>
        </aside>

        {/* Form panel */}
        <main className="flex flex-col px-4 py-5 sm:px-8 sm:py-8">
          <div className="flex items-center justify-between">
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

          <div className="flex flex-1 items-center justify-center py-6 sm:py-10">
            <div className="w-full max-w-md">
              {/* Mobile brand */}
              <div className="mb-6 flex items-center gap-3 lg:hidden">
                <img
                  src="/images/smartself-logo.png"
                  alt="SmartSelf"
                  className="h-11 w-11 rounded-2xl object-contain bg-white p-1 shadow-sm border border-slate-200 dark:border-slate-700"
                />
                <div>
                  <p className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                    Smart Self
                  </p>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {t('auth.brandFooter')}
                  </p>
                </div>
              </div>

              {isLoading ? (
                <div className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-col items-center gap-3 text-center">
                    <Loader2 className="h-6 w-6 animate-spin text-blue-700 dark:text-blue-400" />
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {t('auth.checkingSession')}
                    </p>
                  </div>
                </div>
              ) : isAuthenticated && user ? (
                <div className="space-y-4">
                  <section className="rounded-3xl border border-blue-200 bg-white p-5 shadow-sm dark:border-blue-900/70 dark:bg-slate-900">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#1E3A8A] text-lg font-bold text-white shadow-sm">
                          {user.name.charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h1 className="truncate text-base font-bold text-slate-900 dark:text-white">
                              {user.name}
                            </h1>
                            <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#1E3A8A] ring-1 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800">
                              {user.role}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                            {user.email || user.phone || '—'}
                          </p>
                          <p className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                            <CheckCircle2 className="h-3 w-3" />
                            {t('auth.loggedInAs')} {providerLabel}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col gap-2 shrink-0 sm:flex-row">
                        <button
                          type="button"
                          onClick={handleLogout}
                          disabled={isSubmitting}
                          className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-slate-100 px-3 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-200 disabled:opacity-50 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          {isSubmitting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <LogOut className="h-3.5 w-3.5" />
                          )}
                          <span>{t('settings.logout')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleLogout}
                          disabled={isSubmitting}
                          className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          <UserIcon className="h-3.5 w-3.5" />
                          <span>{t('auth.switchAccount')}</span>
                        </button>
                      </div>
                    </div>

                    <Link
                      href={nextPath}
                      className="mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#1E3A8A] px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#1D4ED8] dark:bg-blue-700 dark:hover:bg-blue-600"
                    >
                      <span>{t('auth.continueToApp')}</span>
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </section>

                  {/* Branch switcher */}
                  <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                      <Building2 className="h-4 w-4 text-[#1E3A8A] dark:text-blue-400" />
                      <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                        {t('settings.sectionStore')}
                      </h2>
                    </div>
                    <div className="mt-3 space-y-2">
                      {stores.map((storeOption) => {
                        const isSelected = storeOption.id === currentStore.id;
                        return (
                          <button
                            key={storeOption.id}
                            type="button"
                            onClick={() => {
                              triggerHaptic(15);
                              switchStore(storeOption.id);
                            }}
                            className={`flex min-h-[52px] w-full items-center justify-between rounded-xl border p-3 text-left transition-colors ${
                              isSelected
                                ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600 dark:border-blue-700 dark:bg-blue-950/40'
                                : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                            }`}
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-xs font-bold text-slate-900 dark:text-white">
                                {storeOption.name}
                              </span>
                              <span className="mt-0.5 block truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {storeOption.branch_name ||
                                  storeOption.branch_code}
                              </span>
                            </span>
                            <span
                              className={`ml-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                                isSelected
                                  ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white dark:border-blue-600 dark:bg-blue-600'
                                  : 'border-slate-300 dark:border-slate-600'
                              }`}
                            >
                              {isSelected && (
                                <Check className="h-3 w-3 stroke-[3px]" />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* Store profile */}
                  <details className="group rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      <Store className="h-4 w-4 text-amber-500" />
                      <span>{t('settings.saveStoreProfile')}</span>
                    </summary>
                    <form
                      onSubmit={handleSaveStoreProfile}
                      className="mt-4 space-y-3"
                    >
                      {[
                        {
                          id: 'store-name',
                          label: t('settings.storeName'),
                          value: editStoreName,
                          onChange: setEditStoreName,
                          type: 'text',
                        },
                        {
                          id: 'branch-name',
                          label: t('settings.branchName'),
                          value: editBranchName,
                          onChange: setEditBranchName,
                          type: 'text',
                        },
                        {
                          id: 'store-address',
                          label: t('settings.address'),
                          value: editAddress,
                          onChange: setEditAddress,
                          type: 'text',
                        },
                        {
                          id: 'store-upi',
                          label: t('settings.upiId'),
                          value: editUpi,
                          onChange: setEditUpi,
                          type: 'text',
                        },
                      ].map((field) => (
                        <div key={field.id}>
                          <label
                            htmlFor={field.id}
                            className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300"
                          >
                            {field.label}
                          </label>
                          <input
                            id={field.id}
                            type={field.type}
                            value={field.value}
                            onChange={(event) =>
                              field.onChange(event.target.value)
                            }
                            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 outline-none transition-colors focus:border-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-blue-500"
                          />
                        </div>
                      ))}
                      <button
                        type="submit"
                        className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#1E3A8A] text-sm font-bold text-white transition-colors hover:bg-[#1D4ED8] dark:bg-blue-700 dark:hover:bg-blue-600"
                      >
                        {profileSaved ? (
                          <>
                            <Check className="h-4 w-4 stroke-[3px]" />
                            <span>{t('settings.profileSaved')}</span>
                          </>
                        ) : (
                          <span>{t('settings.saveStoreProfile')}</span>
                        )}
                      </button>
                    </form>
                  </details>
                </div>
              ) : (
                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-[0_18px_50px_-30px_rgba(15,23,42,0.35)] sm:p-8 dark:border-slate-800 dark:bg-slate-900">
                  <div className="mb-5 grid grid-cols-2 rounded-2xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-800/70">
                    {(
                      [
                        { mode: 'signin' as const, label: t('auth.signIn') },
                        { mode: 'signup' as const, label: t('auth.signUp') },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.mode}
                        type="button"
                        onClick={() => {
                          setAuthMode(tab.mode);
                          setAuthError('');
                          setAuthSuccessNotice('');
                        }}
                        className={`min-h-[40px] rounded-xl text-xs font-bold transition-colors ${
                          authMode === tab.mode
                            ? 'bg-[#1E3A8A] text-white shadow-xs dark:bg-blue-700'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[#1E3A8A] ring-1 ring-blue-100 dark:bg-blue-950/50 dark:text-blue-300 dark:ring-blue-900">
                      <Lock className="h-3 w-3" />
                      {t('auth.secureAccess')}
                    </div>
                    <h1 className="pt-1 text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                      {authMode === 'signup'
                        ? t('auth.createAccountTitle')
                        : authMode === 'forgot'
                          ? t('auth.resetPasswordTitle')
                          : t('auth.title')}
                    </h1>
                    <p className="text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                      {authMode === 'signup'
                        ? t('auth.createAccountSubtitle')
                        : authMode === 'forgot'
                          ? t('auth.resetPasswordSubtitle')
                          : t('auth.subtitle')}
                    </p>
                  </div>

                  {authSuccessNotice && (
                    <div
                      role="status"
                      className="mt-5 rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs font-semibold leading-relaxed text-blue-900 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-blue-200"
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <span>{authSuccessNotice}</span>
                        {authMode !== 'forgot' && (
                          <button
                            type="button"
                            onClick={handleResendConfirmation}
                            disabled={resendLoading || !email.trim()}
                            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 text-xs font-bold text-blue-700 transition-colors hover:bg-blue-50 disabled:opacity-50 dark:border-blue-700 dark:bg-slate-800 dark:text-blue-300 dark:hover:bg-blue-950/40"
                          >
                            {resendLoading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Mail className="h-3.5 w-3.5" />
                            )}
                            <span>{t('auth.resendConfirmation')}</span>
                          </button>
                        )}
                      </div>
                      {resendNotice && (
                        <p className="mt-2 text-[11px] font-medium text-blue-700 dark:text-blue-300">
                          {resendNotice}
                        </p>
                      )}
                    </div>
                  )}

                  {sessionNotice && (
                    <div
                      role="status"
                      className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold leading-relaxed text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200"
                    >
                      {sessionNotice}
                    </div>
                  )}

                  {!isSupabaseConfigured && (
                    <div
                      role="alert"
                      className="mt-5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                    >
                      {t('auth.authNotConfigured')}
                    </div>
                  )}

                  <form
                    onSubmit={handleEmailAuth}
                    noValidate
                    className="mt-6 space-y-4"
                  >
                    {authMode === 'signup' && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="auth-full-name"
                          className="block text-xs font-bold text-slate-700 dark:text-slate-300"
                        >
                          {t('auth.fullNameLabel')}
                        </label>
                        <div className="relative">
                          <UserIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                          <input
                            id="auth-full-name"
                            type="text"
                            autoComplete="name"
                            value={fullName}
                            onChange={(event) => {
                              setFullName(event.target.value);
                              if (authError) setAuthError('');
                            }}
                            placeholder={t('auth.fullNamePlaceholder')}
                            className="min-h-[50px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm font-semibold text-slate-900 outline-none transition-colors placeholder:font-normal placeholder:text-slate-400 focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-700/15 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-blue-500"
                          />
                        </div>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <label
                        htmlFor="auth-email"
                        className="block text-xs font-bold text-slate-700 dark:text-slate-300"
                      >
                        {t('auth.emailLabel')}
                      </label>
                      <div className="relative">
                        <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                          id="auth-email"
                          type="email"
                          inputMode="email"
                          autoComplete="email"
                          autoCapitalize="none"
                          spellCheck={false}
                          required
                          value={email}
                          onChange={(event) => {
                            setEmail(event.target.value);
                            if (authError) setAuthError('');
                          }}
                          placeholder="owner@example.com"
                          aria-invalid={Boolean(authError)}
                          aria-describedby={
                            authError ? 'auth-error' : undefined
                          }
                          className="min-h-[50px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm font-semibold text-slate-900 outline-none transition-colors placeholder:font-normal placeholder:text-slate-400 focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-700/15 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-blue-500"
                        />
                      </div>
                    </div>

                    {authMode !== 'forgot' && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="auth-password"
                            className="block text-xs font-bold text-slate-700 dark:text-slate-300"
                          >
                            {t('auth.passwordLabel')}
                          </label>
                          {authMode === 'signin' && (
                            <button
                              type="button"
                              onClick={() => {
                                setAuthMode('forgot');
                                setAuthError('');
                                setAuthSuccessNotice('');
                                setSessionNotice('');
                              }}
                              className="text-xs font-semibold text-blue-700 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300"
                            >
                              {t('auth.forgotPassword')}
                            </button>
                          )}
                        </div>
                        <div className="relative">
                          <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                          <input
                            id="auth-password"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                            required
                            value={password}
                            onChange={(event) => {
                              setPassword(event.target.value);
                              if (authError) setAuthError('');
                            }}
                            placeholder="••••••••"
                            aria-invalid={Boolean(authError)}
                            aria-describedby={
                              authError ? 'auth-error' : undefined
                            }
                            className="min-h-[50px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-12 text-sm font-semibold text-slate-900 outline-none transition-colors placeholder:font-normal placeholder:text-slate-400 focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-700/15 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-blue-500"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((visible) => !visible)}
                            aria-label={
                              showPassword
                                ? t('auth.hidePassword')
                                : t('auth.showPassword')
                            }
                            aria-pressed={showPassword}
                            className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 transition-colors hover:text-slate-800 dark:hover:text-slate-200"
                          >
                            {showPassword ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>
                    )}

                    {authError && (
                      <div
                        id="auth-error"
                        role="alert"
                        className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold leading-relaxed text-red-700 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-300"
                      >
                        {authError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={!isSupabaseConfigured || isSubmitting}
                      className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#1E3A8A] px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-700 dark:hover:bg-blue-600"
                    >
                      {isSubmitting && (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      )}
                      <span>
                        {isSubmitting
                          ? authMode === 'signup'
                            ? t('auth.signingUp')
                            : authMode === 'forgot'
                              ? t('auth.sendingResetLink')
                              : t('auth.signingIn')
                          : authMode === 'signup'
                            ? t('auth.signUp')
                            : authMode === 'forgot'
                              ? t('auth.sendResetLink')
                              : t('auth.signIn')}
                      </span>
                      {!isSubmitting && <ArrowRight className="h-4 w-4" />}
                    </button>

                    {authMode === 'forgot' && (
                      <button
                        type="button"
                        onClick={() => {
                          setAuthMode('signin');
                          setAuthError('');
                          setAuthSuccessNotice('');
                        }}
                        className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        <span>{t('auth.backToSignIn')}</span>
                      </button>
                    )}
                  </form>

                  <div className="my-5 flex items-center gap-3">
                    <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {t('auth.or')}
                    </span>
                    <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  </div>

                  <button
                    type="button"
                    onClick={handleGoogleLogin}
                    disabled={!isSupabaseConfigured || isSubmitting}
                    className="flex min-h-[50px] w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 shadow-xs transition-colors hover:border-slate-400 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-white dark:hover:bg-slate-700"
                  >
                    {isSubmitting ? (
                      <Loader2 className="h-5 w-5 animate-spin text-slate-500" />
                    ) : (
                      <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                        />
                      </svg>
                    )}
                    <span>
                      {isSubmitting
                        ? t('auth.redirecting')
                        : t('auth.googleLogin')}
                    </span>
                  </button>

                  <p className="mt-4 text-center text-sm text-slate-500 dark:text-slate-400">
                    <Link
                      href="/join"
                      className="font-semibold text-blue-700 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300 underline"
                      onClick={() => triggerHaptic(15)}
                    >
                      {t('auth.joinTeamPrompt')}
                    </Link>
                  </p>

                  <p className="mt-5 text-center text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
                    {t('auth.secureNote')}
                  </p>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
