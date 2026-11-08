'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  Store,
  LogOut,
  Check,
  Building2,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { triggerHaptic } from '@/lib/utils';

export default function AuthPage() {
  const router = useRouter();
  const { t } = useLanguage();
  const {
    user,
    currentStore,
    stores,
    isAuthenticated,
    loginWithGoogle,
    loginWithPhone,
    logout,
    switchStore,
    updateStoreProfile,
  } = useAuth();

  // Mode: 'google' | 'phone'
  const [authMethod, setAuthMethod] = useState<'google' | 'phone'>('google');
  const [phoneNumber, setPhoneNumber] = useState('9823456789');
  const [otpStep, setOtpStep] = useState(false);
  const [enteredOtp, setEnteredOtp] = useState('');
  const [otpError, setOtpError] = useState('');
  const [googleEmail, setGoogleEmail] = useState('ramesh.kirana@gmail.com');
  const [googleName, setGoogleName] = useState('Ramesh Sharma');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Store profile edit states
  const [editStoreName, setEditStoreName] = useState(currentStore.name);
  const [editBranchName, setEditBranchName] = useState(currentStore.branch_name || '');
  const [editAddress, setEditAddress] = useState(currentStore.address || '');
  const [editUpi, setEditUpi] = useState(currentStore.upi_id || '');
  const [profileSaved, setProfileSaved] = useState(false);

  const DEMO_OTP = '482910';

  const handleSendOtp = (e: React.FormEvent) => {
    e.preventDefault();
    if (phoneNumber.length < 10) return;
    triggerHaptic(20);
    setOtpStep(true);
    setOtpError('');
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    triggerHaptic(30);
    setIsSubmitting(true);
    if (enteredOtp !== DEMO_OTP && enteredOtp !== '123456') {
      setOtpError(`Invalid OTP. Test demo OTP is: ${DEMO_OTP}`);
      setIsSubmitting(false);
      return;
    }

    await loginWithPhone(`+91 ${phoneNumber}`, enteredOtp);
    setIsSubmitting(false);
  };

  const handleGoogleLogin = async () => {
    triggerHaptic(30);
    setIsSubmitting(true);
    await loginWithGoogle(googleEmail, googleName);
    setIsSubmitting(false);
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

  return (
    <div className="max-w-md mx-auto p-4 space-y-4 pb-20">
      {/* Top Header */}
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
        <Link
          href="/"
          onClick={() => triggerHaptic(15)}
          className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300 active:scale-95 transition-transform"
          aria-label={t('common.back')}
        >
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div className="text-center">
          <h1 className="text-base font-bold text-slate-900 dark:text-white">
            {t('auth.title')}
          </h1>
          <p className="text-[11px] text-slate-500">{t('auth.subtitle')}</p>
        </div>
        <div className="w-10" />
      </div>

      {/* User Login / Profile Card */}
      {isAuthenticated && user ? (
        <div className="bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-800 dark:bg-emerald-700 text-white font-bold text-lg flex items-center justify-center shadow-xs">
                {user.name.charAt(0)}
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    {user.name}
                  </h2>
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    {user.role}
                  </span>
                </div>
                <div className="text-xs text-slate-500">{user.email || user.phone}</div>
                <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1 mt-0.5">
                  <CheckCircle2 className="w-3 h-3" />
                  {t('auth.loggedInAs')} {user.auth_provider.toUpperCase()}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                logout();
              }}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-red-100 hover:bg-red-200 text-red-800 dark:bg-red-950 dark:text-red-300 text-xs font-bold flex items-center gap-1 active:scale-95 transition-all"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('settings.logout')}</span>
            </button>
          </div>
        </div>
      ) : (
        /* Login Form */
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-4">
          <div className="text-center space-y-0.5">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {t('auth.title')}
            </h2>
            <p className="text-xs text-slate-500">
              {t('auth.subtitle')}
            </p>
          </div>

          {/* Method Selector Tabs - 48px touch targets */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => setAuthMethod('google')}
              className={`min-h-[44px] rounded-lg text-xs font-bold transition-all ${
                authMethod === 'google'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              Google
            </button>
            <button
              type="button"
              onClick={() => setAuthMethod('phone')}
              className={`min-h-[44px] rounded-lg text-xs font-bold transition-all ${
                authMethod === 'phone'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              OTP
            </button>
          </div>

          {authMethod === 'google' ? (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                  {t('settings.userName')}
                </label>
                <input
                  type="text"
                  value={googleName}
                  onChange={(e) => setGoogleName(e.target.value)}
                  className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-white outline-none focus:border-emerald-700 dark:focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                  {t('settings.userEmail')}
                </label>
                <input
                  type="email"
                  value={googleEmail}
                  onChange={(e) => setGoogleEmail(e.target.value)}
                  className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-white outline-none focus:border-emerald-700 dark:focus:border-emerald-500"
                />
              </div>

              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={isSubmitting}
                className="w-full min-h-[48px] rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 hover:border-slate-400 text-slate-900 dark:text-white font-bold text-sm flex items-center justify-center gap-2.5 shadow-xs active:scale-95 transition-all"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24">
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
                <span>{t('auth.googleLogin')}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {!otpStep ? (
                <form onSubmit={handleSendOtp} className="space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                      {t('auth.phoneLabel')} (+91)
                    </label>
                    <div className="flex gap-2">
                      <span className="min-h-[48px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 flex items-center font-bold text-sm">
                        +91
                      </span>
                      <input
                        type="tel"
                        maxLength={10}
                        required
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, ''))}
                        placeholder="9823456789"
                        className="flex-1 min-h-[48px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-white outline-none focus:border-emerald-700 dark:focus:border-emerald-500"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="w-full min-h-[48px] rounded-xl bg-emerald-800 hover:bg-emerald-900 dark:bg-emerald-700 dark:hover:bg-emerald-800 text-white font-bold text-sm flex items-center justify-center gap-2 active:scale-95 transition-all"
                  >
                    <span>{t('auth.sendOtp')}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-3">
                  <div className="bg-emerald-50 dark:bg-emerald-950/60 p-3 rounded-xl border border-emerald-300 dark:border-emerald-800 text-xs">
                    <span className="text-emerald-900 dark:text-emerald-200 font-bold block">
                      OTP Sent to +91 {phoneNumber}
                    </span>
                    <span className="text-emerald-700 dark:text-emerald-400 text-[11px]">
                      Test Demo OTP:{' '}
                      <button
                        type="button"
                        onClick={() => setEnteredOtp(DEMO_OTP)}
                        className="underline font-bold text-emerald-900 dark:text-white"
                      >
                        {DEMO_OTP} (Tap to Autofill)
                      </button>
                    </span>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                      {t('auth.enterOtp')}
                    </label>
                    <input
                      type="text"
                      maxLength={6}
                      required
                      value={enteredOtp}
                      onChange={(e) => setEnteredOtp(e.target.value)}
                      placeholder="482910"
                      className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-center tracking-[8px] text-lg font-bold text-slate-900 dark:text-white outline-none focus:border-emerald-700 dark:focus:border-emerald-500"
                    />
                  </div>

                  {otpError && (
                    <div className="text-xs text-red-600 font-bold">{otpError}</div>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setOtpStep(false)}
                      className="min-h-[48px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold"
                    >
                      {t('common.back')}
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="flex-1 min-h-[48px] rounded-xl bg-emerald-800 hover:bg-emerald-900 dark:bg-emerald-700 dark:hover:bg-emerald-800 text-white font-bold text-sm flex items-center justify-center gap-1.5"
                    >
                      <Check className="w-4 h-4 stroke-[3px]" />
                      <span>{t('auth.verifyOtp')}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {/* Multi-Branch Store Context Switcher */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
          <Building2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          <h2 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
            {t('settings.sectionStore')}
          </h2>
        </div>

        <div className="space-y-2">
          {stores.map((s) => {
            const isSelected = s.id === currentStore.id;
            return (
              <div
                key={s.id}
                onClick={() => {
                  triggerHaptic(20);
                  switchStore(s.id);
                }}
                className={`min-h-[50px] p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between ${
                  isSelected
                    ? 'border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/40 shadow-xs'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {s.name}
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-300">
                      {s.branch_code}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{s.branch_name}</div>
                  <div className="text-[10px] text-slate-400">{s.address}</div>
                </div>

                <div
                  className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                    isSelected
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {isSelected && <Check className="w-3.5 h-3.5 stroke-[3px]" />}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Edit Active Store Profile */}
      <form
        onSubmit={handleSaveStoreProfile}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3"
      >
        <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
          <Store className="w-4 h-4 text-amber-500" />
          <h2 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
            {t('settings.saveStoreProfile')}
          </h2>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
              {t('settings.storeName')}
            </label>
            <input
              type="text"
              value={editStoreName}
              onChange={(e) => setEditStoreName(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-white outline-none focus:border-emerald-700 dark:focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
              {t('settings.branchName')}
            </label>
            <input
              type="text"
              value={editBranchName}
              onChange={(e) => setEditBranchName(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-white outline-none focus:border-emerald-700 dark:focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
              {t('settings.address')}
            </label>
            <input
              type="text"
              value={editAddress}
              onChange={(e) => setEditAddress(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-white outline-none focus:border-emerald-700 dark:focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
              {t('settings.upiId')}
            </label>
            <input
              type="text"
              value={editUpi}
              onChange={(e) => setEditUpi(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-white outline-none focus:border-emerald-700 dark:focus:border-emerald-500"
            />
          </div>
        </div>

        <button
          type="submit"
          className="w-full min-h-[48px] rounded-xl bg-emerald-800 hover:bg-emerald-900 dark:bg-emerald-700 dark:hover:bg-emerald-800 text-white font-bold text-sm flex items-center justify-center gap-1.5 active:scale-95 transition-all"
        >
          {profileSaved ? (
            <>
              <Check className="w-4 h-4 stroke-[3px]" />
              <span>{t('settings.profileSaved')}</span>
            </>
          ) : (
            <span>{t('settings.saveStoreProfile')}</span>
          )}
        </button>
      </form>
    </div>
  );
}
