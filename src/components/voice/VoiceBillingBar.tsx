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
  Volume2,
  VolumeX,
  Headphones,
} from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useInventory } from '@/context/InventoryContext';
import { createDesktopSpeechRecognition, isDesktopApp } from '@/lib/desktop-bridge';
import {
  createAndroidSpeechRecognition,
  getPlatform,
  isNativePlatform,
} from '@/lib/capacitor-bridge';
import { getSpeechLang, VOICE_LANGUAGES } from '@/lib/voice/languages';
import {
  isVoiceSoundEnabled,
  setVoiceSoundEnabled,
  playVoiceChime,
} from '@/lib/voice/audio-feedback';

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

function getRecognitionCtor(hints?: string[]): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  if (isNativePlatform() && getPlatform() === 'android') {
    return function AndroidSpeechAdapter() {
      return createAndroidSpeechRecognition();
    } as unknown as SpeechRecognitionCtor;
  }
  if (isDesktopApp()) {
    return function DesktopSpeechAdapter() {
      return createDesktopSpeechRecognition(hints);
    } as unknown as SpeechRecognitionCtor;
  }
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
  const { items } = useInventory();
  const productHintsRef = useRef<string[]>([]);

  useEffect(() => {
    productHintsRef.current = items.map((i) => i.name);
  }, [items]);
  const [speechLang, setSpeechLang] = useState<string>(() =>
    getSpeechLang(language)
  );
  const [status, setStatus] = useState<'idle' | 'starting' | 'listening' | 'error'>('idle');
  const [inputText, setInputText] = useState('');
  const [micError, setMicError] = useState<string | null>(null);
  const [handsFree, setHandsFree] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isVoiceSoundEnabled());

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const transcriptRef = useRef('');
  const onCommandRef = useRef(onCommand);
  const handsFreeRef = useRef(false);
  const mountedRef = useRef(true);
  const disabledRef = useRef(disabled);
  const speechLangRef = useRef(speechLang);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFeedbackRef = useRef<VoiceBillingFeedback | null>(null);

  useEffect(() => {
    onCommandRef.current = onCommand;
  }, [onCommand]);

  useEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);

  useEffect(() => {
    setSpeechLang(getSpeechLang(language));
  }, [language]);

  useEffect(() => {
    speechLangRef.current = speechLang;
  }, [speechLang]);

  useEffect(() => {
    if (feedback && feedback !== lastFeedbackRef.current) {
      lastFeedbackRef.current = feedback;
      playVoiceChime(feedback.type);
    } else if (!feedback) {
      lastFeedbackRef.current = null;
    }
  }, [feedback]);

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const stopRecognition = useCallback(() => {
    clearRestartTimer();
    const rec = recognitionRef.current;
    if (!rec) return;
    try {
      rec.abort();
    } catch {
      // Ignore if already stopped
    }
  }, [clearRestartTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      handsFreeRef.current = false;
      stopRecognition();
    };
  }, [stopRecognition]);

  const startRecognitionSession = useCallback(() => {
    if (disabledRef.current || !mountedRef.current) return;
    setMicError(null);

    const Ctor = getRecognitionCtor(productHintsRef.current);
    if (!Ctor) {
      handsFreeRef.current = false;
      setHandsFree(false);
      setStatus('error');
      setMicError(t('voice.unsupported'));
      return;
    }

    let rec = recognitionRef.current;
    if (!rec) {
      rec = new Ctor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        if (mountedRef.current) {
          setStatus('listening');
        }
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
          if (!handsFreeRef.current) {
            setStatus('idle');
          }
          onCommandRef.current(trimmed);
        }
      };

      rec.onerror = (event) => {
        if (event.error === 'aborted') return;

        if (event.error === 'no-speech' && handsFreeRef.current) {
          // Normal pause in hands-free mode; onend will restart listening.
          return;
        }

        if (
          event.error === 'not-allowed' ||
          event.error === 'service-not-allowed' ||
          event.error === 'audio-capture'
        ) {
          handsFreeRef.current = false;
          setHandsFree(false);
        }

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
        if (!mountedRef.current) return;
        if (handsFreeRef.current && !disabledRef.current) {
          clearRestartTimer();
          restartTimerRef.current = setTimeout(() => {
            if (!mountedRef.current || !handsFreeRef.current || disabledRef.current) {
              return;
            }
            const currentRec = recognitionRef.current;
            if (!currentRec) return;
            currentRec.lang = speechLangRef.current;
            transcriptRef.current = '';
            setStatus('starting');
            try {
              currentRec.start();
            } catch {
              handsFreeRef.current = false;
              setHandsFree(false);
              setStatus('error');
              setMicError(t('voice.genericError'));
            }
          }, 250);
          return;
        }
        setStatus((curr) => (curr === 'listening' || curr === 'starting' ? 'idle' : curr));
      };

      recognitionRef.current = rec;
    }

    rec.lang = speechLangRef.current;
    transcriptRef.current = '';
    setInputText('');
    setStatus('starting');

    try {
      rec.start();
    } catch {
      handsFreeRef.current = false;
      setHandsFree(false);
      setStatus('error');
      setMicError(t('voice.genericError'));
    }
  }, [clearRestartTimer, t]);

  const startListening = () => {
    if (disabled) return;

    if (status === 'listening' || status === 'starting') {
      handsFreeRef.current = false;
      setHandsFree(false);
      stopRecognition();
      setStatus('idle');
      return;
    }

    startRecognitionSession();
  };

  const toggleHandsFree = () => {
    if (disabled) return;
    if (handsFree) {
      handsFreeRef.current = false;
      setHandsFree(false);
      stopRecognition();
      setStatus('idle');
      return;
    }

    handsFreeRef.current = true;
    setHandsFree(true);
    if (status !== 'listening' && status !== 'starting') {
      startRecognitionSession();
    }
  };

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    setVoiceSoundEnabled(next);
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
    <div className="p-2.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200/80 dark:border-blue-900/60 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          <Mic className="w-3.5 h-3.5 text-[#1E3A8A] dark:text-blue-400" />
          <span className="text-[11px] font-semibold text-[#1E3A8A] dark:text-blue-300">
            {title || t('voice.billingTitle') || 'Voice Quick Bill'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Hands-Free Continuous Listening Toggle */}
          <button
            type="button"
            onClick={toggleHandsFree}
            disabled={disabled}
            aria-pressed={handsFree}
            aria-label={t('voice.handsFree') || 'Hands-Free'}
            title={
              handsFree
                ? t('voice.handsFreeOn') || 'Hands-Free: On'
                : t('voice.handsFreeOff') || 'Hands-Free: Off'
            }
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold border transition-colors ${
              handsFree
                ? 'bg-[#1E3A8A] text-white border-[#1E3A8A] dark:bg-blue-700 dark:border-blue-600'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-blue-200/80 dark:border-slate-700 hover:text-slate-900 dark:hover:text-white'
            } disabled:opacity-40`}
          >
            <Headphones className={`w-3 h-3 ${handsFree ? 'animate-pulse' : ''}`} />
            <span>{t('voice.handsFree') || 'Hands-Free'}</span>
          </button>

          {/* Sound Chime Toggle */}
          <button
            type="button"
            onClick={toggleSound}
            aria-pressed={soundEnabled}
            aria-label={
              soundEnabled
                ? t('voice.soundOn') || 'Sound On'
                : t('voice.soundOff') || 'Sound Muted'
            }
            title={
              soundEnabled
                ? t('voice.soundOn') || 'Sound On'
                : t('voice.soundOff') || 'Sound Muted'
            }
            className={`inline-flex items-center justify-center p-1 rounded-md border transition-colors ${
              soundEnabled
                ? 'bg-white dark:bg-slate-900 text-[#1E3A8A] dark:text-blue-400 border-blue-200/80 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-800'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700'
            }`}
          >
            {soundEnabled ? (
              <Volume2 className="w-3.5 h-3.5" />
            ) : (
              <VolumeX className="w-3.5 h-3.5" />
            )}
          </button>

          {/* Language pill switcher for Hinglish / Hindi */}
          <div className="flex items-center gap-1 bg-white dark:bg-slate-900 rounded-md p-0.5 border border-blue-200/80 dark:border-slate-700">
            {VOICE_LANGUAGES.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => setSpeechLang(opt.speechLang)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors ${
                  speechLang === opt.speechLang
                    ? 'bg-[#1E3A8A] text-white dark:bg-blue-700'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.code === 'en' ? 'EN/Hinglish' : 'हिन्दी'}
              </button>
            ))}
          </div>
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
              : 'bg-[#F97316] hover:bg-[#EA580C] dark:bg-orange-600 dark:hover:bg-orange-500 text-white'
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
          className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#1E293B] dark:text-white placeholder:text-slate-400 outline-none focus:border-[#1E3A8A] dark:focus:border-blue-500"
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
              ? 'bg-blue-100/70 dark:bg-blue-950/50 border-blue-300 dark:border-blue-800 text-blue-900 dark:text-blue-200'
              : feedback.type === 'warning'
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium">
              {feedback.type === 'added' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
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
