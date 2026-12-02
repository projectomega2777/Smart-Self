
'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastContentOptions {
  titleKey?: string;
  messageKey: string;
  params?: Record<string, string | number>;
  autoDismiss?: boolean;
  duration?: number;
}

function normalizeToastContent(
  content: string | ToastContentOptions,
  options?: Partial<ToastContentOptions>
): ToastContentOptions {
  if (typeof content === 'string') {
    if (options && options.messageKey) {
      return {
        titleKey: content,
        messageKey: options.messageKey,
        params: options.params,
        autoDismiss: options.autoDismiss,
        duration: options.duration,
      };
    }
    return {
      messageKey: content,
      ...options,
    };
  }
  return content;
}

export interface ToastToast {
  id: string;
  tone: ToastTone;
  titleKey: string;
  messageKey: string;
  params: Record<string, string | number>;
  createdAt: number;
}

type ToastInput = ToastContentOptions & {
  tone: ToastTone;
};

export type ToastFn = {
  (content: ToastContentOptions): void;
  (titleOrMessage: string, options?: Partial<ToastContentOptions>): void;
};

type ToastContextValue = {
  showToast: (content: ToastInput) => void;
  dismissToast: (id: string) => void;
  success: ToastFn;
  error: ToastFn;
  warning: ToastFn;
  info: ToastFn;
  toasts: ToastToast[];
};

export class Toast {
  static idCounter = 0;

  static generateId() {
    return `toast-${Toast.idCounter++}-${Date.now()}`;
  }
}

const TONE_STYLES = {
  success: {
    border: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
    iconBg: 'bg-emerald-100',
    icon: 'text-emerald-600',
  },
  error: {
    border: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
    iconBg: 'bg-red-100',
    icon: 'text-red-600',
  },
  warning: {
    border: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
    iconBg: 'bg-amber-100',
    icon: 'text-amber-600',
  },
  info: {
    border: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300',
    iconBg: 'bg-slate-100',
    icon: 'text-slate-600',
  },
};

const initialToastContext: ToastContextValue = {
  showToast: () => {},
  dismissToast: () => {},
  success: () => {},
  error: () => {},
  warning: () => {},
  info: () => {},
  toasts: [],
};

export const ToastContext =
  createContext<ToastContextValue>(initialToastContext);

export function useToast() {
  return useContext(ToastContext);
}

interface ToastProviderProps {
  children: ReactNode;
}

export function ToastProvider({ children }: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastToast[]>([]);

  const timers = useRef(
    new Map<string, ReturnType<typeof setTimeout>>()
  );

  const dismissToast = useCallback((id: string) => {
    const timer = timers.current.get(id);

    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }

    setToasts((current) =>
      current.filter((toast) => toast.id !== id)
    );
  }, []);

  const showToast = useCallback(
    (content: ToastInput) => {
      const id = Toast.generateId();

      const toast: ToastToast = {
        id,
        tone: content.tone,
        titleKey: content.titleKey ?? '',
        messageKey: content.messageKey,
        params: content.params ?? {},
        createdAt: Date.now(),
      };

      setToasts((current) => [...current, toast]);

      if (content.autoDismiss !== false) {
        const timer = setTimeout(() => {
          dismissToast(id);
        }, content.duration ?? 5000);

        timers.current.set(id, timer);
      }
    },
    [dismissToast]
  );

  const success: ToastFn = useCallback(
    (content: string | ToastContentOptions, options?: Partial<ToastContentOptions>) =>
      showToast({ ...normalizeToastContent(content, options), tone: 'success' }),
    [showToast]
  );

  const error: ToastFn = useCallback(
    (content: string | ToastContentOptions, options?: Partial<ToastContentOptions>) =>
      showToast({ ...normalizeToastContent(content, options), tone: 'error' }),
    [showToast]
  );

  const warning: ToastFn = useCallback(
    (content: string | ToastContentOptions, options?: Partial<ToastContentOptions>) =>
      showToast({ ...normalizeToastContent(content, options), tone: 'warning' }),
    [showToast]
  );

  const info: ToastFn = useCallback(
    (content: string | ToastContentOptions, options?: Partial<ToastContentOptions>) =>
      showToast({ ...normalizeToastContent(content, options), tone: 'info' }),
    [showToast]
  );

  useEffect(() => {
    const activeTimers = timers.current;
    return () => {
      activeTimers.forEach((timer) => clearTimeout(timer));
      activeTimers.clear();
    };
  }, []);

  const value = useMemo(
    () => ({
      showToast,
      dismissToast,
      success,
      error,
      warning,
      info,
      toasts,
    }),
    [
      showToast,
      dismissToast,
      success,
      error,
      warning,
      info,
      toasts,
    ]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}

      <div
        className="pointer-events-none fixed inset-x-0 bottom-20 z-[100] flex flex-col items-center gap-2 px-3 sm:inset-x-auto sm:bottom-auto sm:right-4 sm:top-20 sm:items-end sm:px-0"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((toast) => {
          const style = TONE_STYLES[toast.tone];

          return (
            <div
              key={toast.id}
              role={toast.tone === 'error' ? 'alert' : 'status'}
              className={`pointer-events-auto w-full overflow-hidden rounded-xl border border-slate-200 border-l-4 bg-white shadow-xl shadow-slate-900/10 dark:border-slate-700 dark:bg-slate-900 sm:w-[380px] ${style.border}`}
            >
              <div className="flex items-start gap-3 p-3.5">
                <span
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${style.iconBg} ${style.icon}`}
                  aria-hidden="true"
                >
                  <span className="mock-icon" />
                </span>

                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold leading-snug text-slate-900 dark:text-white">
                    {toast.titleKey}
                  </p>

                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {toast.messageKey}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="pointer-events-auto rounded p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
                  aria-label="Dismiss notification"
                >
                  ×
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
