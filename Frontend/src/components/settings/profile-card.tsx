'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Check, LoaderCircle, MailWarning } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { Badge } from '@/components/ui/badge';
import { HintBanner } from '@/components/ui/state-views';
import { useToast } from '@/components/ui/toast';
import {
  COMMON_TIMEZONES,
  SUPPORTED_LOCALES,
  getAuthErrorMessage,
  validateFullName,
  validateTimezone,
} from '@/lib/auth-validation';
import { updateMyProfile } from '@/lib/endpoints/users';

interface FieldErrors {
  fullName?: string;
  timezone?: string;
}

interface ProfileDraft {
  fullName?: string;
  timezone?: string;
  preferredLocale?: string;
}

export function ProfileCard() {
  const { user, updateUserCache } = useAuth();
  const { showToast } = useToast();

  const [draft, setDraft] = useState<ProfileDraft>({});
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!user) return null;

  const fullName = draft.fullName ?? user.fullName ?? '';
  const timezone = draft.timezone ?? user.timezone ?? 'UTC';
  const preferredLocale = draft.preferredLocale ?? user.preferredLocale ?? 'en';

  const isDirty =
    fullName.trim() !== (user.fullName ?? '').trim() ||
    timezone.trim() !== (user.timezone ?? 'UTC') ||
    preferredLocale !== (user.preferredLocale ?? 'en');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !isDirty) return;
    setFormError(null);

    const errors: FieldErrors = {
      fullName: validateFullName(fullName) ?? undefined,
      timezone: validateTimezone(timezone) ?? undefined,
    };

    if (errors.fullName || errors.timezone) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSaving(true);
    try {
      const updated = await updateMyProfile({
        fullName: fullName.trim(),
        timezone: timezone.trim(),
        preferredLocale: preferredLocale.trim(),
      });
      updateUserCache(updated);
      setDraft({});
      showToast('Profile saved');
    } catch (err) {
      setFormError(getAuthErrorMessage(err, 'Unable to update profile.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="ct-card" aria-labelledby="settings-profile-heading">
      <div className="ct-card-head">
        <h2 id="settings-profile-heading">Profile</h2>
        <Badge variant={user.emailVerified ? 'buy' : 'medium'}>
          {user.emailVerified ? 'Email verified' : 'Unverified'}
        </Badge>
      </div>

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 p-[var(--inset)]">
        {!user.emailVerified ? (
          <HintBanner tone="amber" icon={<MailWarning size={17} />}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>Verify your email address to unlock account-verified features.</span>
              <Link href="/verify-email" className="ct-btn !min-h-[30px] !px-2.5 !text-[0.8rem]">
                Verify email
              </Link>
            </div>
          </HintBanner>
        ) : null}

        {formError ? <HintBanner tone="danger">{formError}</HintBanner> : null}

        <div className="flex flex-col gap-2">
          <label
            htmlFor="profile-email"
            className="text-[0.86rem] font-medium"
            style={{ color: 'var(--label)' }}
          >
            Email address
          </label>
          <input
            id="profile-email"
            type="email"
            readOnly
            value={user.email}
            className="min-h-[40px] w-full rounded-[8px] border px-3 py-2 text-[0.9rem] opacity-75"
            style={{
              background: 'var(--subtle)',
              borderColor: 'var(--border)',
              color: 'var(--text)',
            }}
          />
          <span className="text-[0.77rem]" style={{ color: 'var(--hint)' }}>
            Email address cannot be edited directly.
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <label
            htmlFor="profile-full-name"
            className="text-[0.86rem] font-medium"
            style={{ color: 'var(--label)' }}
          >
            Full name
          </label>
          <input
            id="profile-full-name"
            name="fullName"
            type="text"
            required
            maxLength={120}
            disabled={saving}
            value={fullName}
            onChange={(e) => {
              setDraft((p) => ({ ...p, fullName: e.target.value }));
              if (fieldErrors.fullName) setFieldErrors((p) => ({ ...p, fullName: undefined }));
            }}
            aria-invalid={fieldErrors.fullName ? 'true' : undefined}
            aria-describedby={fieldErrors.fullName ? 'profile-full-name-error' : undefined}
            className="min-h-[40px] w-full rounded-[8px] border px-3 py-2 text-[0.9rem]"
            style={{
              background: 'var(--raised)',
              borderColor: fieldErrors.fullName ? 'var(--red)' : 'var(--border)',
              color: 'var(--text)',
            }}
          />
          {fieldErrors.fullName ? (
            <p
              id="profile-full-name-error"
              role="alert"
              className="m-0 text-[0.8rem]"
              style={{ color: 'var(--red)' }}
            >
              {fieldErrors.fullName}
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-4 max-[640px]:grid-cols-1">
          <div className="flex flex-col gap-2">
            <label
              htmlFor="profile-timezone"
              className="text-[0.86rem] font-medium"
              style={{ color: 'var(--label)' }}
            >
              Timezone (IANA)
            </label>
            <input
              id="profile-timezone"
              name="timezone"
              type="text"
              list="ct-common-timezones"
              maxLength={64}
              disabled={saving}
              value={timezone}
              onChange={(e) => {
                setDraft((p) => ({ ...p, timezone: e.target.value }));
                if (fieldErrors.timezone) setFieldErrors((p) => ({ ...p, timezone: undefined }));
              }}
              placeholder="UTC"
              aria-invalid={fieldErrors.timezone ? 'true' : undefined}
              aria-describedby={fieldErrors.timezone ? 'profile-timezone-error' : undefined}
              className="min-h-[40px] w-full rounded-[8px] border px-3 py-2 text-[0.9rem]"
              style={{
                background: 'var(--raised)',
                borderColor: fieldErrors.timezone ? 'var(--red)' : 'var(--border)',
                color: 'var(--text)',
              }}
            />
            <datalist id="ct-common-timezones">
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz} />
              ))}
            </datalist>
            {fieldErrors.timezone ? (
              <p
                id="profile-timezone-error"
                role="alert"
                className="m-0 text-[0.8rem]"
                style={{ color: 'var(--red)' }}
              >
                {fieldErrors.timezone}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <label
              htmlFor="profile-locale"
              className="text-[0.86rem] font-medium"
              style={{ color: 'var(--label)' }}
            >
              Preferred language
            </label>
            <select
              id="profile-locale"
              name="preferredLocale"
              disabled={saving}
              value={preferredLocale}
              onChange={(e) => setDraft((p) => ({ ...p, preferredLocale: e.target.value }))}
              className="min-h-[40px] w-full rounded-[8px] border px-3 py-2 text-[0.9rem]"
              style={{
                background: 'var(--raised)',
                borderColor: 'var(--border)',
                color: 'var(--text)',
              }}
            >
              {SUPPORTED_LOCALES.map((loc) => (
                <option key={loc.value} value={loc.value}>
                  {loc.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={saving || !isDirty}
            className="ct-btn ct-btn-accent"
          >
            {saving ? (
              <>
                <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
                <span>Saving…</span>
              </>
            ) : (
              <>
                <Check size={15} aria-hidden="true" />
                <span>Save changes</span>
              </>
            )}
          </button>
        </div>
      </form>
    </section>
  );
}
