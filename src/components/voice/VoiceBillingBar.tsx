'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Undo2,
  CornerDownLeft,
} from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { getSpeechLang, VOICE_LANGUAGES } from '@/lib/voice/languages';

export interface VoiceBillingFeedback {
  type: 'added' | 'warning' | 'error';
  message: string;
  transcript?: string;
  onUndo?: () => void;
  alternatives?: Array<{
    id: string;
    label: string;
    onSelect: () => void;
  }>;
}

interface VoiceBillingBarProps {
  onCommand: (transcript: string) => void;
  feedback: VoiceBillingFeedback | null;
  disabled?: boolean;
  title?: string;
  placeholder?: string;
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
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function VoiceBillingBar({
  onCommand,
  feedback,
  disabled = false,
  title,
  placeholder,
}: VoiceBillingBarProps) {
  const { language, t } = useLanguage();
  const [speechLang, setSpeechLang] = useState<string>(() =>
    getSpeechLang(language)
  );
  const [status, setStatus] = useState<'idle' | 'starting' | 'listening' | 'error'>('idle');
  const [inputText, setInputText] = useState('');
  const [micError, setMicError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const transcriptRef = useRef('');
  const onCommandRef = useRef(onCommand);

  useEffect(() => {
    onCommandRef.current = onCommand;
  }, [onCommand]);

  useEffect(() => {
    setSpeechLang(getSpeechLang(language));
  }, [language]);

  const stopRecognition = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) return;
    try {
      rec.abort();
    } catch {
      // Ignore if already stopped
    }
  }, []);

  useEffect(() => {
    return () => {
      stopRecognition();
    };
  }, [stopRecognition]);

  const startListening = () => {
    if (disabled) return;
    setMicError(null);

    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setStatus('error');
      setMicError(t('voice.unsupported'));
      return;
    }

    if (status === 'listening' || status === 'starting') {
      stopRecognition();
      setStatus('idle');
      return;
    }

    let rec = recognitionRef.current;
    if (!rec) {
      rec = new Ctor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        setStatus('listening');
      };

      rec.onresult = (event) => {
        let text = '';
        let isFinal = false;

        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          if (res[0]?.transcript) {
            text += res[0].transcript;
          }
          if (res.isFinal) isFinal = true;
        }

        const trimmed = text.trim();
        if (!trimmed) return;

        transcriptRef.current = trimmed;
        setInputText(trimmed);

        if (isFinal) {
          setStatus('idle');
          onCommandRef.current(trimmed);
        }
      };

      rec.onerror = (event) => {
        if (event.error === 'aborted') return;
        let msg = t('voice.genericError');
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          msg = t('voice.micDenied');
        } else if (event.error === 'no-speech') {
          msg = t('voice.noSpeech');
        } else if (event.error === 'network') {
          msg = t('voice.networkError');
        } else if (event.error === 'audio-capture') {
          msg = t('voice.audioCaptureError');
        }
        setMicError(msg);
        setStatus('error');
      };

      rec.onend = () => {
        setStatus((curr) => (curr === 'listening' || curr === 'starting' ? 'idle' : curr));
      };

      recognitionRef.current = rec;
    }

    rec.lang = speechLang;
    transcriptRef.current = '';
    setInputText('');
    setStatus('starting');

    try {
      rec.start();
    } catch {
      setStatus('error');
      setMicError(t('voice.genericError'));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed || disabled) return;
    setMicError(null);
    onCommand(trimmed);
  };

  const isListening = status === 'listening' || status === 'starting';

  return (
    <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/60 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Mic className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400" />
          <span className="text-[11px] font-semibold text-[#14532D] dark:text-emerald-300">
            {title || t('voice.billingTitle') || 'Voice Quick Bill'}
          </span>
        </div>

        {/* Language pill switcher for Hinglish / Hindi */}
        <div className="flex items-center gap-1 bg-white dark:bg-slate-900 rounded-md p-0.5 border border-emerald-200/80 dark:border-slate-700">
          {VOICE_LANGUAGES.map((opt) => (
            <button
              key={opt.code}
              type="button"
              onClick={() => setSpeechLang(opt.speechLang)}
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors ${
                speechLang === opt.speechLang
                  ? 'bg-[#14532D] text-white dark:bg-emerald-700'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {opt.code === 'en' ? 'EN/Hinglish' : 'हिन्दी'}
            </button>
          ))}
        </div>
      </div>

      {/* Mic + Command Input */}
      <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={startListening}
          disabled={disabled}
          aria-label={isListening ? t('voice.stopListening') : t('voice.micLabel')}
          className={`h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-semibold shrink-0 transition-all ${
            isListening
              ? 'bg-rose-600 hover:bg-rose-700 text-white animate-pulse'
              : 'bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white'
          } disabled:opacity-40`}
        >
          {status === 'starting' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : isListening ? (
            <MicOff className="w-3.5 h-3.5" />
          ) : (
            <Mic className="w-3.5 h-3.5" />
          )}
          <span>{isListening ? t('voice.stopListening') : t('voice.billingSpeak') || 'Speak'}</span>
        </button>

        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder={
            isListening
              ? t('voice.listening')
              : placeholder ||
                t('voice.billingPlaceholder') ||
                'e.g. "3 lit milk", "3 lit dudh", "2 kg atta"'
          }
          className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#1E293B] dark:text-white placeholder:text-slate-400 outline-none focus:border-[#14532D] dark:focus:border-emerald-500"
        />

        <button
          type="submit"
          disabled={!inputText.trim() || disabled}
          aria-label={t('voice.billingApply') || 'Add by command'}
          className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium disabled:opacity-40 transition-colors flex items-center gap-1"
        >
          <CornerDownLeft className="w-3.5 h-3.5" />
        </button>
      </form>

      {/* Mic Error */}
      {micError && (
        <div className="flex items-start gap-1.5 text-[11px] text-rose-700 dark:text-rose-300">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{micError}</span>
        </div>
      )}

      {/* Resolution Feedback */}
      {feedback && (
        <div
          className={`p-2 rounded-lg text-[11px] space-y-1.5 border ${
            feedback.type === 'added'
              ? 'bg-emerald-100/70 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : feedback.type === 'warning'
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium">
              {feedback.type === 'added' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{feedback.message}</span>
            </div>

            {feedback.onUndo && (
              <button
                type="button"
                onClick={feedback.onUndo}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-800 hover:bg-white text-[10px] font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shrink-0"
              >
                <Undo2 className="w-3 h-3" />
                <span>{t('voice.billingUndo') || 'Undo'}</span>
              </button>
            )}
          </div>

          {feedback.alternatives && feedback.alternatives.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <span className="text-[10px] opacity-80">
                {t('voice.billingClosest') || 'Other matches:'}
              </span>
              {feedback.alternatives.map((alt) => (
                <button
                  key={alt.id}
                  type="button"
                  onClick={alt.onSelect}
                  className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-800 hover:bg-white text-[10px] font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
                >
                  {alt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
