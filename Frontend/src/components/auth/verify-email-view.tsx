'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, LoaderCircle, Mail } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { AuthCardLayout } from '@/components/auth/auth-card-layout';
import { HintBanner } from '@/components/ui/state-views';
import {
  DEFAULT_RESEND_COOLDOWN_SEC,
  getAuthErrorMessage,
  validateEmail,
  validateToken,
} from '@/lib/auth-validation';
import { resendVerificationEmail, verifyEmailToken } from '@/lib/endpoints/auth';

type VerifyState = 'idle' | 'verifying' | 'verified' | 'error';

export function VerifyEmailView() {
  const searchParams = useSearchParams();
  const { user, refreshUser } = useAuth();

  const urlToken = searchParams.get('token')?.trim() ?? '';
  const urlEmail = searchParams.get('email')?.trim() ?? '';

  const [manualToken, setManualToken] = useState(urlToken);
  const [verifyState, setVerifyState] = useState<VerifyState>(urlToken ? 'verifying' : 'idle');
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [tokenFieldError, setTokenFieldError] = useState<string | null>(null);

  const [resendEmail, setResendEmail] = useState(urlEmail || user?.email || '');
  const [resendError, setResendError] = useState<string | null>(null);
  const [resendSuccess, setResendSuccess] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);

  // Prevent React Strict Mode double-invocation from consuming a single-use token twice.
  const autoAttemptedRef = useRef(false);

  const runVerification = useCallback(
    async (token: string) => {
      const formatErr = validateToken(token);
      if (formatErr) {
        setVerifyState('error');
        setTokenFieldError(formatErr);
        setVerifyError(formatErr);
        return;
      }

      setTokenFieldError(null);
      setVerifyError(null);
      setVerifyState('verifying');
      try {
        await verifyEmailToken(token);
        setVerifyState('verified');
        if (user) {
          await refreshUser();
        }
      } catch (err) {
        setVerifyState('error');
        setVerifyError(getAuthErrorMessage(err, 'Verification failed.'));
      }
    },
    [user, refreshUser],
  );

  useEffect(() => {
    if (!urlToken || autoAttemptedRef.current) return;
    autoAttemptedRef.current = true;
    void runVerification(urlToken);
  }, [urlToken, runVerification]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = setInterval(() => {
      setCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSec]);

  const handleManualVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyState === 'verifying') return;
    await runVerification(manualToken);
  };

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resending || cooldownSec > 0) return;
    setResendError(null);
    setResendSuccess(null);

    if (!user) {
      const emailErr = validateEmail(resendEmail);
      if (emailErr) {
        setResendError(emailErr);
        return;
      }
    }

    setResending(true);
    try {
      const res = await resendVerificationEmail(user ? undefined : resendEmail);
      setResendSuccess(
        res.message ||
          'If an eligible unverified account exists, a new verification email has been sent.',
      );
      setCooldownSec(DEFAULT_RESEND_COOLDOWN_SEC);
    } catch (err) {
      setResendError(getAuthErrorMessage(err, 'Unable to resend verification email.'));
      if (err instanceof Error && err.message.includes('VERIFICATION_COOLDOWN_ACTIVE')) {
        setCooldownSec(DEFAULT_RESEND_COOLDOWN_SEC);
      }
    } finally {
      setResending(false);
    }
  };

  if (verifyState === 'verified') {
    return (
      <AuthCardLayout
        title="Email verified"
        subtitle="Your email address has been confirmed."
      >
        <div className="flex flex-col gap-4">
          <HintBanner icon={<CheckCircle2 size={17} style={{ color: 'var(--green)' }} />}>
            You can now access email-verified features across City Trader. No IB verification is
            required for standard features.
          </HintBanner>
          <Link href={user ? '/' : '/login'} className="ct-btn ct-btn-accent h-[44px] w-full">
            {user ? 'Go to Dashboard' : 'Sign in'}
          </Link>
        </div>
      </AuthCardLayout>
    );
  }

  return (
    <AuthCardLayout
      title="Verify email"
      subtitle="Confirm your email address using the single-use link sent to your inbox, or request a new one."
      footer={
        <Link
          href={user ? '/' : '/login'}
          className="font-medium no-underline hover:underline"
          style={{ color: 'var(--lav)' }}
        >
          {user ? 'Back to Dashboard' : 'Back to sign in'}
        </Link>
      }
    >
      <div className="flex flex-col gap-5">
        {verifyState === 'verifying' ? (
          <HintBanner
            icon={<LoaderCircle size={17} className="animate-spin" style={{ color: 'var(--lav)' }} />}
          >
            Verifying your token…
          </HintBanner>
        ) : null}

        {verifyState === 'error' && verifyError ? (
          <HintBanner tone="danger">{verifyError}</HintBanner>
        ) : null}

        <form onSubmit={handleManualVerify} noValidate className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <label
              htmlFor="verify-token"
              className="text-[0.88rem] font-medium"
              style={{ color: 'var(--label)' }}
            >
              Verification token
            </label>
            <input
              id="verify-token"
              name="token"
              type="text"
              autoComplete="one-time-code"
              disabled={verifyState === 'verifying'}
              value={manualToken}
              onChange={(e) => {
                setManualToken(e.target.value);
                if (tokenFieldError) setTokenFieldError(null);
              }}
              placeholder="Paste token from verification email"
              aria-invalid={tokenFieldError ? 'true' : undefined}
              className="min-h-[42px] w-full rounded-[8px] border px-3 py-2 text-[0.9rem]"
              style={{
                background: 'var(--raised)',
                borderColor: tokenFieldError ? 'var(--red)' : 'var(--border)',
                color: 'var(--text)',
              }}
            />
          </div>

          <button
            type="submit"
            disabled={verifyState === 'verifying'}
            className="ct-btn ct-btn-accent h-[42px] w-full"
          >
            {verifyState === 'verifying' ? 'Verifying…' : 'Verify email'}
          </button>
        </form>

        <div className="border-t pt-5" style={{ borderColor: 'var(--border)' }}>
          <form onSubmit={handleResend} noValidate className="flex flex-col gap-3">
            <div className="flex items-center gap-2 text-[0.9rem] font-semibold">
              <Mail size={16} style={{ color: 'var(--lav)' }} aria-hidden="true" />
              <span>Need a new link?</span>
            </div>

            {resendSuccess ? <HintBanner>{resendSuccess}</HintBanner> : null}
            {resendError ? <HintBanner tone="danger">{resendError}</HintBanner> : null}

            {!user ? (
              <div className="flex flex-col gap-2">
                <label
                  htmlFor="resend-email"
                  className="text-[0.86rem] font-medium"
                  style={{ color: 'var(--label)' }}
                >
                  Account email
                </label>
                <input
                  id="resend-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  disabled={resending}
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="min-h-[42px] w-full rounded-[8px] border px-3 py-2 text-[0.9rem]"
                  style={{
                    background: 'var(--raised)',
                    borderColor: 'var(--border)',
                    color: 'var(--text)',
                  }}
                />
              </div>
            ) : (
              <p className="m-0 text-[0.84rem]" style={{ color: 'var(--muted)' }}>
                Send a new verification email to <strong>{user.email}</strong>.
              </p>
            )}

            <button
              type="submit"
              disabled={resending || cooldownSec > 0}
              className="ct-btn h-[40px] w-full"
            >
              {resending
                ? 'Sending…'
                : cooldownSec > 0
                  ? `Resend available in ${cooldownSec}s`
                  : 'Resend verification email'}
            </button>
          </form>
        </div>
      </div>
    </AuthCardLayout>
  );
}
