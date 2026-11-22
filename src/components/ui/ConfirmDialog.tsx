'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';
import { Button } from './Button';
import { useLanguage } from '@/context/LanguageContext';

export interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: React.ReactNode;
  message: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  loading?: boolean;
}

/**
 * Bilingual confirmation dialog used for destructive actions. Replaces
 * browser `confirm()` so the prompt follows the selected app language and
 * stays consistent on mobile and desktop.
 */
export function ConfirmDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel,
  cancelLabel,
  tone = 'danger',
  loading = false,
}: ConfirmDialogProps) {
  const { t } = useLanguage();

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} maxWidth="sm">
      <div className="flex items-start gap-3">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
            tone === 'danger'
              ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
              : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
          }`}
          aria-hidden="true"
        >
          <AlertTriangle className="h-5 w-5 stroke-[2.2px]" />
        </span>
        <div className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {message}
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
        <Button variant="ghost" onClick={onClose} disabled={loading}>
          {cancelLabel || t('common.cancel')}
        </Button>
        <Button
          variant={tone === 'danger' ? 'danger' : 'primary'}
          onClick={onConfirm}
          loading={loading}
        >
          {confirmLabel || t('common.confirm')}
        </Button>
      </div>
    </Modal>
  );
}
