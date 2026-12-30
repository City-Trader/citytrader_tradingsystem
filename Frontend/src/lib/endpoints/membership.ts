import { apiFetch } from '@/lib/api';
import type { ApiEnvelope, MembershipView } from '@/types/domain';

export interface MembershipStatusSummary {
  status: string;
  source: string;
  telegramSyncStatus: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastSyncedAt: string | null;
  note?: string;
}

export async function fetchMyMembership(signal?: AbortSignal): Promise<MembershipView> {
  const res = await apiFetch<ApiEnvelope<MembershipView>>('/membership/me', {
    method: 'GET',
    signal,
  });
  return res.data;
}

export async function fetchMembershipStatus(
  signal?: AbortSignal,
): Promise<MembershipStatusSummary> {
  const res = await apiFetch<ApiEnvelope<MembershipStatusSummary>>('/membership/status', {
    method: 'GET',
    signal,
  });
  return res.data;
}
