'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  X,
  User as UserIcon,
  Store as StoreIcon,
  Sliders,
  Database,
  Info,
  Cloud,
  AlertTriangle,
  Check,
  Languages,
  Bell,
  FileText,
  ExternalLink,
  Palette,
  Users,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage, LanguageCode } from '@/context/LanguageContext';
import { isSupabaseConfigured } from '@/lib/supabase';
import { mutationQueue, SyncStatus } from '@/lib/mutation-queue';
import { requestNotificationPermission, isNativePlatform } from '@/lib/capacitor-bridge';
import { useToast } from '@/context/ToastContext';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { StorageService } from '@/lib/storage';
import { isNotificationEnabled, setNotificationEnabled } from '@/lib/notification-preferences';
import { ThemeSelector } from '@/components/settings/ThemeSelector';

export default function SettingsPage() {
  const { language, setLanguage, t } = useLanguage();
  const { user, currentStore } = useAuth();
  const router = useRouter();
  const toast = useToast();

  // === State declarations from requirements ===
  const [expiryEnabled, setExpiryEnabled] = useState(() =>
    isNotificationEnabled('expiry')
  );
  const [lowStockEnabled, setLowStockEnabled] = useState(() =>
    isNotificationEnabled('lowStock')
  );
  const [showResetModal, setShowResetModal] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const pendingDelete = useRef<{ name: string } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() =>
    mutationQueue.getStatus()
  );

  useEffect(() => {
    const unsub = mutationQueue.onStatusChange((status) => {
      setSyncStatus(status);
    });
    return () => unsub();
  }, []);

  const handleLanguageChange = (next: LanguageCode) => {
    if (next === language) return;
    setLanguage(next);
    toast.success({ messageKey: 'messages.languageChanged' });
  };

  const handleNotificationToggle = async (kind: 'expiry' | 'lowStock') => {
    try {
      if (isNativePlatform()) {
        await requestNotificationPermission();
      }
      if (kind === 'expiry') {
        const nextVal = !expiryEnabled;
        setNotificationEnabled('expiry', nextVal);
        setExpiryEnabled(nextVal);
        toast.success({
          messageKey: nextVal
            ? 'messages.notificationOn'
            : 'messages.notificationOff',
        });
      } else {
        const nextVal = !lowStockEnabled;
        setNotificationEnabled('lowStock', nextVal);
        setLowStockEnabled(nextVal);
        toast.success({
          messageKey: nextVal
            ? 'messages.notificationOn'
            : 'messages.notificationOff',
        });
      }
    } catch (error) {
      console.error('Failed to update notification preference:', error);
      toast.error({ messageKey: 'messages.genericError' });
    }
  };

  const handleSyncNow = async () => {
    try {
      await mutationQueue.processQueue();
      toast.info({ messageKey: 'settings.syncNow' });
    } catch (error) {
      console.error('Manual sync failed:', error);
      toast.error({ messageKey: 'messages.genericError' });
    }
  };

  const handleResetDemoData = () => {
    setShowResetModal(true);
  };

  const handleConfirmReset = async () => {
    setLoading(true);
    try {
      StorageService.resetToDefault();
      toast.success({
        titleKey: 'messages.resetSuccess',
        messageKey: 'settings.resetDemoSuccess',
      });
      setShowResetModal(false);
    } catch (error) {
      console.error('Failed to reset demo data:', error);
      toast.error({
        titleKey: 'messages.resetFailed',
        messageKey: 'messages.tryAgain',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleClearLocalData = async () => {
    // Clear local session data only - does not delete cloud data
    try {
      // Clear local storage keys
      localStorage.removeItem('smart_self_current_store_id');
      localStorage.removeItem('smart_self_stores');
      localStorage.removeItem('smart_self_items');
      localStorage.removeItem('smart_self_offline_queue');

      // Reset to demo data (local only)
      StorageService.resetToDefault();

      toast.success({
        titleKey: 'messages.localDataCleared',
        messageKey: 'settings.clearLocalDataDesc',
      });
      // Redirect to auth
      router.push('/auth');
    } catch (error) {
      console.error('Failed to clear local data:', error);
      toast.error({
        titleKey: 'messages.clearFailed',
        messageKey: 'messages.tryAgain',
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete.current) return;
    setIsDeleting(true);
    try {
      // Note: Actual cloud deletion would require service-role auth.
      // This preserves the existing navigation to the deletion portal.
      router.push('/account/delete');
      setShowDeleteConfirm(false);
      pendingDelete.current = null;
    } catch (error) {
      console.error('Failed to process deletion request:', error);
      toast.error({
        titleKey: 'messages.genericError',
        messageKey: 'messages.tryAgain',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleTerms = () => {
    setShowTermsModal(true);
  };

  return (
    <div className="bg-[#F8FAF9] dark:bg-slate-900 text-[#1E293B] dark:text-white">
      {/* Page Header */}
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 px-4 py-3.5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 sm:px-6 lg:hidden">
        <div className="mx-auto flex max-w-7xl items-center gap-3">
          <span className="text-sm font-semibold text-[#1E293B] dark:text-white">
            {t('settings.title')}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-7xl p-4 sm:p-6">
        <form className="space-y-6" onSubmit={(e) => e.preventDefault()}>
          {/* ─── 1. Account Section ────────────────────────────────────────── */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <UserIcon className="w-4 h-4 text-blue-700 dark:text-blue-500" />
                <CardTitle>{t('settings.sectionAccount')}</CardTitle>
              </div>
              {user && (
                <Badge variant="ok" size="sm">
                  {user.role?.toUpperCase() || 'STAFF'}
                </Badge>
              )}
            </CardHeader>
            <CardContent>
              {user ? (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-xl bg-blue-800 text-white flex items-center justify-center text-base font-bold shrink-0">
                    {user.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {user.name}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 capitalize">
                        {user.auth_provider} auth
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                      {user.email || user.phone || 'No email attached'}
                    </div>
                    {user.phone && user.email && (
                      <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono mt-0.5">
                        Phone: {user.phone}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-4 text-center">
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {t('settings.notLoggedIn')}
                  </p>
                  <a
                    href="/auth"
                    className="mt-2 inline-block px-4 py-2 rounded-xl bg-blue-700 text-white font-bold text-xs hover:bg-blue-800"
                  >
                    {t('settings.goToLogin')}
                  </a>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ─── 2. Store Profile Section ────────────────────────────────────────── */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <StoreIcon className="w-4 h-4 text-blue-700 dark:text-blue-500" />
                <CardTitle>{t('settings.sectionStore')}</CardTitle>
              </div>
              {currentStore?.branch_code && (
                <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                  {currentStore.branch_code}
                </span>
              )}
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {t('settings.storeName')}
                  </div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white mt-0.5">
                    {currentStore?.name || 'Smart Self Store'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {t('settings.branchName')}
                  </div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white mt-0.5">
                    {currentStore?.branch_name || 'Main Counter'}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* ─── 3. Application Preferences Section ──────────────────────────────── */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-blue-700 dark:text-blue-500" />
                <CardTitle>{t('settings.sectionPreferences')}</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Theme Selector */}
              <div>
                <div className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5 mb-1.5">
                  <Palette className="w-3.5 h-3.5 text-blue-600" />
                  <span>{t('settings.theme')}</span>
                </div>
                <ThemeSelector />
              </div>

              {/* Language Selector */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5 mb-1.5">
                  <Languages className="w-3.5 h-3.5 text-blue-600" />
                  <span>{t('settings.language')}</span>
                </div>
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
                        onClick={() => handleLanguageChange(item.code)}
                        className={`min-h-[44px] p-2.5 rounded-xl text-left border-2 transition-all flex items-center justify-between ${
                          isSelected
                            ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-600 text-blue-900 dark:text-blue-200 ring-1 ring-blue-600'
                            : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                        }`}
                      >
                        <div>
                          <div className="text-xs font-black">{item.label}</div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">{item.sub}</div>
                        </div>
                        {isSelected && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Notification Preferences */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div>
                  <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                    <span className="flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-blue-600" />
                      <span>{t('settings.notifications')}</span>
                    </span>
                    <span className="text-blue-600 font-bold lowercase">
                      {t('messages.notificationOn')}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {t('settings.notificationsDesc')}
                  </p>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={expiryEnabled}
                    onClick={() => handleNotificationToggle('expiry')}
                    className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 w-full min-h-[48px] text-left"
                  >
                    <div className="flex items-center gap-3">
                      <span className="w-3 h-3 rounded-full bg-blue-500 dark:bg-blue-950 shrink-0" />
                      <div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          {t('settings.notifyExpiry')}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {t('settings.notifyExpiryDesc')}
                        </div>
                      </div>
                    </div>
                    <div
                      className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ml-3 ${
                        expiryEnabled ? 'bg-blue-700' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white transition-transform absolute top-0.5 ${
                          expiryEnabled ? 'left-[22px]' : 'left-0.5'
                        }`}
                      />
                    </div>
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={lowStockEnabled}
                    onClick={() => handleNotificationToggle('lowStock')}
                    className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 w-full min-h-[48px] text-left"
                  >
                    <div className="flex items-center gap-3">
                      <span className="w-3 h-3 rounded-full bg-amber-500 dark:bg-amber-950 shrink-0" />
                      <div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          {t('settings.notifyLowStock')}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {t('settings.notifyLowStockDesc')}
                        </div>
                      </div>
                    </div>
                    <div
                      className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ml-3 ${
                        lowStockEnabled ? 'bg-blue-700' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white transition-transform absolute top-0.5 ${
                          lowStockEnabled ? 'left-[22px]' : 'left-0.5'
                        }`}
                      />
                    </div>
                  </button>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* ─── 4. Data & Synchronization Section ────────────────────────── */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-blue-700 dark:text-blue-500" />
                <CardTitle>{t('settings.sectionData')}</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {/* Cloud Sync Status */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="flex items-center gap-2">
                  <Cloud className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    {isSupabaseConfigured
                      ? t('settings.cloudConnected')
                      : t('settings.cloudOffline')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {isSupabaseConfigured
                    ? t('settings.cloudModeDesc')
                    : t('settings.localModeDesc')}
                </p>
              </div>

              {/* Mutation Queue Status */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                  {t('settings.mutationQueue')}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <div>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-300">
                      {t('settings.pendingCount', { count: syncStatus.pendingCount })}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-300">
                      {t('settings.failedCount', { count: syncStatus.failedCount })}
                    </span>
                  </div>
                </div>
              </div>

              {/* Sync Controls */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={handleSyncNow}
                  className="w-full px-3 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white font-bold text-xs transition-colors"
                >
                  {t('settings.syncNow')}
                </button>
              </div>

              {/* Reset Demo Data */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      {t('settings.resetDemoData')}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t('settings.resetDemoConfirm')}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleResetDemoData}
                  className="mt-2 w-full px-3 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 font-bold text-xs transition-colors"
                >
                  {t('common.reset')}
                </button>
              </div>

              {/* Clear Local Data - Honest flow */}
              <div className="mt-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/60">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span className="text-sm font-bold text-amber-900 dark:text-amber-300">
                    {t('settings.clearLocalData')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-amber-800/80 dark:text-amber-300/80">
                  {t('settings.clearLocalDataDesc')}
                </p>
                <p className="mt-1 text-xs text-amber-800/80 dark:text-amber-300/80">
                  {t('settings.clearLocalDataWarning')}
                </p>
                <button
                  type="button"
                  onClick={handleClearLocalData}
                  className="mt-2 w-full px-4 py-2 rounded-xl bg-amber-600 text-xs font-bold text-white hover:bg-amber-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {t('common.clear')}
                </button>
              </div>

              {/* Account Deletion - Honest wording */}
              <div className="mt-4 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span className="text-sm font-bold text-slate-900 dark:text-white">
                    {t('settings.accountDeletionInfo')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {t('settings.accountDeletionPortal')}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    pendingDelete.current = { name: user?.name || 'Account' };
                    setShowDeleteConfirm(true);
                  }}
                  className="mt-2 w-full px-4 py-2 rounded-xl bg-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-300 active:scale-95"
                >
                  {t('common.delete')}
                </button>
              </div>
            </CardContent>
          </Card>

          {/* ─── 5. App Info & Support Section ────────────────────────────── */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-blue-700 dark:text-blue-500" />
                <CardTitle>{t('settings.sectionAppInfo')}</CardTitle>
              </div>
              <span className="text-xs font-mono text-slate-400">v1.1.0-prod</span>
            </CardHeader>
            <CardContent className="space-y-2">
              <button
                type="button"
                onClick={() => setShowPrivacyModal(true)}
                className="w-full flex items-center justify-between p-3 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 min-h-[44px]"
              >
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-slate-500" />
                  <span>{t('settings.privacyPolicy')}</span>
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
              </button>

              <button
                type="button"
                onClick={handleTerms}
                className="w-full flex items-center justify-between p-3 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 min-h-[44px]"
              >
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-slate-500" />
                  <span>{t('settings.termsOfService')}</span>
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
              </button>
            </CardContent>
          </Card>
        </form>

        {/* ─── Modals ─────────────────────────────────────────────────────── */}
        {/* Reset Demo Data Modal */}
        <Modal
          isOpen={showResetModal}
          onClose={() => setShowResetModal(false)}
          title={t('settings.resetDemoData')}
        >
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t('settings.resetDemoConfirm')}
          </p>
          <div className="flex items-center justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={() => setShowResetModal(false)}
              className="flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs font-bold text-slate-700 hover:bg-slate-200 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={handleConfirmReset}
              className="flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl bg-red-600 px-3 text-xs font-bold text-white hover:bg-red-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={loading}
            >
              {t('common.reset')}
            </button>
          </div>
        </Modal>

        {/* Privacy Policy Modal */}
        <Modal
          isOpen={showPrivacyModal}
          onClose={() => setShowPrivacyModal(false)}
          title={t('settings.privacyTitle')}
        >
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t('settings.privacyBody1')}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">
            {t('settings.privacyBody2')}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">
            {t('settings.privacyBody3')}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">
            {t('settings.privacyBody4')}
          </p>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => setShowPrivacyModal(false)}
              className="flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs font-bold text-slate-700 hover:bg-slate-200 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              {t('common.cancel')}
            </button>
            <a
              href="/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-blue-500 px-3 text-xs font-bold text-blue-600 hover:text-blue-500 dark:border-blue-400 dark:hover:text-blue-400"
            >
              {t('settings.privacyFullLink')}
            </a>
          </div>
        </Modal>

        {/* Terms Modal */}
        <Modal
          isOpen={showTermsModal}
          onClose={() => setShowTermsModal(false)}
          title={t('settings.termsTitle')}
        >
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t('settings.termsBody1')}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">
            {t('settings.termsBody2')}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">
            {t('settings.termsBody3')}
          </p>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => setShowTermsModal(false)}
              className="flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs font-bold text-slate-700 hover:bg-slate-200 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              {t('common.cancel')}
            </button>
          </div>
        </Modal>

        {/* Confirm Dialog for Delete - standalone outside the overlay */}
        <ConfirmDialog
          isOpen={showDeleteConfirm}
          onClose={() => setShowDeleteConfirm(false)}
          title={t('settings.accountDeletionInfo')}
          message={
            <>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {t('settings.confirmDelete', { name: pendingDelete.current?.name || 'Account' })}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">
                {t('settings.confirmDeleteBody')}
              </p>
            </>
          }
          confirmLabel={t('common.delete')}
          onConfirm={handleConfirmDelete}
          tone="danger"
          loading={isDeleting}
        />
      </main>
    </div>
  );
}