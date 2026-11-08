'use client';

import React from 'react';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  helperText?: string;
  leftIcon?: React.ReactNode;
  rightAction?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className = '', label, error, helperText, leftIcon, rightAction, id, ...props }, ref) => {
    const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);

    return (
      <div className="w-full space-y-1">
        {label && (
          <label
            htmlFor={inputId}
            className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider"
          >
            {label}
          </label>
        )}
        <div className="relative flex items-center">
          {leftIcon && (
            <div className="absolute left-3.5 flex items-center pointer-events-none text-slate-400">
              {leftIcon}
            </div>
          )}
          <input
            id={inputId}
            ref={ref}
            className={`w-full min-h-[48px] px-3.5 rounded-xl border-2 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-semibold placeholder:text-slate-400 outline-none transition-colors ${
              leftIcon ? 'pl-11' : ''
            } ${rightAction ? 'pr-12' : ''} ${
              error
                ? 'border-red-500 focus:border-red-600 bg-red-50/20 dark:bg-red-950/20'
                : 'border-slate-300 dark:border-slate-700 focus:border-emerald-600 dark:focus:border-emerald-500'
            } ${className}`}
            {...props}
          />
          {rightAction && (
            <div className="absolute right-2 flex items-center">{rightAction}</div>
          )}
        </div>
        {error && <p className="text-xs font-bold text-red-600 dark:text-red-400">{error}</p>}
        {helperText && !error && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{helperText}</p>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';
