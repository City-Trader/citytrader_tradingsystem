'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, LoaderCircle } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { PasswordInput } from '@/components/auth/password-input';
import { PasswordRequirements } from '@/components/auth/password-requirements';
import { HintBanner } from '@/components/ui/state-views';
import { getAuthErrorMessage, validateStrongPassword } from '@/lib/auth-validation';
import { changeAccountPassword } from '@/lib/endpoints/auth';

interface FieldErrors {
  currentPassword?: string;
  newPassword?: string;
  confirmPassword?: string;
}

export function ChangePasswordCard() {
  const router = useRouter();
  const { clearSessionLocally } = useAuth();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);

    const errors: FieldErrors = {
      currentPassword: !currentPassword ? 'Current password is required.' : undefined,
      newPassword: validateStrongPassword(newPassword) ?? undefined,
      confirmPassword:
        confirmPassword !== newPassword ? 'Passwords do not match.' : undefined,
    };

    if (errors.currentPassword || errors.newPassword || errors.confirmPassword) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      await changeAccountPassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      clearSessionLocally('Password updated. Sign in with your new password.');
      router.replace('/login?notice=password-changed');
    } catch (err) {
      setFormError(getAuthErrorMessage(err, 'Unable to change password.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="ct-card" aria-labelledby="settings-password-heading">
      <div className="ct-card-head">
        <h2 id="settings-password-heading">Change password</h2>
        <KeyRound size={17} style={{ color: 'var(--muted)' }} aria-hidden="true" />
      </div>

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 p-[var(--inset)]">
        <HintBanner>
          Updating your password signs out all active devices immediately, including this session.
        </HintBanner>

        {formError ? <HintBanner tone="danger">{formError}</HintBanner> : null}

        <PasswordInput
          id="settings-current-password"
          name="currentPassword"
          label="Current password"
          value={currentPassword}
          onChange={(val) => {
            setCurrentPassword(val);
            if (fieldErrors.currentPassword) {
              setFieldErrors((p) => ({ ...p, currentPassword: undefined }));
            }
          }}
          autoComplete="current-password"
          placeholder="Enter current password"
          disabled={submitting}
          error={fieldErrors.currentPassword}
        />

        <PasswordInput
          id="settings-new-password"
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
          describedBy="settings-password-rules"
        />

        <PasswordRequirements id="settings-password-rules" password={newPassword} />

        <PasswordInput
          id="settings-confirm-password"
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
          placeholder="Re-enter new password"
          disabled={submitting}
          error={fieldErrors.confirmPassword}
        />

        <div className="flex justify-end pt-1">
          <button type="submit" disabled={submitting} className="ct-btn ct-btn-accent">
            {submitting ? (
              <>
                <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
                <span>Updating…</span>
              </>
            ) : (
              'Update password'
            )}
          </button>
        </div>
      </form>
    </section>
  );
}
