'use client';

import React, { useEffect, useState } from 'react';
import { Download, Megaphone, RefreshCw, Wrench, X } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { DesktopUpdateStatus, getDesktopBridge } from '@/lib/desktop-bridge';
import {
  DEFAULT_REMOTE_CONFIG,
  fetchRemoteConfig,
  getCachedRemoteConfig,
  RemoteAppConfig,
} from '@/lib/remote-config-service';

export function RemoteStatusBanner() {
  const { language, t } = useLanguage();
  const [config, setConfig] = useState<RemoteAppConfig>(DEFAULT_REMOTE_CONFIG);
  const [dismissedAnnouncement, setDismissedAnnouncement] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<DesktopUpdateStatus>({ state: 'idle' });

  useEffect(() => {
    setConfig(getCachedRemoteConfig());
    let active = true;
    fetchRemoteConfig().then((next) => {
      if (active) setConfig(next);
    });

    const bridge = getDesktopBridge();
    let unsubscribe: (() => void) | undefined;
    if (bridge?.getUpdateStatus) {
      bridge.getUpdateStatus().then((status) => {
        if (active && status) setUpdateStatus(status);
      });
    }
    if (bridge?.onUpdateStatus) {
      unsubscribe = bridge.onUpdateStatus((status) => {
        if (active) setUpdateStatus(status);
      });
    }

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  const maint = config.maintenance_mode;
  const ann = config.announcement;
  const maintMessage = language === 'hi' ? maint.message_hi || maint.message_en : maint.message_en || maint.message_hi;
  const annTitle = language === 'hi' ? ann.title_hi || ann.title_en : ann.title_en || ann.title_hi;
  const annMessage = language === 'hi' ? ann.message_hi || ann.message_en : ann.message_en || ann.message_hi;

  const showDesktopUpdate =
    updateStatus.state === 'downloading' || updateStatus.state === 'downloaded';

  if (!maint.enabled && (!ann.enabled || dismissedAnnouncement || (!annTitle && !annMessage)) && !showDesktopUpdate) {
    return null;
  }

  return (
    <div className="space-y-2 px-4 pt-2 max-w-7xl mx-auto w-full">
      {showDesktopUpdate && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-700/30 bg-blue-50 dark:bg-blue-950/60 px-4 py-2.5 text-sm text-blue-900 dark:text-blue-100">
          <div className="flex items-center gap-2.5 min-w-0">
            {updateStatus.state === 'downloaded' ? (
              <Download className="w-4 h-4 shrink-0 text-blue-700 dark:text-blue-400" />
            ) : (
              <RefreshCw className="w-4 h-4 shrink-0 animate-spin text-blue-700 dark:text-blue-400" />
            )}
            <span className="truncate font-medium">
              {updateStatus.state === 'downloaded'
                ? t('remoteConfig.updateReady', { version: updateStatus.version || '' })
                : t('remoteConfig.updateDownloading', { percent: updateStatus.percent ?? 0 })}
            </span>
          </div>
          {updateStatus.state === 'downloaded' && (
            <button
              type="button"
              onClick={() => getDesktopBridge()?.installUpdate?.()}
              className="shrink-0 rounded-lg bg-[#1E3A8A] hover:bg-blue-800 px-3 py-1.5 text-xs font-semibold text-white transition-colors"
            >
              {t('remoteConfig.restartNow')}
            </button>
          )}
        </div>
      )}

      {maint.enabled && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/50 px-4 py-2.5 text-sm text-amber-950 dark:text-amber-100">
          <Wrench className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0">
            <span className="font-semibold mr-1.5">{t('remoteConfig.maintenanceTitle')}:</span>
            <span>{maintMessage}</span>
          </div>
        </div>
      )}

      {ann.enabled && !dismissedAnnouncement && (annTitle || annMessage) && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-sm text-slate-800 dark:text-slate-100 shadow-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <Megaphone className="w-4 h-4 shrink-0 text-blue-700 dark:text-blue-400" />
            <div className="min-w-0">
              {annTitle && <span className="font-semibold mr-1.5">{annTitle}</span>}
              {annMessage && <span className="text-slate-600 dark:text-slate-300">{annMessage}</span>}
            </div>
          </div>
          <button
            type="button"
            aria-label={t('remoteConfig.dismiss')}
            onClick={() => setDismissedAnnouncement(true)}
            className="shrink-0 rounded-md p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
