'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Loader2, Mic, RotateCcw, X, AlertTriangle } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { createDesktopSpeechRecognition, isDesktopApp } from '@/lib/desktop-bridge';
import {
  createAndroidSpeechRecognition,
  getPlatform,
  isNativePlatform,
} from '@/lib/capacitor-bridge';

/**
 * VoiceMicButton — an optional, self-contained speech-to-text action that can
 * sit beside any inventory input.
 *
 * Safety properties:
 *  - It never mutates inventory data. It only hands a transcript back to the
 *    calling form after the shopkeeper explicitly taps "Use this".
 *  - The transcript lands in normal, editable form fields. Existing form
 *    validation and the existing submit/mutation path remain the only way a
 *    change reaches the database.
 *  - No raw audio is recorded, stored, uploaded, or persisted. Only the
 *    recognizer's in-memory transcript exists, and it is discarded on cancel
 *    or unmount.
 *  - Unsupported browsers, denied microphones, network failures and
 *    recognition errors all degrade to manual typing with a clear message.
 */

type VoiceStatus =
  | 'idle'
  | 'starting'
  | 'listening'
  | 'processing'
  | 'review'
  | 'error'
  | 'unsupported';

interface VoiceMicButtonProps {
  /** BCP-47 tag from the app language registry (e.g. 'en-IN', 'hi-IN'). */
  lang: string;
  /**
   * Called only after the shopkeeper reviews the transcript and taps
   * "Use this". The parent should write the text into an editable field.
   */
  onApply: (
    text: string,
    meta: { confidence?: number; transcript: string }
  ) => void;
  /** Tiny label used by screen readers, e.g. "Voice input for product name". */
  label: string;
  /**
   * 'text' keeps the transcript as-is; 'quantity' asks the parent to parse a
   * spoken number. The button itself stays format-agnostic.
   */
  mode?: 'text' | 'quantity';
  /** Optional class for the trigger button. */
  className?: string;
  disabled?: boolean;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string; message?: string }) => void) | null;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<
          ArrayLike<{ transcript: string; confidence: number }> & {
            isFinal: boolean;
          }
        >;
      }) => void)
    | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  if (isNativePlatform() && getPlatform() === 'android') {
    return function AndroidSpeechAdapter() {
      return createAndroidSpeechRecognition();
    } as unknown as SpeechRecognitionCtor;
  }
  if (isDesktopApp()) {
    return function DesktopSpeechAdapter() {
      return createDesktopSpeechRecognition();
    } as unknown as SpeechRecognitionCtor;
  }
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function VoiceMicButton({
  lang,
  onApply,
  label,
  mode = 'text',
  className,
  disabled = false,
}: VoiceMicButtonProps) {
  const { t } = useLanguage();
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [transcript, setTranscript] = useState('');
  const [confidence, setConfidence] = useState<number | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const transcriptRef = useRef('');

  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  const reset = useCallback(() => {
    setTranscript('');
    setConfidence(undefined);
    setErrorMessage('');
    setStatus('idle');
  }, []);

  const stopRecognition = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) return;
    try {
      recognition.abort();
    } catch {
      // The recognizer may already be stopped; nothing to do.
    }
  }, []);

  // Create the recognizer once. Recreate only when language changes.
  const ensureRecognition = useCallback((): SpeechRecognitionLike | null => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) return null;

    if (recognitionRef.current) {
      recognitionRef.current.lang = lang;
      return recognitionRef.current;
    }

    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      // Functional update avoids a stale status window between click and
      // the engine's asynchronous start event.
      setStatus((current) =>
        current === 'starting' || current === 'listening' ? 'listening' : current
      );
    };

    recognition.onresult = (event) => {
      // Read the last result; interim results update the transcript live.
      let text = '';
      let score: number | undefined;
      let isFinal = false;

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const alternative = result[0];
        if (alternative?.transcript) {
          text += alternative.transcript;
          if (typeof alternative.confidence === 'number') {
            score = alternative.confidence;
          }
        }
        if (result.isFinal) isFinal = true;
      }

      const trimmed = text.trim();
      if (!trimmed) return;

      // Write the ref synchronously so onend can see it regardless of
      // React's render/effect timing.
      transcriptRef.current = trimmed;
      setTranscript(trimmed);
      setConfidence(score);

      if (isFinal) {
        setStatus('review');
        setErrorMessage('');
      } else {
        setStatus((current) =>
          current === 'listening' || current === 'starting'
            ? 'processing'
            : current
        );
      }
    };

    recognition.onerror = (event) => {
      const error = event.error;
      if (error === 'aborted') {
        // Cancel/cleanup, not a user-facing failure.
        return;
      }

      let message = t('voice.genericError');
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        message = t('voice.micDenied');
      } else if (error === 'no-speech') {
        message = t('voice.noSpeech');
      } else if (error === 'network') {
        message = t('voice.networkError');
      } else if (error === 'audio-capture') {
        message = t('voice.audioCaptureError');
      }

      setErrorMessage(message);
      setStatus('error');
    };

    recognition.onend = () => {
      // If the engine ended without producing a final result, return to idle
      // instead of leaving the button stuck in a listening state. Functional
      // update keeps this race-safe when error/result handlers fired first.
      setStatus((current) => {
        if (
          current === 'listening' ||
          current === 'starting' ||
          current === 'processing'
        ) {
          return transcriptRef.current.trim() ? 'review' : 'idle';
        }
        return current;
      });
    };

    recognitionRef.current = recognition;
    return recognition;
  }, [lang, t]);

  // Abort any in-flight recognition on unmount and when the language changes.
  useEffect(() => {
    return () => {
      stopRecognition();
      recognitionRef.current = null;
    };
  }, [stopRecognition]);

  useEffect(() => {
    if (recognitionRef.current) {
      recognitionRef.current.lang = lang;
    }
  }, [lang]);

  const startListening = useCallback(() => {
    if (disabled) return;

    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setStatus('unsupported');
      setErrorMessage(t('voice.unsupported'));
      return;
    }

    const recognition = ensureRecognition();
    if (!recognition) {
      setStatus('unsupported');
      setErrorMessage(t('voice.unsupported'));
      return;
    }

    recognition.lang = lang;
    // Clear any prior transcript; the recognizer is only started from the
    // trigger when it is not busy, so no running session is interrupted here.
    transcriptRef.current = '';
    reset();
    setStatus('starting');

    try {
      recognition.start();
    } catch {
      // start() throws if the engine still considers the previous session
      // active; abort once and retry.
      try {
        recognition.abort();
        recognition.start();
      } catch {
        setStatus('error');
        setErrorMessage(t('voice.genericError'));
      }
    }
  }, [disabled, ensureRecognition, lang, reset, t]);

  // Close the review popover with Escape.
  useEffect(() => {
    if (status !== 'review' && status !== 'error') return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') reset();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [reset, status]);

  const handleApply = useCallback(() => {
    const value = transcript.trim();
    if (!value) return;
    onApply(value, { confidence, transcript: value });
    reset();
  }, [confidence, onApply, reset, transcript]);

  const isBusy = status === 'starting' || status === 'listening' || status === 'processing';
  const lowConfidence =
    status === 'review' &&
    confidence !== undefined &&
    confidence > 0 &&
    confidence < 0.7;
  const confidenceKnown = confidence !== undefined && confidence > 0;

  const triggerClass = [
    'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40',
    'disabled:cursor-not-allowed disabled:opacity-50',
    isBusy
      ? 'border-orange-400 bg-orange-100 text-orange-700 dark:border-orange-700 dark:bg-orange-950 dark:text-orange-300'
      : 'border-orange-200 bg-orange-50/80 text-orange-600 hover:border-orange-300 hover:bg-orange-100 dark:border-orange-800 dark:bg-orange-950/50 dark:text-orange-300 dark:hover:border-orange-700 dark:hover:bg-orange-900/60',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={containerRef} className="relative inline-flex shrink-0">
      <button
        type="button"
        onClick={isBusy ? () => stopRecognition() : startListening}
        disabled={disabled}
        aria-label={
          isBusy ? t('voice.stopListening') : `${t('voice.micLabel')}: ${label}`
        }
        aria-pressed={isBusy}
        title={label}
        className={triggerClass}
      >
        {isBusy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <Mic className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>

      {/* Live region for listening / processing feedback. */}
      {(isBusy || status === 'unsupported') && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 z-[70] w-[calc(100%-2rem)] max-w-xs -translate-x-1/2 rounded-xl border border-slate-200 bg-white p-3 text-[11px] font-medium text-slate-600 shadow-2xl dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 sm:bottom-6 sm:left-auto sm:right-6 sm:translate-x-0"
        >
          {status === 'starting' && t('voice.preparing')}
          {status === 'listening' && t('voice.listening')}
          {status === 'processing' && t('voice.processing')}
          {status === 'unsupported' && (
            <span className="flex items-start gap-1.5 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              {t('voice.unsupported')}
            </span>
          )}
        </div>
      )}

      {/* Review panel — nothing is applied until the shopkeeper accepts. */}
      {status === 'review' && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t('voice.reviewTitle')}
          className="fixed inset-x-4 bottom-4 z-[70] mx-auto w-auto max-w-sm rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-700 dark:bg-slate-800 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:mx-0"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
              {t('voice.reviewTitle')}
            </p>
            <button
              type="button"
              onClick={reset}
              aria-label={t('voice.cancel')}
              className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>

          <p className="mt-2 rounded-lg bg-slate-50 px-2.5 py-2 text-sm font-semibold text-slate-800 dark:bg-slate-900/60 dark:text-slate-100">
            “{transcript}”
          </p>

          <p className="mt-1.5 text-[10px] text-slate-400 dark:text-slate-500">
            {confidenceKnown
              ? t('voice.confidence', {
                  percent: Math.round((confidence ?? 0) * 100),
                })
              : t('voice.confidenceUnknown')}
          </p>

          {lowConfidence && (
            <p className="mt-1 flex items-start gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              {t('voice.lowConfidence')}
            </p>
          )}

          {mode === 'quantity' && (
            <p className="mt-1 text-[10px] text-slate-400 dark:text-slate-500">
              {t('voice.quantityHint')}
            </p>
          )}

          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={handleApply}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-blue-700 px-3 py-2 text-[11px] font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-700"
            >
              <Check className="h-3 w-3" aria-hidden="true" />
              {t('voice.useThis')}
            </button>
            <button
              type="button"
              onClick={startListening}
              aria-label={t('voice.tryAgain')}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              {t('voice.tryAgain')}
            </button>
          </div>
        </div>
      )}

      {/* Error panel — always offers a manual fallback. */}
      {status === 'error' && (
        <div
          role="alert"
          className="fixed inset-x-4 bottom-4 z-[70] mx-auto w-auto max-w-sm rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 shadow-2xl dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:mx-0"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {errorMessage}
            </p>
            <button
              type="button"
              onClick={reset}
              aria-label={t('voice.cancel')}
              className="rounded p-0.5 text-rose-500 hover:text-rose-700 dark:hover:text-rose-200"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            onClick={startListening}
            className="mt-2.5 inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200 dark:hover:bg-rose-900"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            {t('voice.tryAgain')}
          </button>
        </div>
      )}
    </div>
  );
}
