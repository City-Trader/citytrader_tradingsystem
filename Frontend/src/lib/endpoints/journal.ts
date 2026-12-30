import { apiFetch, buildQueryString } from '@/lib/api';
import type { AnalyticsOverviewView, ApiEnvelope, JournalEntryView } from '@/types/domain';

export interface DailyAnalyticsItem {
  date: string;
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  netProfit: string;
  grossProfit: string;
  grossLoss: string;
}

export async function fetchJournalEntries(
  params: {
    from?: string;
    to?: string;
    symbol?: string;
    brokerAccountId?: string;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<{ items: JournalEntryView[]; total: number }> {
  const qs = buildQueryString({
    from: params.from,
    to: params.to,
    symbol: params.symbol,
    brokerAccountId: params.brokerAccountId,
    page: params.page ?? 1,
    limit: Math.min(Math.max(params.limit ?? 100, 1), 100),
  });
  const res = await apiFetch<ApiEnvelope<JournalEntryView[], { total?: number }>>(
    `/journal/entries${qs}`,
    { method: 'GET', signal },
  );
  return {
    items: Array.isArray(res.data) ? res.data : [],
    total: res.meta?.total ?? (Array.isArray(res.data) ? res.data.length : 0),
  };
}

export async function fetchAnalyticsOverview(
  params: { from?: string; to?: string; brokerAccountId?: string; symbol?: string } = {},
  signal?: AbortSignal,
): Promise<AnalyticsOverviewView | null> {
  const qs = buildQueryString(params);
  const res = await apiFetch<ApiEnvelope<AnalyticsOverviewView | null>>(
    `/analytics/overview${qs}`,
    { method: 'GET', signal },
  );
  return res.data ?? null;
}

export async function fetchDailyAnalytics(
  params: { from?: string; to?: string; brokerAccountId?: string; symbol?: string } = {},
  signal?: AbortSignal,
): Promise<{ currency: string; items: DailyAnalyticsItem[] }> {
  const qs = buildQueryString(params);
  const res = await apiFetch<ApiEnvelope<{ currency: string; items: DailyAnalyticsItem[] }>>(
    `/analytics/daily${qs}`,
    { method: 'GET', signal },
  );
  return {
    currency: res.data?.currency ?? 'USD',
    items: Array.isArray(res.data?.items) ? res.data.items : [],
  };
}
