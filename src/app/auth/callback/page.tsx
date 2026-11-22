'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, Loader2 } from 'lucide-react';
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase';

export default function AuthCallbackPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (!isSupabaseConfigured) {
      setError(
        'Supabase authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.'
      );
      return;
    }

    const supabase = getSupabase();
    if (!supabase) {
      setError('Unable to initialize Supabase authentication.');
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const oauthError =
      params.get('error_description') || params.get('error') || null;
    if (oauthError) {
      setError(oauthError);
      return;
    }

    const requestedNext = params.get('next');
    const safeNext =
      requestedNext &&
      requestedNext.startsWith('/') &&
      !requestedNext.startsWith('//') &&
      !requestedNext.startsWith('/auth')
        ? requestedNext
        : '/';

    let active = true;

    // With detectSessionInUrl enabled, getSession() waits for Supabase to
    // parse/exchange the OAuth response before returning the session.
    supabase.auth
      .getSession()
      .then(({ data, error: sessionError }) => {
        if (!active) return;
        if (sessionError) {
          setError(sessionError.message);
          return;
        }
        if (data.session) {
          router.replace(safeNext);
          return;
        }
        setError(
          'Sign-in could not be completed. No Supabase session was returned. Please try again.'
        );
      })
      .catch((sessionError) => {
        if (!active) return;
        setError(
          sessionError instanceof Error
            ? sessionError.message
            : 'Sign-in could not be completed. Please try again.'
        );
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      if (session) router.replace(safeNext);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [router]);

  return (
    <div className="max-w-md mx-auto p-4 pb-20">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4 text-center">
        {error ? (
          <>
            <AlertCircle className="w-8 h-8 mx-auto text-red-600 dark:text-red-400" />
            <h1 className="text-base font-bold text-slate-900 dark:text-white">
              Sign-in failed
            </h1>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {error}
            </p>
            <Link
              href="/auth"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-800 px-4 text-xs font-bold text-white hover:bg-emerald-900"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to sign in
            </Link>
          </>
        ) : (
          <>
            <Loader2 className="w-8 h-8 mx-auto animate-spin text-emerald-700 dark:text-emerald-400" />
            <h1 className="text-base font-bold text-slate-900 dark:text-white">
              Completing sign-in…
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Verifying your Supabase session.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
