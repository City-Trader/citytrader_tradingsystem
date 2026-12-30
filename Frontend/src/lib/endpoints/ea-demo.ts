import { apiFetch } from '@/lib/api';
import type { ApiEnvelope, PendingOrderDto } from '@/types/domain';

export type EaPendingOrderType =
  | 'BUY_LIMIT'
  | 'SELL_LIMIT'
  | 'BUY_STOP'
  | 'SELL_STOP'
  | 'BUY_STOP_LIMIT'
  | 'SELL_STOP_LIMIT';

export interface EaSymbolSpecView {
  canonicalSymbol: 'XAUUSD';
  brokerSymbol: string;
  digits: number;
  point: string;
  tickSize: string;
  tickValue: string;
  minVolume: string;
  maxVolume: string;
  volumeStep: string;
  stopsLevel: number;
  freezeLevel: number;
  contractSize: string;
  tradeMode: string;
  executionMode: string;
  fillingMode: string;
  bid: string;
  ask: string;
  spreadPoints: string;
  marketOpen: boolean;
  capturedAtUtc: string;
}

export interface EaConnectionView {
  id: string;
  brokerAccountId: string;
  connectionMethod: 'SINGLETON_PROVIDER' | 'EA_BRIDGE' | 'CLOUD_DEFERRED';
  canonicalSymbol: 'XAUUSD';
  brokerSymbol: string | null;
  mt5TradeMode: 'UNKNOWN' | 'DEMO' | 'CONTEST' | 'REAL';
  demoVerifiedAt: string | null;
  connected: boolean;
  lastHeartbeatAt: string | null;
  lastSyncAt: string | null;
  terminalCompany: string | null;
  terminalBuild: string | null;
  lastBid: string | null;
  lastAsk: string | null;
  lastSpreadPoints: string | null;
  marketOpen: boolean | null;
  symbolSpec: EaSymbolSpecView | null;
  demoExecutionAuthorized: boolean;
  lastError: string | null;
  updatedAt: string;
}

export interface EaEnrollmentCreatedView {
  enrollmentId: string;
  enrollmentToken: string;
  expiresAt: string;
  demoOnly: true;
  canonicalSymbol: 'XAUUSD';
  expectedBrokerSymbol: string;
  expectedLogin: string | null;
  expectedServer: string | null;
  instructions: string;
}

export interface EaRiskLimitView {
  brokerAccountId: string;
  defaultVolume: string;
  maxVolume: string;
  maxOpenPositions: number;
  maxPendingOrders: number;
  requireStopLoss: boolean;
  requireTakeProfit: boolean;
  maxDeviationPoints: number;
  perAccountEmergencyStop: boolean;
  perAccountStopReason: string | null;
  updatedAt: string;
}

export interface EaExecutionRequestView {
  id: string;
  eaCommandId: string;
  brokerAccountId: string;
  idempotencyKey: string;
  commandType: string;
  canonicalSymbol: 'XAUUSD';
  brokerSymbol: string;
  side: 'BUY' | 'SELL' | null;
  orderType: EaPendingOrderType | null;
  volume: string | null;
  remainingVolume: string | null;
  requestedPrice: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  positionTicket: string | null;
  orderTicket: string | null;
  dealTicket: string | null;
  executionPrice: string | null;
  brokerRetcode: number | null;
  brokerMessage: string | null;
  status: string;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export async function createEaEnrollment(input: {
  label?: string;
  expectedLogin?: string;
  expectedServer?: string;
  expectedBrokerSymbol?: string;
}): Promise<EaEnrollmentCreatedView> {
  const res = await apiFetch<ApiEnvelope<EaEnrollmentCreatedView>>('/ea/enrollments', {
    method: 'POST',
    body: JSON.stringify(input),
    retryOn401: false,
  });
  return res.data;
}

export async function fetchEaConnection(
  accountId: string,
  signal?: AbortSignal,
): Promise<EaConnectionView | null> {
  const res = await apiFetch<ApiEnvelope<EaConnectionView | null>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/connection`,
    { method: 'GET', signal },
  );
  return res.data ?? null;
}

export async function fetchEaRiskLimits(
  accountId: string,
  signal?: AbortSignal,
): Promise<EaRiskLimitView> {
  const res = await apiFetch<ApiEnvelope<EaRiskLimitView>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/risk-limits`,
    { method: 'GET', signal },
  );
  return res.data;
}

export async function updateEaRiskLimits(
  accountId: string,
  patch: Partial<EaRiskLimitView>,
): Promise<EaRiskLimitView> {
  const res = await apiFetch<ApiEnvelope<EaRiskLimitView>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/risk-limits`,
    { method: 'PUT', body: JSON.stringify(patch) },
  );
  return res.data;
}

export async function fetchEaPendingOrders(
  accountId: string,
  signal?: AbortSignal,
): Promise<PendingOrderDto[]> {
  const res = await apiFetch<ApiEnvelope<PendingOrderDto[]>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/pending-orders`,
    { method: 'GET', signal },
  );
  return res.data ?? [];
}

export async function fetchEaExecutions(
  accountId: string,
  signal?: AbortSignal,
): Promise<EaExecutionRequestView[]> {
  const res = await apiFetch<ApiEnvelope<EaExecutionRequestView[]>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/executions`,
    { method: 'GET', signal },
  );
  return res.data ?? [];
}

export async function revokeEaCredentials(accountId: string): Promise<{ revokedCount: number }> {
  const res = await apiFetch<ApiEnvelope<{ revokedCount: number }>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/revoke`,
    { method: 'POST', retryOn401: false },
  );
  return res.data;
}

export async function submitEaMarketOrder(
  accountId: string,
  payload: {
    side: 'BUY' | 'SELL';
    volume: string;
    stopLoss?: string | null;
    takeProfit?: string | null;
    idempotencyKey: string;
    confirm: true;
  },
): Promise<EaExecutionRequestView> {
  const res = await apiFetch<ApiEnvelope<EaExecutionRequestView>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/orders/market`,
    {
      method: 'POST',
      body: JSON.stringify({ symbol: 'XAUUSD', ...payload }),
      retryOn401: false,
    },
  );
  return res.data;
}

export async function submitEaPendingOrder(
  accountId: string,
  payload: {
    orderType: EaPendingOrderType;
    volume: string;
    price: string;
    stopLoss?: string | null;
    takeProfit?: string | null;
    idempotencyKey: string;
    confirm: true;
  },
): Promise<EaExecutionRequestView> {
  const res = await apiFetch<ApiEnvelope<EaExecutionRequestView>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/orders/pending`,
    {
      method: 'POST',
      body: JSON.stringify({ symbol: 'XAUUSD', ...payload }),
      retryOn401: false,
    },
  );
  return res.data;
}

export async function modifyEaPosition(
  accountId: string,
  ticket: string,
  payload: { stopLoss?: string | null; takeProfit?: string | null; idempotencyKey: string; confirm: true },
): Promise<EaExecutionRequestView> {
  const res = await apiFetch<ApiEnvelope<EaExecutionRequestView>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/positions/${encodeURIComponent(ticket)}/modify`,
    { method: 'POST', body: JSON.stringify(payload), retryOn401: false },
  );
  return res.data;
}

export async function closeEaPosition(
  accountId: string,
  ticket: string,
  partialVolume: string | null,
  idempotencyKey: string,
): Promise<EaExecutionRequestView> {
  const suffix = partialVolume ? 'partial-close' : 'close';
  const res = await apiFetch<ApiEnvelope<EaExecutionRequestView>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/positions/${encodeURIComponent(ticket)}/${suffix}`,
    {
      method: 'POST',
      body: JSON.stringify({
        ...(partialVolume ? { volume: partialVolume } : {}),
        idempotencyKey,
        confirm: true,
      }),
      retryOn401: false,
    },
  );
  return res.data;
}

export async function cancelEaPendingOrder(
  accountId: string,
  ticket: string,
  idempotencyKey: string,
): Promise<EaExecutionRequestView> {
  const res = await apiFetch<ApiEnvelope<EaExecutionRequestView>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/orders/pending/${encodeURIComponent(ticket)}/cancel`,
    { method: 'POST', body: JSON.stringify({ idempotencyKey, confirm: true }), retryOn401: false },
  );
  return res.data;
}

export async function reconcileEaExecution(
  accountId: string,
  requestId: string,
): Promise<EaExecutionRequestView> {
  const res = await apiFetch<ApiEnvelope<EaExecutionRequestView>>(
    `/ea/accounts/${encodeURIComponent(accountId)}/executions/${encodeURIComponent(requestId)}/reconcile`,
    { method: 'POST', retryOn401: false },
  );
  return res.data;
}
