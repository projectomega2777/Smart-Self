'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { en, TranslationKeys } from '@/locales/en';
import { hi } from '@/locales/hi';

export type LanguageCode = 'en' | 'hi';

export interface LanguageContextType {
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  t: (keyPath: string, params?: Record<string, string | number>) => string;
  formatNumber: (value: number) => string;
  formatCurrency: (value: number) => string;
  formatDate: (dateStr?: string) => string;
}

const STORAGE_KEY = 'kirana_language_preference';

const dictionaries: Record<LanguageCode, TranslationKeys> = {
  en,
  hi,
};

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

// Helper to resolve nested keys like "dashboard.showingItems"
function resolvePath(obj: any, path: string): string | undefined {
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in current) {
      current = current[part];
    } else {
      return undefined;
    }
  }
  return typeof current === 'string' ? current : undefined;
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>('en');

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) as LanguageCode | null;
      if (saved && (saved === 'en' || saved === 'hi')) {
        setLanguageState(saved);
      }
    } catch {}
  }, []);

  const setLanguage = useCallback((lang: LanguageCode) => {
    setLanguageState(lang);
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {}
  }, []);

  // Keep the document language in sync so screen readers, fonts and the
  // browser's translation heuristics follow the selected UI language.
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language;
    }
  }, [language]);

  const t = useCallback(
    (keyPath: string, params?: Record<string, string | number>): string => {
      const currentDict = dictionaries[language] || en;
      let text = resolvePath(currentDict, keyPath);

      // Fallback to English dictionary if key missing in current language
      if (!text && language !== 'en') {
        text = resolvePath(en, keyPath);
      }

      // If still missing, return keyPath as safe fallback
      if (!text) {
        return keyPath;
      }

      // Replace placeholders like {{count}} or {{total}}
      if (params) {
        Object.entries(params).forEach(([key, val]) => {
          text = text!.replace(
            new RegExp(`{{\\s*${key}\\s*}}`, 'g'),
            String(val)
          );
        });
      }

      return text;
    },
    [language]
  );

  const formatNumber = useCallback(
    (value: number): string => {
      const locale = language === 'hi' ? 'hi-IN' : 'en-IN';
      return new Intl.NumberFormat(locale).format(value);
    },
    [language]
  );

  const formatCurrency = useCallback(
    (value: number): string => {
      const locale = language === 'hi' ? 'hi-IN' : 'en-IN';
      return new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 2,
        minimumFractionDigits: 2,
      }).format(value);
    },
    [language]
  );

  const formatDate = useCallback(
    (dateStr?: string): string => {
      if (!dateStr) return 'N/A';
      try {
        const [year, month, day] = dateStr.split('-').map(Number);
        const date = new Date(year, month - 1, day);
        const locale = language === 'hi' ? 'hi-IN' : 'en-IN';
        return date.toLocaleDateString(locale, {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
      } catch {
        return dateStr;
      }
    },
    [language]
  );

  return (
    <LanguageContext.Provider
      value={{
        language,
        setLanguage,
        t,
        formatNumber,
        formatCurrency,
        formatDate,
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextType {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
}