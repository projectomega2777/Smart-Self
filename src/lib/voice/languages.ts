/**
 * Voice language registry.
 *
 * Voice entry is offered in the language a shopkeeper actually speaks to
 * their staff. The Web Speech API takes a BCP-47 tag, so each app language
 * maps to a recognition tag here. Adding a new Indian language later is a
 * one-line addition to this table; nothing else in the voice UI hard-codes
 * a language.
 *
 * 'hi-IN' covers Hindi and Devanagari product names.
 * 'en-IN' is Indian English, which also carries most Hinglish utterances
 * (e.g. "Amul butter do packet add karo") because the recognizer is tuned
 * for Indian English pronunciation and accepts common Hindi loanwords.
 */

import type { LanguageCode } from '@/context/LanguageContext';

export interface VoiceLanguageOption {
  /** App language this option belongs to. */
  code: LanguageCode;
  /** BCP-47 tag passed to SpeechRecognition.lang. */
  speechLang: string;
  /** Short label for a language switcher. */
  label: string;
}

export const VOICE_LANGUAGES: VoiceLanguageOption[] = [
  {
    code: 'en',
    speechLang: 'en-IN',
    label: 'English / Hinglish',
  },
  {
    code: 'hi',
    speechLang: 'hi-IN',
    label: 'हिन्दी',
  },
];

/**
 * Resolve the recognition tag for an app language.
 * Unknown languages fall back to Indian English rather than erroring.
 */
export function getSpeechLang(language: LanguageCode): string {
  return (
    VOICE_LANGUAGES.find((option) => option.code === language)?.speechLang ??
    'en-IN'
  );
}
