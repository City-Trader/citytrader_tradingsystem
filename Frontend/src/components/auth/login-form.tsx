'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { LoaderCircle } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { AuthCardLayout } from '@/components/auth/auth-card-layout';
import { PasswordInput } from '@/components/auth/password-input';
import { TurnstileWidget } from '@/components/auth/turnstile-widget';
import { HintBanner, LoadingState } from '@/components/ui/state-views';
import {
  getAuthErrorMessage,
  sanitizeNextPath,
  validateEmail,
} from '@/lib/auth-validation';
import { getTurnstileSiteKey } from '@/lib/env';

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, status, login, sessionNotice, clearSessionNotice } = useAuth();

  const nextPath = sanitizeNextPath(searchParams.get('next'));
  const noticeParam = searchParams.get('notice');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const turnstileRequired = Boolean(getTurnstileSiteKey());

  // Redirect already-authenticated users cleanly to the safe destination.
  useEffect(() => {
    if (status === 'authenticated' && user && !submitting) {
      router.replace(nextPath);
    }
  }, [status, user, nextPath, router, submitting]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    setFormError(null);
    clearSessionNotice();

    const emailErr = validateEmail(email);
    const passwordErr = password.length === 0 ? 'Password is required.' : null;
    if (emailErr || passwordErr) {
      setFieldErrors({
        email: emailErr ?? undefined,
        password: passwordErr ?? undefined,
      });
      return;
    }

    if (turnstileRequired && !turnstileToken) {
      setFormError('Please complete the security verification check before signing in.');
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      await login(email, password, turnstileToken);
      setPassword('');
      router.replace(nextPath);
    } catch (err) {
      setFormError(getAuthErrorMessage(err, 'Unable to sign in.'));
      if (turnstileRequired) {
        setTurnstileReset((n) => n + 1);
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (status === 'initializing') {
    return (
      <AuthCardLayout
        title="Sign in"
        subtitle="Checking your existing session before continuing."
      >
        <LoadingState label="Checking session…" className="py-10" />
      </AuthCardLayout>
    );
  }

  if (status === 'authenticated' && user) {
    return (
      <AuthCardLayout title="Signed in" subtitle="Redirecting to your City Trader workspace.">
        <LoadingState label="Redirecting…" className="py-10" />
      </AuthCardLayout>
    );
  }

  const infoMessage =
    sessionNotice ??
    (noticeParam === 'password-changed'
      ? 'Password updated. Sign in with your new password.'
      : noticeParam === 'password-reset'
        ? 'Password reset complete. Sign in with your new password.'
        : noticeParam === 'sessions-revoked'
          ? 'All sessions have been signed out. Sign in again to continue.'
          : null);

  return (
    <AuthCardLayout
      title="Sign in"
      subtitle="Access your XAUUSD workspace, journal, analytics, and calendar."
      footer={
        <span>
          New to City Trader?{' '}
          <Link
            href="/register"
            className="font-medium no-underline hover:underline"
            style={{ color: 'var(--lav)' }}
          >
            Create an account
          </Link>
        </span>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {infoMessage ? <HintBanner tone="amber">{infoMessage}</HintBanner> : null}
        {formError ? <HintBanner tone="danger">{formError}</HintBanner> : null}

        <div className="flex flex-col gap-2">
          <label
            htmlFor="login-email"
            className="text-[0.88rem] font-medium"
            style={{ color: 'var(--label)' }}
          >
            Email
          </label>
          <input
            id="login-email"
            name="email"
            type="email"
            required
            disabled={submitting}
            autoComplete="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
            }}
            placeholder="you@example.com"
            aria-invalid={fieldErrors.email ? 'true' : undefined}
            aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
            className="min-h-[42px] w-full rounded-[8px] border px-3 py-2 text-[0.92rem]"
            style={{
              background: 'var(--raised)',
              borderColor: fieldErrors.email ? 'var(--red)' : 'var(--border)',
              color: 'var(--text)',
            }}
          />
          {fieldErrors.email ? (
            <p
              id="login-email-error"
              role="alert"
              className="m-0 text-[0.8rem]"
              style={{ color: 'var(--red)' }}
            >
              {fieldErrors.email}
            </p>
          ) : null}
        </div>

        <PasswordInput
          id="login-password"
          name="password"
          label="Password"
          value={password}
          onChange={(val) => {
            setPassword(val);
            if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
          }}
          autoComplete="current-password"
          placeholder="Enter your password"
          disabled={submitting}
          error={fieldErrors.password}
        />

        <div className="flex justify-end -mt-1">
          <Link
            href="/forgot-password"
            className="text-[0.84rem] font-medium no-underline hover:underline"
            style={{ color: 'var(--lav)' }}
          >
            Forgot password?
          </Link>
        </div>

        <TurnstileWidget
          action="login"
          resetSignal={turnstileReset}
          onToken={setTurnstileToken}
          onError={(msg) => setFormError(msg)}
        />

        <button
          type="submit"
          disabled={submitting || (turnstileRequired && !turnstileToken)}
          className="ct-btn ct-btn-accent mt-1 h-[44px] w-full"
        >
          {submitting ? (
            <>
              <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
              <span>Signing in…</span>
            </>
          ) : (
            'Sign in'
          )}
        </button>
      </form>
    </AuthCardLayout>
  );
}
