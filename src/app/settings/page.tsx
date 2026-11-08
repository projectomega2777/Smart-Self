'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Settings as SettingsIcon,
  User as UserIcon,
  Store as StoreIcon,
  Sliders,
  Database,
  Info,
  LogOut,
  Check,
  Moon,
  Sun,
  Laptop,
  Languages,
  Bell,
  RefreshCw,
  Cloud,
  Smartphone,
  ShieldCheck,
  RotateCcw,
  ExternalLink,
  ChevronRight,
  FileText,
  LifeBuoy,
  Zap,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useInventory } from '@/context/InventoryContext';
import { useTheme, ThemeMode } from '@/context/ThemeContext';
import { useLanguage, LanguageCode } from '@/context/LanguageContext';
import { isSupabaseConfigured } from '@/lib/supabase';
import { mutationQueue, SyncStatus } from '@/lib/mutation-queue';
import { requestNotificationPermission, isNativePlatform } from '@/lib/capacitor-bridge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { triggerHaptic } from '@/lib/utils';

export default function SettingsPage() {
  const { user, currentStore, stores, switchStore, updateStoreProfile, logout } = useAuth();
  const { items, allItems, resetToDefault, refreshItems, lastSyncTime, syncPulse } = useInventory();
  const { theme, setTheme } = useTheme();
  const { language, setLanguage, t, formatDate } = useLanguage();

  // Store profile editable state
  const [storeName, setStoreName] = useState(currentStore.name);
  const [branchName, setBranchName] = useState(currentStore.branch_name || '');
  const [phone, setPhone] = useState(currentStore.phone || '');
  const [address, setAddress] = useState(currentStore.address || '');
  const [upiId, setUpiId] = useState(currentStore.upi_id || '');
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Notifications preference
  const [notifyExpiry, setNotifyExpiry] = useState(true);
  const [notifyLowStock, setNotifyLowStock] = useState(true);

  // Offline sync queue state
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(mutationQueue.getStatus());
  const [isSyncing, setIsSyncing] = useState(false);

  // Modals
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);

  useEffect(() => {
    setStoreName(currentStore.name);
    setBranchName(currentStore.branch_name || '');
    setPhone(currentStore.phone || '');
    setAddress(currentStore.address || '');
    setUpiId(currentStore.upi_id || '');
  }, [currentStore]);

  useEffect(() => {
    const unsub = mutationQueue.onStatusChange((status) => {
      setSyncStatus(status);
    });
    return () => unsub();
  }, []);

  const handleSaveStore = (e: React.FormEvent) => {
    e.preventDefault();
    triggerHaptic(30);
    updateStoreProfile({
      ...currentStore,
      name: storeName.trim() || 'Kirana Store',
      branch_name: branchName.trim() || 'Main Branch',
      phone: phone.trim(),
      address: address.trim(),
      upi_id: upiId.trim(),
    });
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  const handleManualSync = async () => {
    setIsSyncing(true);
    triggerHaptic(25);
    try {
      await mutationQueue.processQueue();
      await refreshItems();
    } finally {
      setIsSyncing(false);
    }
  };

  const handleConfirmReset = () => {
    triggerHaptic(40);
    resetToDefault();
    setShowResetModal(false);
  };

  const handleNotificationToggle = async (type: 'expiry' | 'stock') => {
    triggerHaptic(20);
    if (isNativePlatform()) {
      await requestNotificationPermission();
    }
    if (type === 'expiry') setNotifyExpiry(!notifyExpiry);
    if (type === 'stock') setNotifyLowStock(!notifyLowStock);
  };

  return (
    <div className="space-y-4 pb-20">
      {/* Top Application Bar */}
      <div className="sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b-2 border-slate-200 dark:border-slate-800 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            onClick={() => triggerHaptic(15)}
            className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300 active:scale-95 transition-transform"
            aria-label="Back to Inventory"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-1.5">
              <SettingsIcon className="w-4 h-4 text-emerald-700 dark:text-emerald-500 inline" />{' '}
              {t('settings.title')}
            </h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('settings.subtitle')}
            </p>
          </div>
        </div>

        {/* Live sync pulse badge */}
        <Badge variant={syncPulse ? 'ok' : 'neutral'} size="sm">
          <Zap className={`w-3 h-3 ${syncPulse ? 'animate-spin text-emerald-600' : ''}`} />
          <span>{syncPulse ? t('nav.syncedJustNow') : t('nav.liveSync')}</span>
        </Badge>
      </div>

      <div className="px-3.5 space-y-4 max-w-2xl mx-auto">
        {/* ─── 1. Account Section ────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <UserIcon className="w-4 h-4 text-emerald-700 dark:text-emerald-500" />
              <CardTitle>{t('settings.sectionAccount')}</CardTitle>
            </div>
            {user && (
              <Badge variant="ok" size="sm">
                {user.role.toUpperCase()}
              </Badge>
            )}
          </CardHeader>
          <CardContent>
            {user ? (
              <div className="space-y-3">
                <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="w-12 h-12 rounded-xl bg-emerald-700 text-white flex items-center justify-center text-lg font-black shrink-0">
                    {user.name.charAt(0)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-black text-slate-900 dark:text-white truncate">
                      {user.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {user.email || user.phone}
                    </div>
                    <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-bold mt-0.5">
                      Auth Provider: {user.auth_provider === 'google' ? 'Google OAuth' : 'Phone OTP'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <Link
                    href="/auth"
                    className="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1"
                  >
                    <span>{t('auth.switchBranch')}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Link>

                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => setShowLogoutModal(true)}
                  >
                    <LogOut className="w-4 h-4" />
                    <span>{t('settings.logout')}</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="text-center py-4 space-y-3">
                <p className="text-xs text-slate-500">Not currently logged in.</p>
                <Link href="/auth">
                  <Button variant="primary" size="md">
                    Go to Login
                  </Button>
                </Link>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ─── 2. Store & Branch Configuration ──────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <StoreIcon className="w-4 h-4 text-emerald-700 dark:text-emerald-500" />
              <CardTitle>{t('settings.sectionStore')}</CardTitle>
            </div>
            <span className="text-xs text-slate-500 font-semibold">
              ID: {currentStore.id}
            </span>
          </CardHeader>
          <CardContent>
            {/* Interactive Branch Switcher Tabs */}
            <div className="space-y-1.5 pb-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider block">
                {t('settings.switchBranch')}
              </label>
              <div className="grid grid-cols-2 gap-2">
                {stores.map((s) => {
                  const isActive = s.id === currentStore.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        triggerHaptic(20);
                        switchStore(s.id);
                      }}
                      className={`min-h-[48px] p-2.5 rounded-xl text-left border-2 transition-all flex items-center justify-between ${
                        isActive
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-600 text-emerald-900 dark:text-emerald-200 ring-1 ring-emerald-600'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      <div className="min-w-0 pr-1">
                        <div className="text-xs font-black truncate">{s.name}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {s.branch_name || 'Branch'}
                        </div>
                      </div>
                      {isActive && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <form onSubmit={handleSaveStore} className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <Input
                label={t('settings.storeName')}
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                required
              />

              <div className="grid grid-cols-2 gap-2">
                <Input
                  label={t('settings.branchName')}
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  placeholder="e.g. Branch #1"
                />
                <Input
                  label="Phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  type="tel"
                />
              </div>

              <Input
                label={t('settings.address')}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Shop address for invoice / receipt headers"
              />

              <Input
                label={t('settings.upiId')}
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                placeholder="e.g. storename@okicici"
                helperText="Used when generating 1-tap WhatsApp payment links for customers"
              />

              <Button
                type="submit"
                variant="primary"
                size="md"
                className="w-full"
              >
                {saveSuccess ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>{t('settings.profileSaved')}</span>
                  </>
                ) : (
                  <span>{t('settings.saveStoreProfile')}</span>
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* ─── 3. Application Preferences ───────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-emerald-700 dark:text-emerald-500" />
              <CardTitle>{t('settings.sectionPreferences')}</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Theme Selector */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider block">
                {t('settings.theme')}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { mode: 'system' as ThemeMode, label: t('settings.themeSystem'), icon: Laptop },
                  { mode: 'light' as ThemeMode, label: t('settings.themeLight'), icon: Sun },
                  { mode: 'dark' as ThemeMode, label: t('settings.themeDark'), icon: Moon },
                ].map((item) => {
                  const isSelected = theme === item.mode;
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.mode}
                      type="button"
                      onClick={() => {
                        triggerHaptic(20);
                        setTheme(item.mode);
                      }}
                      className={`min-h-[48px] p-2 rounded-xl text-center border-2 transition-all flex flex-col items-center justify-center gap-1 ${
                        isSelected
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-600 text-emerald-900 dark:text-emerald-200 ring-1 ring-emerald-600 font-black'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300 font-semibold'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span className="text-[11px] leading-tight">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Language Selector */}
            <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Languages className="w-3.5 h-3.5 text-emerald-600" />
                <span>{t('settings.language')}</span>
              </label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { code: 'en' as LanguageCode, label: t('settings.langEnglish'), sub: 'English' },
                  { code: 'hi' as LanguageCode, label: t('settings.langHindi'), sub: 'हिन्दी' },
                ].map((item) => {
                  const isSelected = language === item.code;
                  return (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => {
                        triggerHaptic(20);
                        setLanguage(item.code);
                      }}
                      className={`min-h-[48px] p-2.5 rounded-xl text-left border-2 transition-all flex items-center justify-between ${
                        isSelected
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-600 text-emerald-900 dark:text-emerald-200 ring-1 ring-emerald-600'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-black">{item.label}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">{item.sub}</div>
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Notification Toggles */}
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-emerald-600" />
                <span>{t('settings.notifications')}</span>
              </label>

              <div className="space-y-2">
                <div
                  onClick={() => handleNotificationToggle('expiry')}
                  className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 cursor-pointer min-h-[48px]"
                >
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    {t('settings.notifyExpiry')}
                  </span>
                  <div
                    className={`w-11 h-6 rounded-full transition-colors relative ${
                      notifyExpiry ? 'bg-emerald-700' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white transition-transform absolute top-0.5 ${
                        notifyExpiry ? 'left-[22px]' : 'left-0.5'
                      }`}
                    />
                  </div>
                </div>

                <div
                  onClick={() => handleNotificationToggle('stock')}
                  className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 cursor-pointer min-h-[48px]"
                >
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    {t('settings.notifyLowStock')}
                  </span>
                  <div
                    className={`w-11 h-6 rounded-full transition-colors relative ${
                      notifyLowStock ? 'bg-emerald-700' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white transition-transform absolute top-0.5 ${
                        notifyLowStock ? 'left-[22px]' : 'left-0.5'
                      }`}
                    />
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ─── 4. Data & Synchronization ────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-700 dark:text-emerald-500" />
              <CardTitle>{t('settings.sectionData')}</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* Supabase status */}
            <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <div className="flex items-center gap-2.5">
                <Cloud className="w-5 h-5 text-emerald-600" />
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    {t('settings.cloudSyncStatus')}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isSupabaseConfigured
                      ? t('settings.cloudConnected')
                      : t('settings.cloudOffline')}
                  </div>
                </div>
              </div>
              <Badge variant={isSupabaseConfigured ? 'ok' : 'warning'} size="sm">
                {isSupabaseConfigured ? 'Cloud Live' : 'Offline Mode'}
              </Badge>
            </div>

            {/* Offline cache & mutation queue count */}
            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="flex items-center gap-1.5 text-slate-500 text-[11px] font-semibold mb-1">
                  <Smartphone className="w-3.5 h-3.5 text-blue-600" />
                  <span>Local Storage</span>
                </div>
                <div className="text-base font-black text-slate-900 dark:text-white">
                  {items.length} SKUs
                </div>
                <div className="text-[10px] text-slate-500">
                  {allItems.length} total across branches
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="flex items-center gap-1.5 text-slate-500 text-[11px] font-semibold mb-1">
                  <RefreshCw className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Mutation Queue</span>
                </div>
                <div className="text-base font-black text-slate-900 dark:text-white">
                  {syncStatus.pendingCount} Pending
                </div>
                <div className="text-[10px] text-slate-500">
                  {syncStatus.failedCount > 0 ? `${syncStatus.failedCount} Failed` : '0 Errors'}
                </div>
              </div>
            </div>

            {/* Sync actions */}
            <div className="flex items-center gap-2 pt-1">
              <Button
                variant="primary"
                size="md"
                onClick={handleManualSync}
                loading={isSyncing}
                className="flex-1"
              >
                <RefreshCw className="w-4 h-4" />
                <span>{t('settings.syncNow')}</span>
              </Button>

              <Button
                variant="secondary"
                size="md"
                onClick={() => setShowResetModal(true)}
              >
                <RotateCcw className="w-4 h-4" />
                <span>{t('common.reset')}</span>
              </Button>
            </div>

            <div className="text-[10px] text-slate-400 dark:text-slate-500 text-center">
              Last sync attempt: {formatDate(new Date(lastSyncTime).toISOString().slice(0, 10))}
            </div>
          </CardContent>
        </Card>

        {/* ─── 5. App Information & Support ─────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Info className="w-4 h-4 text-emerald-700 dark:text-emerald-500" />
              <CardTitle>{t('settings.sectionAppInfo')}</CardTitle>
            </div>
            <span className="text-xs font-mono text-slate-400">v1.1.0-prod</span>
          </CardHeader>
          <CardContent className="space-y-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                setShowAboutModal(true);
              }}
              className="w-full flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 min-h-[48px]"
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>{t('settings.aboutApp')}</span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                setShowPrivacyModal(true);
              }}
              className="w-full flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 min-h-[48px]"
            >
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600" />
                <span>{t('settings.privacyPolicy')}</span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                setShowTermsModal(true);
              }}
              className="w-full flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 min-h-[48px]"
            >
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-purple-600" />
                <span>{t('settings.termsOfService')}</span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400" />
            </button>

            <a
              href="https://wa.me/919876543210?text=Hello%20KiranaAssist%20Support%2C%20I%20need%20assistance%20with%20my%20store%20setup."
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => triggerHaptic(20)}
              className="w-full flex items-center justify-between p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border border-emerald-400 dark:border-emerald-700 text-xs font-bold min-h-[48px]"
            >
              <div className="flex items-center gap-2">
                <LifeBuoy className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>{t('settings.helpSupport')}</span>
              </div>
              <ExternalLink className="w-4 h-4" />
            </a>
          </CardContent>
        </Card>
      </div>

      {/* ─── MODALS ────────────────────────────────────────────────────── */}
      {/* Logout Modal */}
      <Modal
        isOpen={showLogoutModal}
        onClose={() => setShowLogoutModal(false)}
        title={t('settings.logout')}
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {t('settings.logoutConfirm')}
        </p>
        <div className="flex items-center justify-end gap-2 pt-3">
          <Button variant="ghost" onClick={() => setShowLogoutModal(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              logout();
              setShowLogoutModal(false);
            }}
          >
            {t('settings.logout')}
          </Button>
        </div>
      </Modal>

      {/* Reset Data Modal */}
      <Modal
        isOpen={showResetModal}
        onClose={() => setShowResetModal(false)}
        title={t('settings.resetDemoData')}
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {t('settings.resetDemoConfirm')}
        </p>
        <div className="flex items-center justify-end gap-2 pt-3">
          <Button variant="ghost" onClick={() => setShowResetModal(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" onClick={handleConfirmReset}>
            {t('common.reset')}
          </Button>
        </div>
      </Modal>

      {/* Privacy Policy Modal */}
      <Modal
        isOpen={showPrivacyModal}
        onClose={() => setShowPrivacyModal(false)}
        title={t('settings.privacyPolicy')}
      >
        <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
          <p>
            <strong>KiranaAssist Privacy Commitment:</strong> Your grocery store data (items, costs, selling prices, supplier purchase orders) belongs strictly to your business.
          </p>
          <p>
            <strong>Local-First Storage:</strong> Inventory data is preserved in your device’s local encrypted storage and synchronized only with your private PostgreSQL database instance when online.
          </p>
          <p>
            <strong>Camera & OCR:</strong> Scanned package and invoice photos are processed solely for extracting text, expiry dates, and MRP values. Images are never sold or shared with third-party advertisers.
          </p>
          <p>
            <strong>Customer Contacts:</strong> Customer phone numbers entered during WhatsApp deal generation are never uploaded to any centralized cloud servers.
          </p>
        </div>
      </Modal>

      {/* Terms of Service Modal */}
      <Modal
        isOpen={showTermsModal}
        onClose={() => setShowTermsModal(false)}
        title={t('settings.termsOfService')}
      >
        <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
          <p>
            <strong>KiranaAssist Commercial Terms:</strong> KiranaAssist is provided for retail management, expiry loss prevention, and supplier order management.
          </p>
          <p>
            <strong>Stock Accuracy:</strong> While automated OCR heuristics assist in extracting dates and prices, the store operator holds ultimate responsibility for verifying physical package conditions and customer billings.
          </p>
        </div>
      </Modal>

      {/* About Modal */}
      <Modal
        isOpen={showAboutModal}
        onClose={() => setShowAboutModal(false)}
        title={t('settings.aboutApp')}
      >
        <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2.5 leading-relaxed">
          <p>
            <strong>KiranaAssist</strong> is an enterprise-grade dual-interface retail ecosystem engineered specifically for Indian grocery (Kirana) store owners and multi-branch managers.
          </p>
          <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-[11px] font-mono space-y-1">
            <div>Framework: Next.js 14 App Router + Capacitor 8</div>
            <div>Sync: Supabase PostgreSQL + Local Offline Queue</div>
            <div>Package ID: com.kiranaassist.app</div>
            <div>Version: 1.1.0-prod</div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
