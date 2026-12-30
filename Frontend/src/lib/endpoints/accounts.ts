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

/** The API environment decides whether simulated links are allowed.
 * A production Next.js build can also be used with a development API. */
export async function fetchApiEnvironment(signal?: AbortSignal): Promise<string> {
  type Health = { status: string; environment: string };
  const response = await apiFetch<ApiEnvelope<Health> | Health>('/health', {
    method: 'GET',
    signal,
    retryOn401: false,
    timeoutMs: 8_000,
  });
  const health =
    response && typeof response === 'object' && 'data' in response ? response.data : response;
  if (
    health?.status !== 'ok' ||
    typeof health.environment !== 'string' ||
    !['production', 'staging', 'development', 'test'].includes(health.environment)
  ) {
    throw new Error('API environment unavailable.');
  }
  return health.environment;
}

export async function fetchAccountProvidersStatus(
  signal?: AbortSignal,
  options?: { retryOn401?: boolean },
): Promise<TradingSafetyStatusDto> {
  const res = await apiFetch<ApiEnvelope<TradingSafetyStatusDto>>(
    '/accounts/providers/status',
    {
      method: 'GET',
      signal,
      timeoutMs: 8_000,
      retryOn401: options?.retryOn401,
    },
  );
  const status = res.data;
  if (
    !status ||
    typeof status !== 'object' ||
    !Array.isArray(status.providers) ||
    typeof status.activeTradingAccountProvider !== 'string' ||
    !status.providers.every(
      (p) =>
        p &&
        typeof p.provider === 'string' &&
        Boolean(p.provider.trim()) &&
        typeof p.configured === 'boolean' &&
        typeof p.isSimulated === 'boolean' &&
        typeof p.supportsLiveTrading === 'boolean' &&
        typeof p.message === 'string',
    ) ||
    new Set(status.providers.map((p) => p.provider)).size !== status.providers.length
  ) {
    throw new Error('Invalid provider status.');
  }
  return status;
}

export async function fetchAccounts(signal?: AbortSignal): Promise<BrokerAccountDto[]> {
  const res = await apiFetch<ApiEnvelope<BrokerAccountDto[]>>('/accounts', {
    method: 'GET',
    timeoutMs: 12_000,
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
  // Credentials for the authorized MetaRPC terminal are managed by the server.
  if (
    (payload.accountType !== 'DEMO' && payload.accountType !== 'CENT_DEMO') ||
    (payload.provider !== 'MOCK' && payload.provider !== 'METARPC') ||
    typeof payload.accountLogin !== 'string' ||
    !payload.accountLogin.trim() ||
    (payload.currency !== undefined && payload.currency !== 'USD' && payload.currency !== 'USC')
  ) {
    throw new Error('Only supported demo accounts can be linked.');
  }
  const safePayload: ConnectAccountPayload = {
    accountLogin: payload.accountLogin.trim(),
    accountLabel: payload.accountLabel?.trim() || undefined,
    brokerServerCode: payload.brokerServerCode?.trim() || undefined,
    accountType: payload.accountType,
    currency: payload.currency,
    provider: payload.provider,
    enableDemoSimulation: false,
  };
  const res = await apiFetch<ApiEnvelope<BrokerAccountDto>>('/accounts/connect', {
    method: 'POST',
    body: JSON.stringify(safePayload),
    retryOn401: false,
    timeoutMs: 15_000,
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
