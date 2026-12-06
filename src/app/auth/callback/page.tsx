'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, Loader2 } from 'lucide-react';
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase';
import { MemberService } from '@/lib/member-service';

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
      setError(
        process.env.NODE_ENV === 'production'
          ? 'Sign-in could not be completed. Please try again.'
          : oauthError
      );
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
      .then(async ({ data, error: sessionError }) => {
        if (!active) return;
        if (sessionError) {
          setError(
            process.env.NODE_ENV === 'production'
              ? 'Sign-in could not be completed. Please try again.'
              : sessionError.message
          );
          return;
        }
        if (data.session) {
          // Check for pending invitations after successful auth
          try {
            const invitations = await MemberService.getMyInvitations();
            if (invitations.length > 0) {
              router.replace('/join');
              return;
            }
          } catch {
            // Don't block login on failed invitation lookup
          }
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
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        router.replace('/auth/reset-password');
        return;
      }
      if (session) {
        // Check for pending invitations on auth state change too
        MemberService.getMyInvitations()
          .then((invitations) => {
            if (invitations.length > 0) {
              router.replace('/join');
            } else {
              router.replace(safeNext);
            }
          })
          .catch(() => {
            router.replace(safeNext);
          });
      }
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
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-blue-800 px-4 text-xs font-bold text-white hover:bg-blue-900"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to sign in
            </Link>
          </>
        ) : (
          <>
            <Loader2 className="w-8 h-8 mx-auto animate-spin text-blue-700 dark:text-blue-400" />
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
