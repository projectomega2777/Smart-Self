'use client';

import React from 'react';
import { Loader2 } from 'lucide-react';
import { triggerHaptic } from '@/lib/utils';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost' | 'success';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
  hapticStyle?: 'light' | 'medium' | 'heavy' | 'none';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className = '',
      variant = 'primary',
      size = 'md',
      loading = false,
      disabled = false,
      hapticStyle = 'medium',
      onClick,
      children,
      type = 'button',
      ...props
    },
    ref
  ) => {
    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled || loading) return;
      if (hapticStyle !== 'none') {
        const duration = hapticStyle === 'light' ? 15 : hapticStyle === 'heavy' ? 40 : 25;
        triggerHaptic(duration);
      }
      onClick?.(e);
    };

    const variantClasses = {
      primary:
        'bg-emerald-700 hover:bg-emerald-800 text-white shadow-sm border border-emerald-800 active:bg-emerald-900',
      secondary:
        'bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100 border border-slate-300 dark:border-slate-700',
      outline:
        'bg-transparent border-2 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800',
      danger:
        'bg-red-600 hover:bg-red-700 text-white shadow-sm border border-red-700 active:bg-red-800',
      ghost:
        'bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 border-transparent',
      success:
        'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm border border-emerald-700 active:bg-emerald-800',
    }[variant];

    const sizeClasses = {
      sm: 'min-h-[40px] px-3 py-1.5 text-[13px] font-semibold rounded-lg',
      md: 'min-h-[48px] px-4 py-2 text-[14px] font-semibold rounded-xl',
      lg: 'min-h-[54px] px-6 py-3 text-[15px] font-medium rounded-xl',
      icon: 'min-h-[48px] min-w-[48px] p-2.5 rounded-xl flex items-center justify-center',
    }[size];

    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-2 select-none font-sans transition-all active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none disabled:active:scale-100 ${variantClasses} ${sizeClasses} ${className}`}
        {...props}
      >
        {loading ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>{children}</span>
          </>
        ) : (
          children
        )}
      </button>
    );
  }
);

Button.displayName = 'Button';
