import { apiFetch, buildQueryString } from '@/lib/api';
import { GOLD_SYMBOL } from '@/lib/constants';
import type {
  AccountExposureDto,
  AccountHistoryItemDto,
  AccountPositionsResponseDto,
  ApiEnvelope,
  BrokerAccountDto,
  ConnectAccountPayload,
  DisconnectAccountResponse,
  PaginationMeta,
  TradingSafetyStatusDto,
} from '@/types/domain';

export async function fetchAccountProvidersStatus(
  signal?: AbortSignal,
): Promise<TradingSafetyStatusDto> {
  const res = await apiFetch<ApiEnvelope<TradingSafetyStatusDto>>(
    '/accounts/providers/status',
    { method: 'GET', signal },
  );
  return res.data;
}

export async function fetchAccounts(signal?: AbortSignal): Promise<BrokerAccountDto[]> {
  const res = await apiFetch<ApiEnvelope<BrokerAccountDto[]>>('/accounts', {
    method: 'GET',
    signal,
  });
  return res.data;
}

export async function fetchAccountById(
  accountId: string,
  signal?: AbortSignal,
): Promise<BrokerAccountDto> {
  const res = await apiFetch<ApiEnvelope<BrokerAccountDto>>(
    `/accounts/${encodeURIComponent(accountId)}`,
    { method: 'GET', signal },
  );
  return res.data;
}

export async function connectAccount(
  payload: ConnectAccountPayload,
  signal?: AbortSignal,
): Promise<BrokerAccountDto> {
  // Safety guard: never permit live account types or demo bulk-execution opt-in from this UI.
  const safePayload: ConnectAccountPayload = {
    ...payload,
    accountType: payload.accountType === 'CENT_DEMO' ? 'CENT_DEMO' : 'DEMO',
    enableDemoSimulation: false,
  };
  const res = await apiFetch<ApiEnvelope<BrokerAccountDto>>('/accounts/connect', {
    method: 'POST',
    body: JSON.stringify(safePayload),
    signal,
  });
  return res.data;
}

export async function syncAccount(
  accountId: string,
  signal?: AbortSignal,
): Promise<BrokerAccountDto> {
  const res = await apiFetch<ApiEnvelope<BrokerAccountDto>>(
    `/accounts/${encodeURIComponent(accountId)}/sync`,
    { method: 'POST', signal },
  );
  return res.data;
}

export async function disconnectAccount(
  accountId: string,
  signal?: AbortSignal,
): Promise<DisconnectAccountResponse> {
  const res = await apiFetch<ApiEnvelope<DisconnectAccountResponse>>(
    `/accounts/${encodeURIComponent(accountId)}`,
    { method: 'DELETE', signal },
  );
  return res.data;
}

export async function fetchAccountPositions(
  accountId: string,
  options?: { refresh?: boolean; side?: 'BUY' | 'SELL'; signal?: AbortSignal },
): Promise<AccountPositionsResponseDto> {
  // Always request XAUUSD-scoped positions from backend; adapters also re-filter defensively.
  const qs = buildQueryString({
    symbol: GOLD_SYMBOL,
    refresh: options?.refresh,
    side: options?.side,
  });
  const res = await apiFetch<ApiEnvelope<AccountPositionsResponseDto>>(
    `/accounts/${encodeURIComponent(accountId)}/positions${qs}`,
    { method: 'GET', signal: options?.signal },
  );
  return res.data;
}

export async function fetchAccountExposure(
  accountId: string,
  options?: { refresh?: boolean; signal?: AbortSignal },
): Promise<AccountExposureDto> {
  const qs = buildQueryString({ refresh: options?.refresh });
  const res = await apiFetch<ApiEnvelope<AccountExposureDto>>(
    `/accounts/${encodeURIComponent(accountId)}/exposure${qs}`,
    { method: 'GET', signal: options?.signal },
  );
  return res.data;
}

/**
 * Typed wrapper matching GET /accounts/{id}/history.
 * IMPORTANT: Backend GetHistoryQueryDto currently accepts ONLY `page` and `limit`
 * (no server-side `symbol` filter). Do NOT render unfiltered account-wide results
 * as XAUUSD-only history until the backend supports server-side `?symbol=XAUUSD`.
 */
export async function fetchAccountHistory(
  accountId: string,
  options?: { page?: number; limit?: number; signal?: AbortSignal },
): Promise<{ items: AccountHistoryItemDto[]; meta?: PaginationMeta }> {
  const qs = buildQueryString({
    page: options?.page ?? 1,
    limit: options?.limit ?? 20,
  });
  const res = await apiFetch<ApiEnvelope<AccountHistoryItemDto[], PaginationMeta>>(
    `/accounts/${encodeURIComponent(accountId)}/history${qs}`,
    { method: 'GET', signal: options?.signal },
  );
  return { items: res.data, meta: res.meta };
}
