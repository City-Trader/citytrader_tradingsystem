'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { LoaderCircle, MailCheck } from 'lucide-react';
import { AuthCardLayout } from '@/components/auth/auth-card-layout';
import { TurnstileWidget } from '@/components/auth/turnstile-widget';
import { HintBanner } from '@/components/ui/state-views';
import {
  DEFAULT_RESEND_COOLDOWN_SEC,
  getAuthErrorMessage,
  validateEmail,
} from '@/lib/auth-validation';
import { requestPasswordReset } from '@/lib/endpoints/auth';
import { getTurnstileSiteKey } from '@/lib/env';

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const turnstileRequired = Boolean(getTurnstileSiteKey());

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = setInterval(() => {
      setCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSec]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || cooldownSec > 0) return;

    setFormError(null);
    const err = validateEmail(email);
    if (err) {
      setEmailError(err);
      return;
    }

    if (turnstileRequired && !turnstileToken) {
      setFormError('Please complete the security verification check before continuing.');
      return;
    }

    setEmailError(null);
    setSubmitting(true);
    try {
      const res = await requestPasswordReset(email, undefined, turnstileToken);
      // Always display a generic message so account existence is never revealed.
      setSubmittedMessage(
        res.message ||
          'If an account exists for that email address, a password reset link has been sent.',
      );
      setCooldownSec(DEFAULT_RESEND_COOLDOWN_SEC);
      if (turnstileRequired) {
        setTurnstileReset((n) => n + 1);
      }
    } catch (err2) {
      setFormError(getAuthErrorMessage(err2, 'Unable to process password reset request.'));
      if (turnstileRequired) {
        setTurnstileReset((n) => n + 1);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthCardLayout
      title="Forgot password"
      subtitle="Enter your email address and we will send a single-use reset link if an eligible account exists."
      footer={
        <span>
          Remembered your password?{' '}
          <Link
            href="/login"
            className="font-medium no-underline hover:underline"
            style={{ color: 'var(--lav)' }}
          >
            Back to sign in
          </Link>
        </span>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {submittedMessage ? (
          <HintBanner icon={<MailCheck size={17} />}>{submittedMessage}</HintBanner>
        ) : null}
        {formError ? <HintBanner tone="danger">{formError}</HintBanner> : null}

        <div className="flex flex-col gap-2">
          <label
            htmlFor="forgot-email"
            className="text-[0.88rem] font-medium"
            style={{ color: 'var(--label)' }}
          >
            Email
          </label>
          <input
            id="forgot-email"
            name="email"
            type="email"
            required
            disabled={submitting}
            autoComplete="email"
            maxLength={255}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (emailError) setEmailError(null);
            }}
            placeholder="you@example.com"
            aria-invalid={emailError ? 'true' : undefined}
            aria-describedby={emailError ? 'forgot-email-error' : undefined}
            className="min-h-[42px] w-full rounded-[8px] border px-3 py-2 text-[0.92rem]"
            style={{
              background: 'var(--raised)',
              borderColor: emailError ? 'var(--red)' : 'var(--border)',
              color: 'var(--text)',
            }}
          />
          {emailError ? (
            <p
              id="forgot-email-error"
              role="alert"
              className="m-0 text-[0.8rem]"
              style={{ color: 'var(--red)' }}
            >
              {emailError}
            </p>
          ) : null}
        </div>

        <TurnstileWidget
          action="forgot_password"
          resetSignal={turnstileReset}
          onToken={setTurnstileToken}
          onError={(msg) => setFormError(msg)}
        />

        <button
          type="submit"
          disabled={submitting || cooldownSec > 0 || (turnstileRequired && !turnstileToken)}
          className="ct-btn ct-btn-accent mt-1 h-[44px] w-full"
        >
          {submitting ? (
            <>
              <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
              <span>Sending…</span>
            </>
          ) : cooldownSec > 0 ? (
            `Request again in ${cooldownSec}s`
          ) : (
            'Send reset link'
          )}
        </button>

        <Link href="/reset-password" className="ct-btn h-[40px] w-full">
          I already have a reset token
        </Link>
      </form>
    </AuthCardLayout>
  );
}
