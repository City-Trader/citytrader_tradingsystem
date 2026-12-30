import { apiFetch } from '@/lib/api';
import type {
  ApiEnvelope,
  RevokeSessionResponse,
  UpdateProfileInput,
  UserProfile,
  UserSessionDto,
} from '@/types/domain';

export async function fetchMyProfile(signal?: AbortSignal): Promise<UserProfile> {
  const res = await apiFetch<ApiEnvelope<UserProfile>>('/users/me', {
    method: 'GET',
    signal,
  });
  return res.data;
}

export async function updateMyProfile(
  payload: UpdateProfileInput,
  signal?: AbortSignal,
): Promise<UserProfile> {
  const res = await apiFetch<ApiEnvelope<UserProfile>>('/users/me', {
    method: 'PATCH',
    body: JSON.stringify(payload),
    signal,
  });
  return res.data;
}

export async function fetchMySessions(signal?: AbortSignal): Promise<UserSessionDto[]> {
  const res = await apiFetch<ApiEnvelope<UserSessionDto[]>>('/users/me/sessions', {
    method: 'GET',
    signal,
  });
  return res.data;
}

export async function revokeMySession(
  sessionId: string,
  signal?: AbortSignal,
): Promise<RevokeSessionResponse> {
  const res = await apiFetch<ApiEnvelope<RevokeSessionResponse>>(
    `/users/me/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'DELETE',
      signal,
    },
  );
  return res.data;
}
