'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase';
import { triggerHaptic } from '@/lib/utils';

export default function ResetPasswordPage() {
  const router = useRouter();
  const { t } = useLanguage();
  const { updatePassword } = useAuth();

  const [checkingLink, setCheckingLink] = useState(true);
  const [hasRecoverySession, setHasRecoverySession] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [updated, setUpdated] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (!isSupabaseConfigured) {
      setCheckingLink(false);
      setHasRecoverySession(false);
      return;
    }

    const supabase = getSupabase();
    if (!supabase) {
      setCheckingLink(false);
      setHasRecoverySession(false);
      return;
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('error') || params.get('error_description')) {
      setCheckingLink(false);
      setHasRecoverySession(false);
      return;
    }

    let active = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY' || Boolean(session)) {
        setHasRecoverySession(true);
        setCheckingLink(false);
      }
    });

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        if (data.session) {
          setHasRecoverySession(true);
        }
        setCheckingLink(false);
      })
      .catch(() => {
        if (!active) return;
        setCheckingLink(false);
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    triggerHaptic(30);

    if (newPassword.length < 6) {
      setError(t('auth.passwordMinLength'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('auth.passwordMismatch'));
      return;
    }

    setIsSubmitting(true);
    try {
      await updatePassword(newPassword);
      setUpdated(true);
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to update password. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4 pb-20">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 dark:border-slate-800 dark:bg-slate-900">
        {checkingLink ? (
          <div className="space-y-3 py-6 text-center">
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-[#1E3A8A] dark:text-blue-400" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
              {t('auth.resetPasswordTitle')}
            </p>
          </div>
        ) : updated ? (
          <div className="space-y-4 py-2 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-700 dark:text-emerald-400" />
            <h1 className="text-xl font-black text-slate-900 dark:text-white">
              {t('auth.newPasswordTitle')}
            </h1>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {t('auth.passwordUpdated')}
            </p>
            <button
              type="button"
              onClick={() => router.replace('/')}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#1E3A8A] px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#1D4ED8] dark:bg-blue-700 dark:hover:bg-blue-600"
            >
              <span>{t('auth.continueToApp')}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        ) : !hasRecoverySession ? (
          <div className="space-y-4 py-2 text-center">
            <AlertCircle className="mx-auto h-9 w-9 text-red-600 dark:text-red-400" />
            <h1 className="text-lg font-black text-slate-900 dark:text-white">
              {t('auth.resetPasswordTitle')}
            </h1>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {t('auth.recoveryInvalidLink')}
            </p>
            <Link
              href="/auth"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#1E3A8A] px-4 text-xs font-bold text-white hover:bg-[#1D4ED8] dark:bg-blue-700 dark:hover:bg-blue-600"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>{t('auth.backToSignIn')}</span>
            </Link>
          </div>
        ) : (
          <div>
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[#1E3A8A] ring-1 ring-blue-100 dark:bg-blue-950/50 dark:text-blue-300 dark:ring-blue-900">
                <Lock className="h-3 w-3" />
                {t('auth.secureAccess')}
              </div>
              <h1 className="pt-1 text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                {t('auth.newPasswordTitle')}
              </h1>
              <p className="text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                {t('auth.newPasswordSubtitle')}
              </p>
            </div>

            <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="new-password"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300"
                >
                  {t('auth.newPasswordLabel')}
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="new-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (error) setError('');
                    }}
                    placeholder="••••••••"
                    className="min-h-[50px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-12 text-sm font-semibold text-slate-900 outline-none transition-colors focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-700/15 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={
                      showPassword
                        ? t('auth.hidePassword')
                        : t('auth.showPassword')
                    }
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

              <div className="space-y-1.5">
                <label
                  htmlFor="confirm-password"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300"
                >
                  {t('auth.confirmPasswordLabel')}
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (error) setError('');
                    }}
                    placeholder="••••••••"
                    className="min-h-[50px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm font-semibold text-slate-900 outline-none transition-colors focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-700/15 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-blue-500"
                  />
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold leading-relaxed text-red-700 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#1E3A8A] px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-700 dark:hover:bg-blue-600"
              >
                {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {isSubmitting
                    ? t('auth.updatingPassword')
                    : t('auth.updatePassword')}
                </span>
                {!isSubmitting && <ArrowRight className="h-4 w-4" />}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
