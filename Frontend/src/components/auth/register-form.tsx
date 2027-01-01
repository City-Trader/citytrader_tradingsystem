'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { LoaderCircle, MailCheck } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { AuthCardLayout } from '@/components/auth/auth-card-layout';
import { PasswordInput } from '@/components/auth/password-input';
import { PasswordRequirements } from '@/components/auth/password-requirements';
import { TurnstileWidget } from '@/components/auth/turnstile-widget';
import { HintBanner } from '@/components/ui/state-views';
import {
  getAuthErrorMessage,
  validateEmail,
  validateFullName,
  validateStrongPassword,
} from '@/lib/auth-validation';
import { getTurnstileSiteKey } from '@/lib/env';

interface FieldErrors {
  fullName?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
}

export function RegisterForm() {
  const { register } = useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const turnstileRequired = Boolean(getTurnstileSiteKey());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);

    const errors: FieldErrors = {
      fullName: validateFullName(fullName) ?? undefined,
      email: validateEmail(email) ?? undefined,
      password: validateStrongPassword(password) ?? undefined,
      confirmPassword:
        confirmPassword !== password ? 'Passwords do not match.' : undefined,
    };

    if (errors.fullName || errors.email || errors.password || errors.confirmPassword) {
      setFieldErrors(errors);
      return;
    }

    if (turnstileRequired && !turnstileToken) {
      setFormError('Please complete the security verification check before creating your account.');
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const res = await register({ fullName, email, password, turnstileToken });
      setPassword('');
      setConfirmPassword('');
      setRegisteredEmail(res.user.email);
    } catch (err) {
      setFormError(getAuthErrorMessage(err, 'Unable to create account.'));
      if (turnstileRequired) {
        setTurnstileReset((n) => n + 1);
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (registeredEmail) {
    return (
      <AuthCardLayout
        title="Verify your email"
        subtitle="Your City Trader account was created. Confirm your email address before continuing."
        footer={
          <Link
            href="/login"
            className="font-medium no-underline hover:underline"
            style={{ color: 'var(--lav)' }}
          >
            Back to sign in
          </Link>
        }
      >
        <div className="flex flex-col gap-4">
          <HintBanner icon={<MailCheck size={17} />}>
            We sent a single-use verification link to <strong>{registeredEmail}</strong>. Check
            your inbox or paste the token on the verification page.
          </HintBanner>

          <Link
            href={`/verify-email?email=${encodeURIComponent(registeredEmail)}`}
            className="ct-btn ct-btn-accent h-[44px] w-full"
          >
            Open email verification
          </Link>
        </div>
      </AuthCardLayout>
    );
  }

  return (
    <AuthCardLayout
      title="Create account"
      subtitle="Register for City Trader. Standard accounts require email verification — no IB verification required."
      footer={
        <span>
          Already have an account?{' '}
          <Link
            href="/login"
            className="font-medium no-underline hover:underline"
            style={{ color: 'var(--lav)' }}
          >
            Sign in
          </Link>
        </span>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {formError ? <HintBanner tone="danger">{formError}</HintBanner> : null}

        <div className="flex flex-col gap-2">
          <label
            htmlFor="register-full-name"
            className="text-[0.88rem] font-medium"
            style={{ color: 'var(--label)' }}
          >
            Full name
          </label>
          <input
            id="register-full-name"
            name="fullName"
            type="text"
            required
            disabled={submitting}
            autoComplete="name"
            maxLength={120}
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              if (fieldErrors.fullName) setFieldErrors((p) => ({ ...p, fullName: undefined }));
            }}
            placeholder="Your full name"
            aria-invalid={fieldErrors.fullName ? 'true' : undefined}
            aria-describedby={fieldErrors.fullName ? 'register-full-name-error' : undefined}
            className="min-h-[42px] w-full rounded-[8px] border px-3 py-2 text-[0.92rem]"
            style={{
              background: 'var(--raised)',
              borderColor: fieldErrors.fullName ? 'var(--red)' : 'var(--border)',
              color: 'var(--text)',
            }}
          />
          {fieldErrors.fullName ? (
            <p
              id="register-full-name-error"
              role="alert"
              className="m-0 text-[0.8rem]"
              style={{ color: 'var(--red)' }}
            >
              {fieldErrors.fullName}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <label
            htmlFor="register-email"
            className="text-[0.88rem] font-medium"
            style={{ color: 'var(--label)' }}
          >
            Email
          </label>
          <input
            id="register-email"
            name="email"
            type="email"
            required
            disabled={submitting}
            autoComplete="email"
            maxLength={255}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: undefined }));
            }}
            placeholder="you@example.com"
            aria-invalid={fieldErrors.email ? 'true' : undefined}
            aria-describedby={fieldErrors.email ? 'register-email-error' : undefined}
            className="min-h-[42px] w-full rounded-[8px] border px-3 py-2 text-[0.92rem]"
            style={{
              background: 'var(--raised)',
              borderColor: fieldErrors.email ? 'var(--red)' : 'var(--border)',
              color: 'var(--text)',
            }}
          />
          {fieldErrors.email ? (
            <p
              id="register-email-error"
              role="alert"
              className="m-0 text-[0.8rem]"
              style={{ color: 'var(--red)' }}
            >
              {fieldErrors.email}
            </p>
          ) : null}
        </div>

        <PasswordInput
          id="register-password"
          name="password"
          label="Password"
          value={password}
          onChange={(val) => {
            setPassword(val);
            if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: undefined }));
          }}
          autoComplete="new-password"
          placeholder="Create a strong password"
          disabled={submitting}
          error={fieldErrors.password}
          describedBy="register-password-rules"
        />

        <PasswordRequirements id="register-password-rules" password={password} />

        <PasswordInput
          id="register-confirm-password"
          name="confirmPassword"
          label="Confirm password"
          value={confirmPassword}
          onChange={(val) => {
            setConfirmPassword(val);
            if (fieldErrors.confirmPassword) {
              setFieldErrors((p) => ({ ...p, confirmPassword: undefined }));
            }
          }}
          autoComplete="new-password"
          placeholder="Re-enter your password"
          disabled={submitting}
          error={fieldErrors.confirmPassword}
        />

        <TurnstileWidget
          action="register"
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
              <span>Creating account…</span>
            </>
          ) : (
            'Create account'
          )}
        </button>
      </form>
    </AuthCardLayout>
  );
}
