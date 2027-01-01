/**
 * Client-side validation rules mirrored verbatim from Backend/api/src/auth/dto/auth.dto.ts
 * and Backend/api/src/users/dto/update-profile.dto.ts.
 * Backend remains strictly authoritative.
 */

import { isApiError } from './api';

export const STRONG_PASSWORD_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,128}$/;

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const AUTH_ROUTES = new Set([
  '/login',
  '/register',
  '/verify-email',
  '/forgot-password',
  '/reset-password',
]);

export const DEFAULT_RESEND_COOLDOWN_SEC = 60;

export interface PasswordRuleStatus {
  id: 'length' | 'upper' | 'lower' | 'digit' | 'special';
  label: string;
  met: boolean;
}

export function getPasswordRuleStatus(password: string): PasswordRuleStatus[] {
  return [
    {
      id: 'length',
      label: '10–128 characters',
      met: password.length >= 10 && password.length <= 128,
    },
    { id: 'upper', label: 'One uppercase letter (A–Z)', met: /[A-Z]/.test(password) },
    { id: 'lower', label: 'One lowercase letter (a–z)', met: /[a-z]/.test(password) },
    { id: 'digit', label: 'One number (0–9)', met: /\d/.test(password) },
    {
      id: 'special',
      label: 'One special character',
      met: /[^A-Za-z0-9]/.test(password),
    },
  ];
}

export function validateEmail(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) return 'Email address is required.';
  if (trimmed.length > 255) return 'Email address must be 255 characters or fewer.';
  if (!EMAIL_REGEX.test(trimmed)) return 'Enter a valid email address.';
  return null;
}

export function validateFullName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 2) return 'Full name must be at least 2 characters.';
  if (trimmed.length > 120) return 'Full name must be 120 characters or fewer.';
  return null;
}

export function validateStrongPassword(password: string): string | null {
  if (!password) return 'Password is required.';
  if (!STRONG_PASSWORD_REGEX.test(password)) {
    return 'Password must be 10–128 characters and include uppercase, lowercase, number, and special character.';
  }
  return null;
}

export function validateToken(token: string): string | null {
  const trimmed = token.trim();
  if (!trimmed) return 'Verification token is required.';
  if (trimmed.length < 16 || trimmed.length > 256) {
    return 'This token format is invalid. Check the full link from your email.';
  }
  return null;
}

export function validateTimezone(tz: string): string | null {
  const trimmed = tz.trim();
  if (!trimmed) return 'Timezone is required.';
  if (trimmed.length > 64) return 'Timezone must be 64 characters or fewer.';
  try {
    Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return null;
  } catch {
    return `Invalid IANA timezone "${trimmed}".`;
  }
}

export const SUPPORTED_LOCALES = [
  { value: 'en', label: 'English (en)' },
  { value: 'km', label: 'ភាសាខ្មែរ (km)' },
] as const;

export const COMMON_TIMEZONES = [
  'UTC',
  'Asia/Phnom_Penh',
  'Asia/Bangkok',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
] as const;

/**
 * Allows only safe relative internal return paths to prevent open redirects
 * and login redirect loops.
 */
export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw) return '/';
  const value = raw.trim();
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return '/';
  }
  if (/[\u0000-\u001F\u007F]/.test(value)) {
    return '/';
  }
  // Reject schemes embedded in path (e.g. /https://...)
  const pathnameOnly = value.split(/[?#]/)[0] ?? '/';
  if (pathnameOnly.includes(':')) {
    return '/';
  }
  if (AUTH_ROUTES.has(pathnameOnly)) {
    return '/';
  }
  return value;
}

export function getAuthErrorMessage(err: unknown, fallback = 'Something went wrong.'): string {
  if (!isApiError(err)) {
    return err instanceof Error ? err.message : fallback;
  }

  switch (err.code) {
    case 'INVALID_CREDENTIALS':
      return 'Invalid email or password.';
    case 'EMAIL_ALREADY_REGISTERED':
      return 'An account with this email address is already registered.';
    case 'EMAIL_VERIFICATION_REQUIRED':
      return 'Please verify your email address before continuing.';
    case 'VERIFICATION_TOKEN_INVALID':
      return 'This link or token is invalid or has already been used.';
    case 'VERIFICATION_TOKEN_EXPIRED':
      return 'This link or token has expired. Please request a new one.';
    case 'VERIFICATION_COOLDOWN_ACTIVE':
      return 'Please wait before requesting another email.';
    case 'VERIFICATION_ATTEMPTS_EXCEEDED':
      return 'Too many attempts. Please request a new verification email.';
    case 'ACCOUNT_DISABLED':
      return 'This account has been suspended or disabled. Contact support.';
    case 'SESSION_REVOKED':
      return 'Your session was revoked or expired. Please sign in again.';
    case 'CSRF_ORIGIN_REJECTED':
      return 'Origin rejected by server CSRF policy. Check frontend/API origin configuration.';
    case 'RATE_LIMITED':
      return 'Too many requests. Please wait a moment and try again.';
    case 'FORBIDDEN':
      if (/turnstile/i.test(err.message)) {
        return 'Security verification failed or expired. Please complete the check and try again.';
      }
      return err.message.replace(/^[A-Z0-9_]+:\s*/, '') || fallback;
    case 'NETWORK_ERROR':
      return 'Cannot reach the City Trader API. Check that the backend is running.';
    case 'REQUEST_TIMEOUT':
      return 'The request timed out. Please try again.';
    case 'UNAUTHORIZED':
      return 'Your session has expired. Please sign in again.';
    default: {
      const stripped = err.message.replace(/^[A-Z0-9_]+:\s*/, '');
      return stripped || fallback;
    }
  }
}

export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua || !ua.trim()) return 'Unknown device';
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Chrome/')
      ? 'Chrome'
      : ua.includes('Firefox/')
        ? 'Firefox'
        : ua.includes('Safari/')
          ? 'Safari'
          : 'Browser';
  const os = ua.includes('Windows')
    ? 'Windows'
    : ua.includes('Mac OS')
      ? 'macOS'
      : ua.includes('Android')
        ? 'Android'
        : ua.includes('iPhone') || ua.includes('iPad')
          ? 'iOS'
          : ua.includes('Linux')
            ? 'Linux'
            : 'Unknown OS';
  return `${browser} · ${os}`;
}
