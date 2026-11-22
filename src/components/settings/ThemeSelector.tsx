'use client';

import React from 'react';
import { Sun, Moon, Laptop, Check } from 'lucide-react';
import { useTheme, ThemeMode } from '@/context/ThemeContext';
import { useLanguage } from '@/context/LanguageContext';
import { triggerHaptic } from '@/lib/utils';

interface ThemeSelectorProps {
  className?: string;
}

export function ThemeSelector({ className = '' }: ThemeSelectorProps) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const { t } = useLanguage();

  const options: Array<{
    mode: ThemeMode;
    label: string;
    sublabel: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      mode: 'light',
      label: 'Light',
      sublabel: 'Clean paper & forest green',
      icon: Sun,
    },
    {
      mode: 'dark',
      label: 'Dark',
      sublabel: 'Low glare dark stone',
      icon: Moon,
    },
    {
      mode: 'system',
      label: 'System',
      sublabel: 'Follows device OS mode',
      icon: Laptop,
    },
  ];

  const handleSelect = (mode: ThemeMode) => {
    triggerHaptic(15);
    setTheme(mode);
  };

  return (
    <div className={`space-y-2 ${className}`}>
      <div className="grid grid-cols-3 gap-2">
        {options.map(({ mode, label, sublabel, icon: Icon }) => {
          const isSelected = theme === mode;
          return (
            <button
              key={mode}
              type="button"
              onClick={() => handleSelect(mode)}
              role="radio"
              aria-checked={isSelected}
              className={`p-3 rounded-xl border-2 text-left transition-all flex flex-col justify-between min-h-[72px] relative ${
                isSelected
                  ? 'border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/40 dark:border-emerald-500 shadow-2xs'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between w-full">
                <Icon
                  className={`w-4 h-4 ${
                    isSelected
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                {isSelected && (
                  <span className="w-4 h-4 rounded-full bg-emerald-700 dark:bg-emerald-500 text-white flex items-center justify-center">
                    <Check className="w-2.5 h-2.5 stroke-[3px]" />
                  </span>
                )}
              </div>
              <div className="mt-2">
                <div
                  className={`text-xs font-bold leading-tight ${
                    isSelected
                      ? 'text-emerald-900 dark:text-emerald-200'
                      : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {label}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight truncate">
                  {mode === 'system' ? `Auto (${resolvedTheme})` : sublabel}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
