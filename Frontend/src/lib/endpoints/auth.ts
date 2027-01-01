import { apiFetch } from '@/lib/api';
import type {
  ApiEnvelope,
  AuthTokenResponse,
  LogoutAllResponse,
  LogoutResponse,
  MessageResponse,
  PasswordChangedResponse,
  PasswordResetResponse,
  RegisterResponse,
  UserProfile,
  VerifyEmailResponse,
} from '@/types/domain';

export async function registerAccount(
  payload: { fullName: string; email: string; password: string; turnstileToken?: string | null },
  signal?: AbortSignal,
): Promise<RegisterResponse> {
  const res = await apiFetch<ApiEnvelope<RegisterResponse>>('/auth/register', {
    method: 'POST',
    headers: payload.turnstileToken ? { 'X-Turnstile-Token': payload.turnstileToken } : undefined,
    body: JSON.stringify({
      fullName: payload.fullName.trim(),
      email: payload.email.trim(),
      password: payload.password,
    }),
    retryOn401: false,
    signal,
  });
  return res.data;
}

export async function loginAccount(
  payload: { email: string; password: string; turnstileToken?: string | null },
  signal?: AbortSignal,
): Promise<AuthTokenResponse> {
  const res = await apiFetch<ApiEnvelope<AuthTokenResponse>>('/auth/login', {
    method: 'POST',
    headers: payload.turnstileToken ? { 'X-Turnstile-Token': payload.turnstileToken } : undefined,
    body: JSON.stringify({
      email: payload.email.trim(),
      password: payload.password,
    }),
    retryOn401: false,
    signal,
  });
  return res.data;
}

export async function fetchAuthMe(
  signal?: AbortSignal,
  options?: { retryOn401?: boolean; timeoutMs?: number },
): Promise<UserProfile> {
  const res = await apiFetch<ApiEnvelope<UserProfile>>('/auth/me', {
    method: 'GET',
    retryOn401: options?.retryOn401,
    timeoutMs: options?.timeoutMs,
    signal,
  });
  return res.data;
}

export async function logoutAccount(signal?: AbortSignal): Promise<LogoutResponse> {
  const res = await apiFetch<ApiEnvelope<LogoutResponse>>('/auth/logout', {
    method: 'POST',
    retryOn401: false,
    signal,
  });
  return res.data;
}

export async function logoutAllAccounts(signal?: AbortSignal): Promise<LogoutAllResponse> {
  const res = await apiFetch<ApiEnvelope<LogoutAllResponse>>('/auth/logout-all', {
    method: 'POST',
    retryOn401: false,
    signal,
  });
  return res.data;
}

export async function verifyEmailToken(
  token: string,
  signal?: AbortSignal,
): Promise<VerifyEmailResponse> {
  const res = await apiFetch<ApiEnvelope<VerifyEmailResponse>>('/auth/email/verify', {
    method: 'POST',
    body: JSON.stringify({ token: token.trim() }),
    retryOn401: false,
    signal,
  });
  return res.data;
}

export async function resendVerificationEmail(
  email?: string,
  signal?: AbortSignal,
): Promise<MessageResponse> {
  const res = await apiFetch<ApiEnvelope<MessageResponse>>('/auth/email/resend', {
    method: 'POST',
    body: JSON.stringify(email ? { email: email.trim() } : {}),
    retryOn401: false,
    signal,
  });
  return res.data;
}

export async function requestPasswordReset(
  email: string,
  signal?: AbortSignal,
  turnstileToken?: string | null,
): Promise<MessageResponse> {
  const res = await apiFetch<ApiEnvelope<MessageResponse>>('/auth/forgot-password', {
    method: 'POST',
    headers: turnstileToken ? { 'X-Turnstile-Token': turnstileToken } : undefined,
    body: JSON.stringify({ email: email.trim() }),
    retryOn401: false,
    signal,
  });
  return res.data;
}

export async function resetPasswordWithToken(
  payload: { token: string; newPassword: string },
  signal?: AbortSignal,
): Promise<PasswordResetResponse> {
  const res = await apiFetch<ApiEnvelope<PasswordResetResponse>>('/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({
      token: payload.token.trim(),
      newPassword: payload.newPassword,
    }),
    retryOn401: false,
    signal,
  });
  return res.data;
}

export async function changeAccountPassword(
  payload: { currentPassword: string; newPassword: string },
  signal?: AbortSignal,
): Promise<PasswordChangedResponse> {
  const res = await apiFetch<ApiEnvelope<PasswordChangedResponse>>('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
  return res.data;
}
