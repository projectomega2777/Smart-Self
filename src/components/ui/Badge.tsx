'use client';

import React from 'react';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'ok' | 'warning' | 'critical' | 'neutral' | 'info';
  size?: 'sm' | 'md';
}

export function Badge({
  className = '',
  variant = 'neutral',
  size = 'md',
  children,
  ...props
}: BadgeProps) {
  const variantClasses = {
    ok: 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-900 dark:text-emerald-300 border-emerald-400 dark:border-emerald-700',
    warning:
      'bg-amber-100 dark:bg-amber-950/80 text-amber-950 dark:text-amber-300 border-amber-400 dark:border-amber-700',
    critical:
      'bg-red-100 dark:bg-red-950/80 text-red-950 dark:text-red-300 border-red-400 dark:border-red-700',
    neutral:
      'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700',
    info: 'bg-blue-100 dark:bg-blue-950/80 text-blue-900 dark:text-blue-300 border-blue-400 dark:border-blue-700',
  }[variant];

  const sizeClasses = {
    sm: 'text-[10px] px-2 py-0.5 rounded-md font-bold',
    md: 'text-xs px-2.5 py-1 rounded-full font-black',
  }[size];

  return (
    <span
      className={`inline-flex items-center gap-1 border shadow-xs select-none ${variantClasses} ${sizeClasses} ${className}`}
      {...props}
    >
      {children}
    </span>
  );
}
