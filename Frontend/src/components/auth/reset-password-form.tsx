'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, LoaderCircle } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { AuthCardLayout } from '@/components/auth/auth-card-layout';
import { PasswordInput } from '@/components/auth/password-input';
import { PasswordRequirements } from '@/components/auth/password-requirements';
import { HintBanner } from '@/components/ui/state-views';
import {
  getAuthErrorMessage,
  validateStrongPassword,
  validateToken,
} from '@/lib/auth-validation';
import { resetPasswordWithToken } from '@/lib/endpoints/auth';

interface FieldErrors {
  token?: string;
  newPassword?: string;
  confirmPassword?: string;
}

export function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const { clearSessionLocally } = useAuth();
  const initialToken = searchParams.get('token')?.trim() ?? '';

  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);

    const errors: FieldErrors = {
      token: validateToken(token) ?? undefined,
      newPassword: validateStrongPassword(newPassword) ?? undefined,
      confirmPassword:
        confirmPassword !== newPassword ? 'Passwords do not match.' : undefined,
    };

    if (errors.token || errors.newPassword || errors.confirmPassword) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      await resetPasswordWithToken({ token, newPassword });
      setNewPassword('');
      setConfirmPassword('');
      clearSessionLocally();
      setCompleted(true);
    } catch (err) {
      setFormError(getAuthErrorMessage(err, 'Unable to reset password.'));
    } finally {
      setSubmitting(false);
    }
  };

  if (completed) {
    return (
      <AuthCardLayout
        title="Password reset"
        subtitle="Your password has been updated and all previous sessions have been signed out."
      >
        <div className="flex flex-col gap-4">
          <HintBanner icon={<CheckCircle2 size={17} style={{ color: 'var(--green)' }} />}>
            Sign in again using your new password.
          </HintBanner>
          <Link href="/login?notice=password-reset" className="ct-btn ct-btn-accent h-[44px] w-full">
            Sign in
          </Link>
        </div>
      </AuthCardLayout>
    );
  }

  return (
    <AuthCardLayout
      title="Reset password"
      subtitle="Choose a new strong password. Completing this step revokes all active sessions."
      footer={
        <span>
          Need a new token?{' '}
          <Link
            href="/forgot-password"
            className="font-medium no-underline hover:underline"
            style={{ color: 'var(--lav)' }}
          >
            Request reset link
          </Link>
        </span>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {formError ? <HintBanner tone="danger">{formError}</HintBanner> : null}

        <div className="flex flex-col gap-2">
          <label
            htmlFor="reset-token"
            className="text-[0.88rem] font-medium"
            style={{ color: 'var(--label)' }}
          >
            Reset token
          </label>
          <input
            id="reset-token"
            name="token"
            type="text"
            required
            autoComplete="one-time-code"
            disabled={submitting}
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              if (fieldErrors.token) setFieldErrors((p) => ({ ...p, token: undefined }));
            }}
            placeholder="Paste reset token from email"
            aria-invalid={fieldErrors.token ? 'true' : undefined}
            aria-describedby={fieldErrors.token ? 'reset-token-error' : undefined}
            className="min-h-[42px] w-full rounded-[8px] border px-3 py-2 text-[0.9rem]"
            style={{
              background: 'var(--raised)',
              borderColor: fieldErrors.token ? 'var(--red)' : 'var(--border)',
              color: 'var(--text)',
            }}
          />
          {fieldErrors.token ? (
            <p
              id="reset-token-error"
              role="alert"
              className="m-0 text-[0.8rem]"
              style={{ color: 'var(--red)' }}
            >
              {fieldErrors.token}
            </p>
          ) : null}
        </div>

        <PasswordInput
          id="reset-new-password"
          name="newPassword"
          label="New password"
          value={newPassword}
          onChange={(val) => {
            setNewPassword(val);
            if (fieldErrors.newPassword) {
              setFieldErrors((p) => ({ ...p, newPassword: undefined }));
            }
          }}
          autoComplete="new-password"
          placeholder="Create a new strong password"
          disabled={submitting}
          error={fieldErrors.newPassword}
          describedBy="reset-password-rules"
        />

        <PasswordRequirements id="reset-password-rules" password={newPassword} />

        <PasswordInput
          id="reset-confirm-password"
          name="confirmPassword"
          label="Confirm new password"
          value={confirmPassword}
          onChange={(val) => {
            setConfirmPassword(val);
            if (fieldErrors.confirmPassword) {
              setFieldErrors((p) => ({ ...p, confirmPassword: undefined }));
            }
          }}
          autoComplete="new-password"
          placeholder="Re-enter your new password"
          disabled={submitting}
          error={fieldErrors.confirmPassword}
        />

        <button
          type="submit"
          disabled={submitting}
          className="ct-btn ct-btn-accent mt-1 h-[44px] w-full"
        >
          {submitting ? (
            <>
              <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
              <span>Updating password…</span>
            </>
          ) : (
            'Reset password'
          )}
        </button>
      </form>
    </AuthCardLayout>
  );
}
