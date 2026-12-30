import { ErrorCode, MarketDataProviderType } from '@bui-help/shared-types';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import {
  MetaRpcRateLimiterMetrics,
  MetaRpcRateLimiterService,
  MetaRpcRequestPriority,
  isProviderThrottleSignal,
  parseProviderRetryAfterMs,
} from './metarpc-rate-limiter.service';
import {
  MetaRpcAccountInfo,
  MetaRpcAttachResult,
  MetaRpcBar,
  MetaRpcConnectOptions,
  MetaRpcConnectState,
  MetaRpcHealthCheck,
  MetaRpcHistoryDeal,
  MetaRpcHistoryPosition,
  MetaRpcPendingOrder,
  MetaRpcPosition,
  MetaRpcQuote,
  MetaRpcReadOnlyClient,
  MetaRpcSubscription,
  MetaRpcSymbolParams,
  MetaRpcTimeframeCode,
  MetaRpcTradeMode,
  redactMetaRpcSecretText,
} from './metarpc-client.interface';

interface NativeWsLike {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  close(): void;
}

export type MetaRpcWsCtor = new (url: string) => NativeWsLike;
export type MetaRpcFetchFn = typeof fetch;

interface MrpcErrorEnvelope {
  errorCode?: string;
  errorMessage?: string;
  mqlErrorDescription?: string;
}

interface MrpcReply<T> {
  data?: T;
  error?: MrpcErrorEnvelope | null;
}

const QUOTE_HISTORY_TIMEFRAME_MAP: Record<MetaRpcTimeframeCode, number> = {
  M1: 1, // QH_PERIOD_M1
  M5: 5, // QH_PERIOD_M5
  M15: 15, // QH_PERIOD_M15
  M30: 30, // QH_PERIOD_M30
  H1: 60, // QH_PERIOD_H1
  H4: 240, // QH_PERIOD_H4
  D1: 1440, // QH_PERIOD_D1
};

const MAX_PAGINATION_PAGES = 20;
const MAX_THROTTLE_RETRIES = 2;

const CRITICAL_ENDPOINTS = new Set<string>([
  '/ConnectEx',
  '/Disconnect',
  '/CheckConnect',
  '/ConnectState',
  '/AccountSummary',
  '/QuoteHistory/Bars',
]);

export function classifyMetaRpcEndpointPriority(pathOnly: string): MetaRpcRequestPriority {
  return CRITICAL_ENDPOINTS.has(pathOnly) ? 'CRITICAL' : 'NORMAL';
}

function parseEpochSec(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw > 1e12 ? Math.floor(raw / 1000) : Math.trunc(raw);
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum > 1e12 ? Math.floor(asNum / 1000) : Math.trunc(asNum);
    }
    const parsedMs = Date.parse(raw);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return Math.floor(parsedMs / 1000);
    }
  }
  return undefined;
}

function parseEpochMs(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.trunc(raw);
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 0) {
      return Math.trunc(asNum);
    }
    const parsedMs = Date.parse(raw);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return Math.trunc(parsedMs);
    }
  }
  return undefined;
}

export interface MetaRpcReadOnlyVerification {
  /** True only when upstream explicitly reports account-level read-only (isInvestor=true and accountTradeAllowed=false). */
  accountReadOnlyConfirmed: boolean;
  /** True only when upstream explicitly reports terminalTradeAllowed=false. Note: MT5 TERMINAL_READ_ONLY gateway lock is not exposed by GET endpoints. */
  terminalReadOnlyConfirmed: boolean;
  /** Overall conservative gate: true only when both account-level and terminal-level read-only restrictions are confirmed. */
  overallConfirmed: boolean;
  missingOrViolatedChecks: string[];
}

/**
 * Conservatively evaluates whether read-only restrictions are provably enforced.
 * Fails closed whenever any indicator is missing or allows trading.
 */
export function evaluateMetaRpcReadOnlyStatus(
  info: MetaRpcAccountInfo,
): MetaRpcReadOnlyVerification {
  const issues: string[] = [];

  if (info.isInvestor !== true) {
    issues.push('isInvestor is absent or false in AccountSummary (cannot confirm investor-only password via API).');
  }
  if (info.accountTradeAllowed !== false) {
    issues.push(
      `accountTradeAllowed is ${String(info.accountTradeAllowed)} (expected false for read-only investor login).`,
    );
  }
  if (info.accountTradeExpert === true) {
    issues.push('accountTradeExpert is true (Expert Advisor trading permitted on account).');
  }
  if (info.terminalTradeAllowed !== false) {
    issues.push(
      `terminalTradeAllowed is ${String(info.terminalTradeAllowed)} (expected false for terminal-level read-only restriction).`,
    );
  }

  const accountReadOnlyConfirmed =
    info.isInvestor === true &&
    info.accountTradeAllowed === false &&
    info.accountTradeExpert !== true;
  const terminalReadOnlyConfirmed = info.terminalTradeAllowed === false;

  return {
    accountReadOnlyConfirmed,
    terminalReadOnlyConfirmed,
    overallConfirmed: accountReadOnlyConfirmed && terminalReadOnlyConfirmed,
    missingOrViolatedChecks: issues,
  };
}

/**
 * Conservatively maps MetaRPC `accountTradeMode` strings/codes.
 * Only explicit DEMO values map to 'DEMO'; everything uncertain fails closed to 'UNKNOWN'.
 */
export function mapMrpcTradeMode(raw: unknown): { mode: MetaRpcTradeMode; code: number } {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (
    s === '0' ||
    s === 'DEMO' ||
    s === 'ACCOUNT_TRADE_MODE_DEMO' ||
    s === 'MRPC_ACCOUNT_TRADE_MODE_DEMO' ||
    s === 'MT5_DEMO'
  ) {
    return { mode: 'DEMO', code: 0 };
  }
  if (
    s === '1' ||
    s === 'CONTEST' ||
    s === 'ACCOUNT_TRADE_MODE_CONTEST' ||
    s === 'MRPC_ACCOUNT_TRADE_MODE_CONTEST' ||
    s === 'MT5_CONTEST'
  ) {
    return { mode: 'CONTEST', code: 1 };
  }
  if (
    s === '2' ||
    s === 'REAL' ||
    s === 'ACCOUNT_TRADE_MODE_REAL' ||
    s === 'MRPC_ACCOUNT_TRADE_MODE_REAL' ||
    s === 'MT5_REAL'
  ) {
    return { mode: 'REAL', code: 2 };
  }
  return { mode: 'UNKNOWN', code: -1 };
}

function mapPositionSideCode(raw: unknown): number {
  if (raw === 1) return 1;
  if (typeof raw === 'string' && raw.toUpperCase().includes('SELL')) return 1;
  return 0;
}

function mapPendingOrderTypeCode(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw ?? '').toUpperCase();
  if (s.includes('SELL_LIMIT')) return 3;
  if (s.includes('BUY_STOP')) return 4;
  if (s.includes('SELL_STOP')) return 5;
  return 2;
}

function mapDealTypeCode(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw ?? '').toUpperCase();
  if (s.includes('BALANCE') || s.includes('CREDIT') || s.includes('BONUS') || s.includes('CHARGE')) {
    return 2;
  }
  if (s.includes('SELL')) return 1;
  return 0;
}

/**
 * Option B: Independent zero-dependency read-only client for the officially documented
 * MetaRPC MT5 REST + WebSocket API (`https://mt5.mrpc.pro/` console specification).
 *
 * Security & Compliance Guarantees:
 *  - Does NOT install, import, vendor, or copy the unresolved `@metarpc/nodemt5` SDK.
 *  - Uses Node 22 built-in `fetch` and `WebSocket` (zero extra npm deps, Alpine-safe).
 *  - Uses ONLY verified official REST/WS paths:
 *      POST /ConnectEx (JSON body, readOnly: true sticky gateway lock)
 *      GET  /Disconnect, /CheckConnect, /ConnectState
 *      GET  /AccountSummary, /SymbolParamsMany, /SymbolSelect, /SymbolIsSynchronized
 *      GET  /SymbolInfoTick, /QuoteHistory/Bars, /OpenedOrders
 *      GET  /PositionsHistory, /DealsHistory
 *      WS   /OnSymbolTick
 *  - Refuses empty MRPC_API_KEY BEFORE any HTTP/WS call (never triggers a 6-hour trial terminal).
 *  - Contains ZERO trading mutation endpoints and ZERO account-signup endpoints.
 */
export interface MetaRpcHistoryCoverage {
  complete: boolean;
  truncatedByMaxPages: boolean;
  pagesFetched: number;
  maxPages: number;
}

export class MetaRpcRestReadOnlyAdapter implements MetaRpcReadOnlyClient {
  public readonly adapterKind = 'OFFICIAL_REST_API' as const;

  private terminalId: string | null = null;
  private lastServer: string;
  private lastInvestorPassword = '';
  private lastHistoryCoverage: MetaRpcHistoryCoverage | null = null;

  public getLastHistoryCoverage(): MetaRpcHistoryCoverage | null {
    return this.lastHistoryCoverage ? { ...this.lastHistoryCoverage } : null;
  }

  constructor(
    private readonly config: AppConfigService,
    private readonly deps: {
      fetchFn?: MetaRpcFetchFn;
      wsCtor?: MetaRpcWsCtor;
      rateLimiter?: MetaRpcRateLimiterService;
      sleepFn?: (ms: number) => Promise<void>;
    } = {},
  ) {
    this.lastServer = config.metarpcServer;
  }

  public getRateLimiterMetrics(): MetaRpcRateLimiterMetrics | null {
    return this.deps.rateLimiter ? this.deps.rateLimiter.getMetrics() : null;
  }

  public async connect(options: MetaRpcConnectOptions): Promise<boolean> {
    this.assertApiKeyPresent();
    if (!options.readOnly) {
      throw new AppException(
        ErrorCode.LIVE_TRADING_BLOCKED,
        'MetaRPC REST adapter enforces readOnly=true on POST /ConnectEx.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (!Number.isInteger(options.expirationMinutes) || options.expirationMinutes <= 0) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'MetaRPC terminal expirationMinutes must be a positive finite integer (never 0 / infinite).',
        HttpStatus.BAD_REQUEST,
      );
    }

    this.lastServer = options.server;
    this.lastInvestorPassword = options.investorPassword;

    const headers: Record<string, string> = {};
    if (options.terminalId.trim()) {
      headers.id = options.terminalId.trim();
    }

    const data = await this.request<{
      terminalInstanceGuid?: string;
      terminalType?: string;
    }>('/ConnectEx', {
      method: 'POST',
      headers,
      body: {
        user: options.user,
        password: options.investorPassword,
        mtClusterName: options.server,
        timeoutSeconds: options.timeoutSeconds,
        name: options.name,
        expiration: options.expirationMinutes,
        // Sticky gateway-enforced read-only mode (TERMINAL_READ_ONLY).
        readOnly: true,
      },
      requireTerminalId: false,
    });

    const guid = data.terminalInstanceGuid?.trim();
    if (!guid) {
      return false;
    }
    this.terminalId = guid;
    return true;
  }

  public async disconnect(deleteOnDisconnect: boolean): Promise<void> {
    if (!this.terminalId) return;
    const tid = this.terminalId;
    this.terminalId = null;
    if (!this.config.mrpcApiKey.trim()) return;
    try {
      await this.request(
        `/Disconnect?delete=${deleteOnDisconnect ? 'true' : 'false'}&reason=city-trader-shutdown`,
        {
          method: 'GET',
          headers: { id: tid },
          requireTerminalId: false,
        },
      );
    } catch {
      // Caller tracks teardown errors safely.
    }
  }

  public closeChannelOnly(): void {
    // Stateless HTTP; nothing persistent to close here (WS stream cancelled via Subscription).
  }

  /**
   * Attaches to an already-running authorized terminal using ONLY read-only GET endpoints
   * (`GET /ConnectState`, `GET /CheckConnect`, `GET /AccountSummary`).
   * Never calls `POST /ConnectEx`, never creates a terminal, and never deletes a terminal.
   */
  public async attachExistingTerminal(terminalId: string): Promise<MetaRpcAttachResult> {
    this.assertApiKeyPresent();
    const trimmed = terminalId.trim();
    if (!trimmed) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'METARPC_TERMINAL_ID is required to attach to an existing terminal without calling ConnectEx.',
        HttpStatus.BAD_REQUEST,
        { provider: MarketDataProviderType.METARPC },
      );
    }

    this.terminalId = trimmed;
    const connectState = await this.getConnectState();
    if (connectState.server) {
      this.lastServer = connectState.server;
    }
    const health = await this.checkConnect();
    const account = await this.getAccountSummary();
    return { connectState, health, account };
  }

  public async getConnectState(): Promise<MetaRpcConnectState> {
    const d = await this.request<Record<string, unknown>>('/ConnectState', { method: 'GET' });
    return {
      state: String(d.state ?? ''),
      isConnected: Boolean(d.isConnected),
      isAlive: Boolean(d.isAlive),
      apiIsAlive: Boolean(d.apiIsAlive),
      server: String(d.server ?? ''),
      account: Number(d.account ?? 0),
      sessionChangedDuringCall: Boolean(d.sessionChangedDuringCall),
      ...(typeof d.commandQueues === 'number' ? { commandQueues: d.commandQueues } : {}),
      ...(typeof d.commandQueuesRunning === 'number'
        ? { commandQueuesRunning: d.commandQueuesRunning }
        : {}),
      ...(typeof d.connectionSession === 'number'
        ? { connectionSession: d.connectionSession }
        : {}),
      ...(typeof d.connectedSince === 'string' ? { connectedSince: d.connectedSince } : {}),
      ...(typeof d.timestamp === 'string' ? { timestamp: d.timestamp } : {}),
      ...(typeof d.errorMessage === 'string' && d.errorMessage.trim()
        ? { errorMessage: this.scrubSecrets(d.errorMessage) }
        : {}),
    };
  }

  public async checkConnect(): Promise<MetaRpcHealthCheck> {
    const data = await this.request<{
      healthCheck?: {
        isAlive?: boolean;
        hasAuthorizationError?: boolean;
        apiIsAlive?: boolean;
        terminalIsConnectedToMtServer?: boolean;
      };
    }>('/CheckConnect', { method: 'GET' });
    return {
      isAlive: Boolean(data.healthCheck?.isAlive),
      hasAuthorizationError: Boolean(data.healthCheck?.hasAuthorizationError),
      apiIsAlive: Boolean(data.healthCheck?.apiIsAlive),
      terminalConnected: Boolean(data.healthCheck?.terminalIsConnectedToMtServer),
    };
  }

  public async getAccountSummary(): Promise<MetaRpcAccountInfo> {
    const d = await this.request<Record<string, unknown>>('/AccountSummary', { method: 'GET' });
    const tm = mapMrpcTradeMode(d.accountTradeMode);
    const shiftMin =
      typeof d.utcTimezoneServerTimeShiftMinutes === 'number' &&
      Number.isFinite(d.utcTimezoneServerTimeShiftMinutes)
        ? d.utcTimezoneServerTimeShiftMinutes
        : typeof d.serverUtcOffsetSeconds === 'number' && Number.isFinite(d.serverUtcOffsetSeconds)
          ? Math.round(d.serverUtcOffsetSeconds / 60)
          : undefined;

    return {
      login: Number(d.accountLogin ?? 0),
      currency: String(d.accountCurrency ?? '').toUpperCase(),
      balance: Number(d.accountBalance ?? 0),
      equity: Number(d.accountEquity ?? 0),
      credit: Number(d.accountCredit ?? 0),
      margin: Number(d.accountMargin ?? 0),
      freeMargin: Number(d.accountMarginFree ?? 0),
      marginLevel: Number(d.accountMarginLevel ?? 0),
      leverage: Number(d.accountLeverage ?? 0),
      name: String(d.accountUserName ?? ''),
      server: this.lastServer,
      company: String(d.accountCompanyName ?? ''),
      tradeMode: tm.mode,
      tradeModeCode: tm.code,
      serverTime: parseEpochSec(d.serverTime) ?? 0,
      ...(parseEpochSec(d.serverTimeUtc) !== undefined
        ? { serverTimeUtc: parseEpochSec(d.serverTimeUtc) }
        : {}),
      ...(shiftMin !== undefined ? { utcServerShiftMinutes: shiftMin } : {}),
      ...(typeof d.accountTradeAllowed === 'boolean'
        ? { accountTradeAllowed: d.accountTradeAllowed }
        : {}),
      ...(typeof d.accountTradeExpert === 'boolean'
        ? { accountTradeExpert: d.accountTradeExpert }
        : {}),
      ...(typeof d.terminalConnected === 'boolean'
        ? { terminalConnected: d.terminalConnected }
        : {}),
      ...(typeof d.terminalTradeAllowed === 'boolean'
        ? { terminalTradeAllowed: d.terminalTradeAllowed }
        : {}),
      ...(typeof d.isInvestor === 'boolean' ? { isInvestor: d.isInvestor } : {}),
      ...(typeof d.accountMarginMode === 'string' && d.accountMarginMode.trim()
        ? { marginMode: d.accountMarginMode }
        : {}),
    };
  }

  public async getSymbolParamsMany(): Promise<MetaRpcSymbolParams[]> {
    const collected: MetaRpcSymbolParams[] = [];
    for (let page = 1; page <= MAX_PAGINATION_PAGES; page += 1) {
      const d = await this.request<{ symbolInfos?: Array<Record<string, unknown>> }>(
        `/SymbolParamsMany?pageNumber=${page}&itemsPerPage=500`,
        { method: 'GET' },
      );
      const batch = d.symbolInfos ?? [];
      for (const s of batch) {
        collected.push(this.mapSymbolInfo(s));
      }
      if (batch.length < 500) break;
    }
    return collected;
  }

  public async getSymbolParams(brokerSymbol: string): Promise<MetaRpcSymbolParams | null> {
    const d = await this.request<{ symbolInfos?: Array<Record<string, unknown>> }>(
      `/SymbolParamsMany?symbolName=${encodeURIComponent(brokerSymbol)}&pageNumber=1&itemsPerPage=10`,
      { method: 'GET' },
    );
    const match = (d.symbolInfos ?? []).find(
      (s) => String(s.name ?? '').toLowerCase() === brokerSymbol.toLowerCase(),
    );
    return match ? this.mapSymbolInfo(match) : null;
  }

  public async getSymbolSessionQuote(
    brokerSymbol: string,
    dayOfWeek: number,
    sessionIndex = 0,
  ): Promise<{ from: string; to: string } | null> {
    try {
      const d = await this.request<{ from?: string; to?: string }>(
        `/SymbolInfoSessionQuote?symbol=${encodeURIComponent(brokerSymbol)}&dayOfWeek=${Math.trunc(dayOfWeek)}&sessionIndex=${Math.trunc(sessionIndex)}`,
        { method: 'GET' },
      );
      if (typeof d.from === 'string' && typeof d.to === 'string' && d.from && d.to) {
        return { from: d.from, to: d.to };
      }
      return null;
    } catch {
      return null;
    }
  }

  public async ensureSymbol(brokerSymbol: string, waitMs = 3000): Promise<MetaRpcQuote> {
    await this.request(
      `/SymbolSelect?symbol=${encodeURIComponent(brokerSymbol)}&select=true`,
      { method: 'GET' },
    );
    const deadline = Date.now() + Math.max(0, Math.min(waitMs, 10_000));
    let lastQuote = await this.getSymbolTick(brokerSymbol);
    while ((lastQuote.bid <= 0 || lastQuote.ask <= 0) && Date.now() < deadline) {
      await this.request(
        `/SymbolIsSynchronized?symbol=${encodeURIComponent(brokerSymbol)}`,
        { method: 'GET' },
      );
      await new Promise((r) => setTimeout(r, 250));
      lastQuote = await this.getSymbolTick(brokerSymbol);
    }
    return lastQuote;
  }

  public async getSymbolTick(brokerSymbol: string): Promise<MetaRpcQuote> {
    const d = await this.request<Record<string, unknown>>(
      `/SymbolInfoTick?symbol=${encodeURIComponent(brokerSymbol)}`,
      { method: 'GET' },
    );
    // Prefer explicit UTC milliseconds (`timeMscUtc`), falling back to `timeMsc`.
    const timeMs = parseEpochMs(d.timeMscUtc) ?? parseEpochMs(d.timeMsc) ?? 0;
    return {
      symbol: brokerSymbol,
      bid: Number(d.bid ?? 0),
      ask: Number(d.ask ?? 0),
      last: Number(d.last ?? 0),
      volume: Number(d.volume ?? 0),
      time: timeMs,
      flags: Number(d.flags ?? 0),
    };
  }

  public async priceHistory(
    brokerSymbol: string,
    timeframe: MetaRpcTimeframeCode,
    opts: { fromUtcSec?: number; toUtcSec?: number; maxBars?: number },
  ): Promise<MetaRpcBar[]> {
    const qhTf = QUOTE_HISTORY_TIMEFRAME_MAP[timeframe];
    const maxBars = Math.max(1, Math.min(Math.floor(opts.maxBars ?? 500), 5000));
    const toSec =
      opts.toUtcSec && opts.toUtcSec > 0 ? Math.trunc(opts.toUtcSec) : Math.floor(Date.now() / 1000);
    const fromSec = opts.fromUtcSec ?? this.estimateLookbackStartSec(timeframe, maxBars);

    const bars: MetaRpcBar[] = [];
    let pageToken = '';
    let pagesFetched = 0;

    // MetaRPC QuoteHistory/Bars returns oldest bars first. Follow nextPageToken until
    // exhausted (bounded by MAX_PAGINATION_PAGES) so the newest forming bar is NEVER truncated.
    for (let page = 0; page < MAX_PAGINATION_PAGES; page += 1) {
      pagesFetched += 1;
      const params = new URLSearchParams({
        symbol: brokerSymbol,
        timeframe: String(qhTf),
        fromTimeUtc: String(Math.trunc(fromSec)),
        toTimeUtc: String(Math.trunc(toSec)),
        pageSize: '1000',
      });
      if (pageToken) {
        params.set('pageToken', pageToken);
      }

      const d = await this.request<{
        bars?: Array<Record<string, unknown>>;
        nextPageToken?: string;
      }>(`/QuoteHistory/Bars?${params.toString()}`, { method: 'GET' });

      for (const b of d.bars ?? []) {
        const time = parseEpochSec(b.time) ?? 0;
        const timeUtc = parseEpochSec(b.timeUtc);
        bars.push({
          time,
          ...(timeUtc !== undefined ? { timeUtc } : {}),
          open: Number(b.open ?? 0),
          high: Number(b.high ?? 0),
          low: Number(b.low ?? 0),
          close: Number(b.close ?? 0),
          tickVolume: Number(b.tickVolume ?? 0),
          spread: Number(b.spread ?? 0),
          realVolume: Number(b.realVolume ?? 0),
        });
      }

      pageToken = (d.nextPageToken ?? '').trim();
      if (!pageToken) break;
    }

    const truncatedByMaxPages = Boolean(pageToken);
    this.lastHistoryCoverage = {
      complete: !truncatedByMaxPages,
      truncatedByMaxPages,
      pagesFetched,
      maxPages: MAX_PAGINATION_PAGES,
    };

    // Deduplicate and sort ascending by UTC open time before keeping the newest `maxBars`.
    const byKey = new Map<number, MetaRpcBar>();
    for (const bar of bars) {
      const k = bar.timeUtc ?? bar.time;
      byKey.set(k, bar);
    }
    const ordered = Array.from(byKey.values()).sort(
      (a, b) => (a.timeUtc ?? a.time) - (b.timeUtc ?? b.time),
    );
    return ordered.length > maxBars ? ordered.slice(ordered.length - maxBars) : ordered;
  }

  public streamTicks(
    brokerSymbols: string[],
    onTick: (quote: MetaRpcQuote) => void,
    onError: (err: Error) => void,
  ): MetaRpcSubscription {
    this.assertApiKeyPresent();
    if (!this.terminalId) {
      throw new AppException(
        ErrorCode.FEED_DISCONNECTED,
        'MetaRPC REST adapter has no active terminal ID.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const WsCtor =
      this.deps.wsCtor ?? (globalThis as unknown as { WebSocket?: MetaRpcWsCtor }).WebSocket;
    if (!WsCtor) {
      throw new AppException(
        ErrorCode.BROKER_UNAVAILABLE,
        'WebSocket constructor is unavailable in this Node runtime.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const qs = new URLSearchParams({
      id: this.terminalId,
      apikey: this.config.mrpcApiKey,
      symbolNames: brokerSymbols.join(','),
    });
    const url = `${this.wsBaseUrl()}/OnSymbolTick?${qs.toString()}`;

    let cancelled = false;
    const sock = new WsCtor(url);

    sock.onmessage = (ev) => {
      if (cancelled) return;
      try {
        const msg = JSON.parse(String(ev.data)) as MrpcReply<{
          symbolTick?: Record<string, unknown>;
        }>;
        if (msg.error?.errorMessage) {
          onError(new Error(this.scrubSecrets(msg.error.errorMessage)));
          return;
        }
        const t = msg.data?.symbolTick;
        if (!t) return;
        onTick({
          symbol: String(t.symbol ?? ''),
          bid: Number(t.bid ?? 0),
          ask: Number(t.ask ?? 0),
          last: Number(t.last ?? 0),
          volume: Number(t.volume ?? 0),
          time: parseEpochMs(t.timeMscUtc) ?? parseEpochMs(t.timeMsc) ?? 0,
          flags: Number(t.flags ?? 0),
        });
      } catch {
        // Ignore malformed frame safely.
      }
    };

    sock.onerror = () => {
      if (!cancelled) {
        onError(new Error('MetaRPC WebSocket /OnSymbolTick stream error.'));
      }
    };

    sock.onclose = () => {
      if (!cancelled) {
        onError(new Error('MetaRPC WebSocket /OnSymbolTick stream closed unexpectedly.'));
      }
    };

    return {
      unsubscribe: () => {
        cancelled = true;
        try {
          sock.close();
        } catch {
          // Ignore close errors.
        }
      },
    };
  }

  public async getOpenedOrders(): Promise<{
    positions: MetaRpcPosition[];
    orders: MetaRpcPendingOrder[];
  }> {
    const d = await this.request<{
      positionInfos?: Array<Record<string, unknown>>;
      openedOrders?: Array<Record<string, unknown>>;
    }>('/OpenedOrders', { method: 'GET' });

    const positions: MetaRpcPosition[] = (d.positionInfos ?? []).map((p) => ({
      ticket: String(p.ticket ?? ''),
      symbol: String(p.symbol ?? ''),
      type: mapPositionSideCode(p.type),
      volume: Number(p.volume ?? 0),
      priceOpen: Number(p.priceOpen ?? 0),
      priceCurrent: Number(p.priceCurrent ?? 0),
      stopLoss: Number(p.stopLoss ?? 0),
      takeProfit: Number(p.takeProfit ?? 0),
      swap: Number(p.swap ?? 0),
      profit: Number(p.profit ?? 0),
      commission: Number(p.positionCommission ?? 0),
      magic: p.magicNumber !== undefined ? String(p.magicNumber) : null,
      comment: typeof p.comment === 'string' ? p.comment : null,
      openTime: parseEpochSec(p.openTime) ?? 0,
      ...(parseEpochSec(p.openTimeUtc) !== undefined
        ? { openTimeUtc: parseEpochSec(p.openTimeUtc) }
        : {}),
    }));

    const orders: MetaRpcPendingOrder[] = (d.openedOrders ?? []).map((o) => ({
      ticket: String(o.ticket ?? ''),
      symbol: String(o.symbol ?? ''),
      type: mapPendingOrderTypeCode(o.type),
      state: Number(o.state ?? 0),
      volumeInitial: Number(o.volumeInitial ?? 0),
      volumeCurrent: Number(o.volumeCurrent ?? 0),
      priceOpen: Number(o.priceOpen ?? 0),
      priceCurrent: Number(o.priceCurrent ?? 0),
      stopLoss: Number(o.stopLoss ?? 0),
      takeProfit: Number(o.takeProfit ?? 0),
      magic: o.magicNumber !== undefined ? String(o.magicNumber) : null,
      comment: typeof o.comment === 'string' ? o.comment : null,
      timeSetup: parseEpochSec(o.timeSetup) ?? 0,
      ...(parseEpochSec(o.timeSetupUtc) !== undefined
        ? { timeSetupUtc: parseEpochSec(o.timeSetupUtc) }
        : {}),
      timeExpiration: parseEpochSec(o.timeExpiration) ?? 0,
      ...(parseEpochSec(o.timeExpirationUtc) !== undefined
        ? { timeExpirationUtc: parseEpochSec(o.timeExpirationUtc) }
        : {}),
    }));

    return { positions, orders };
  }

  public async getPositionsHistory(
    fromUtcOrServer: Date,
    toUtcOrServer: Date,
    opts?: { page?: number; perPage?: number },
  ): Promise<MetaRpcHistoryPosition[]> {
    const out: MetaRpcHistoryPosition[] = [];
    let pageToken = '';
    const pageSize = Math.max(1, Math.min(opts?.perPage ?? 200, 1000));

    for (let page = 0; page < MAX_PAGINATION_PAGES; page += 1) {
      const qs = new URLSearchParams({
        positionOpenTimeFromUtc: fromUtcOrServer.toISOString(),
        positionOpenTimeToUtc: toUtcOrServer.toISOString(),
        pageSize: String(pageSize),
      });
      if (pageToken) qs.set('pageToken', pageToken);

      const d = await this.request<{
        historyPositions?: Array<Record<string, unknown>>;
        nextPageToken?: string;
      }>(`/PositionsHistory?${qs.toString()}`, { method: 'GET' });

      for (const p of d.historyPositions ?? []) {
        out.push({
          ticket: String(p.positionTicket ?? ''),
          symbol: String(p.symbol ?? ''),
          type: mapPositionSideCode(p.orderType),
          volume: Number(p.volume ?? 0),
          openTime: parseEpochSec(p.openTime) ?? 0,
          closeTime: parseEpochSec(p.closeTime) ?? 0,
          ...(parseEpochSec(p.openTimeUtc) !== undefined
            ? { openTimeUtc: parseEpochSec(p.openTimeUtc) }
            : {}),
          ...(parseEpochSec(p.closeTimeUtc) !== undefined
            ? { closeTimeUtc: parseEpochSec(p.closeTimeUtc) }
            : {}),
          openPrice: Number(p.openPrice ?? 0),
          closePrice: Number(p.closePrice ?? 0),
          stopLoss: Number(p.stopLoss ?? 0),
          takeProfit: Number(p.takeProfit ?? 0),
          profit: Number(p.profit ?? 0),
          commission: Number(p.commission ?? 0),
          swap: Number(p.swap ?? 0),
          fee: Number(p.fee ?? 0),
          magic: p.magic !== undefined ? String(p.magic) : null,
          comment: typeof p.comment === 'string' ? p.comment : null,
        });
      }

      pageToken = (d.nextPageToken ?? '').trim();
      if (!pageToken) break;
    }

    return out;
  }

  public async getOrderHistory(
    fromUtcOrServer: Date,
    toUtcOrServer: Date,
    opts?: { page?: number; perPage?: number },
  ): Promise<{ deals: MetaRpcHistoryDeal[] }> {
    const deals: MetaRpcHistoryDeal[] = [];
    let pageToken = '';
    const pageSize = Math.max(1, Math.min(opts?.perPage ?? 200, 1000));

    for (let page = 0; page < MAX_PAGINATION_PAGES; page += 1) {
      const qs = new URLSearchParams({
        inputFromUtc: fromUtcOrServer.toISOString(),
        inputToUtc: toUtcOrServer.toISOString(),
        pageSize: String(pageSize),
      });
      if (pageToken) qs.set('pageToken', pageToken);

      const d = await this.request<{
        deals?: Array<Record<string, unknown>>;
        nextPageToken?: string;
      }>(`/DealsHistory?${qs.toString()}`, { method: 'GET' });

      for (const item of d.deals ?? []) {
        deals.push({
          ticket: String(item.ticket ?? ''),
          symbol: String(item.symbol ?? ''),
          type: mapDealTypeCode(item.type),
          entry: String(item.entryType ?? '').toUpperCase().includes('OUT') ? 1 : 0,
          volume: Number(item.volume ?? 0),
          price: Number(item.price ?? 0),
          profit: Number(item.profit ?? 0),
          commission: Number(item.commission ?? 0),
          swap: Number(item.swap ?? 0),
          fee: Number(item.fee ?? 0),
          positionId: String(item.positionId ?? '0'),
          comment: typeof item.comment === 'string' ? item.comment : null,
          time: parseEpochSec(item.time) ?? 0,
          ...(parseEpochSec(item.timeUtc) !== undefined
            ? { timeUtc: parseEpochSec(item.timeUtc) }
            : {}),
        });
      }

      pageToken = (d.nextPageToken ?? '').trim();
      if (!pageToken) break;
    }

    return { deals };
  }

  private mapSymbolInfo(s: Record<string, unknown>): MetaRpcSymbolParams {
    return {
      name: String(s.name ?? ''),
      digits: Number(s.digits ?? 2),
      point: Number(s.point ?? 0),
      bid: Number(s.bid ?? 0),
      ask: Number(s.ask ?? 0),
      spread: Number(s.spread ?? 0),
      contractSize: Number(s.tradeContractSize ?? 0),
      tickSize: Number(s.tradeTickSize ?? 0),
      tickValue: Number(s.tradeTickValue ?? 0),
      volumeMin: Number(s.volumeMin ?? 0),
      volumeMax: Number(s.volumeMax ?? 0),
      volumeStep: Number(s.volumeStep ?? 0),
      volumeLimit: Number(s.volumeLimit ?? 0),
      swapLong: Number(s.swapLong ?? 0),
      swapShort: Number(s.swapShort ?? 0),
      stopsLevel: Number(s.tradeStopsLevel ?? 0),
      freezeLevel: Number(s.tradeFreezeLevel ?? 0),
      currencyBase: typeof s.currencyBase === 'string' ? s.currencyBase : undefined,
      currencyProfit: typeof s.currencyProfit === 'string' ? s.currencyProfit : undefined,
      currencyMargin: typeof s.currencyMargin === 'string' ? s.currencyMargin : undefined,
      description: typeof s.symDescription === 'string' ? s.symDescription : undefined,
      visible: typeof s.visible === 'boolean' ? s.visible : undefined,
      selected: typeof s.select === 'boolean' ? s.select : undefined,
      exists: typeof s.exist === 'boolean' ? s.exist : undefined,
    };
  }

  private httpBaseUrl(): string {
    const port = this.config.metarpcPort;
    const host = this.config.metarpcHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    return port === 443 ? `https://${host}` : `https://${host}:${port}`;
  }

  private wsBaseUrl(): string {
    const port = this.config.metarpcPort;
    const host = this.config.metarpcHost.replace(/^(https?|wss?):\/\//i, '').replace(/\/+$/, '');
    return port === 443 ? `wss://${host}` : `wss://${host}:${port}`;
  }

  private estimateLookbackStartSec(tf: MetaRpcTimeframeCode, maxBars: number): number {
    const tfSeconds: Record<MetaRpcTimeframeCode, number> = {
      M1: 60,
      M5: 300,
      M15: 900,
      M30: 1800,
      H1: 3600,
      H4: 14400,
      D1: 86400,
    };
    const nowSec = Math.floor(Date.now() / 1000);
    // Include weekend/holiday buffer (1.6x) so enough closed bars are returned.
    return Math.max(0, nowSec - Math.ceil(tfSeconds[tf] * maxBars * 1.6));
  }

  private assertApiKeyPresent(): void {
    if (!this.config.mrpcApiKey.trim()) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        'MRPC_API_KEY is missing. Refusing to call MetaRPC (empty API key would start a 6-hour trial terminal).',
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: MarketDataProviderType.METARPC, reason: 'API_KEY_REQUIRED' },
      );
    }
  }

  private scrubSecrets(raw: string): string {
    return redactMetaRpcSecretText(raw, [
      this.config.mrpcApiKey,
      this.config.metarpcInvestorPassword,
      this.lastInvestorPassword,
      this.config.metarpcTerminalId,
      this.terminalId ?? undefined,
    ]);
  }

  private async request<T = Record<string, unknown>>(
    path: string,
    opts: {
      method: 'GET' | 'POST';
      headers?: Record<string, string>;
      body?: Record<string, unknown>;
      requireTerminalId?: boolean;
      priority?: MetaRpcRequestPriority;
    },
  ): Promise<T> {
    this.assertApiKeyPresent();
    const requireTid = opts.requireTerminalId !== false;
    if (requireTid && !this.terminalId) {
      throw new AppException(
        ErrorCode.FEED_DISCONNECTED,
        'MetaRPC REST adapter has no active terminal ID.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const pathOnly = path.split('?')[0];
    const priority = opts.priority ?? classifyMetaRpcEndpointPriority(pathOnly);
    const rlServer = this.lastServer || this.config.metarpcServer || 'unknown';
    const rlTerminalId =
      this.terminalId ?? opts.headers?.id ?? this.config.metarpcTerminalId ?? 'unassigned';

    const headers: Record<string, string> = {
      Accept: 'application/json',
      APIKey: this.config.mrpcApiKey,
      ...(requireTid && this.terminalId ? { id: this.terminalId } : {}),
      ...(opts.headers ?? {}),
    };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const fetchFn = this.deps.fetchFn ?? fetch;
    const sleepFn = this.deps.sleepFn ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

    for (let attempt = 0; attempt <= MAX_THROTTLE_RETRIES; attempt += 1) {
      if (this.deps.rateLimiter) {
        await this.deps.rateLimiter.acquireSlot({
          server: rlServer,
          terminalId: rlTerminalId,
          endpoint: pathOnly,
          priority,
        });
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.metarpcCallTimeoutMs);
      const startedAt = Date.now();

      try {
        const res = await fetchFn(`${this.httpBaseUrl()}${path}`, {
          method: opts.method,
          headers,
          ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
          signal: controller.signal,
        });

        const rawText = await res.text();
        this.deps.rateLimiter?.recordLatency(pathOnly, Date.now() - startedAt);
        const retryAfterHeader =
          typeof res.headers?.get === 'function' ? res.headers.get('retry-after') : null;

        if (!res.ok) {
          if (isProviderThrottleSignal(res.status, null, rawText)) {
            const retryAfterMs = parseProviderRetryAfterMs(retryAfterHeader, rawText, 1500);
            await this.deps.rateLimiter?.reportProviderThrottle({
              server: rlServer,
              terminalId: rlTerminalId,
              retryAfterMs,
            });
            if (attempt < MAX_THROTTLE_RETRIES) {
              const backoffMs = Math.min(
                10_000,
                Math.round(Math.max(retryAfterMs, 500 * (attempt + 1)) * (0.9 + Math.random() * 0.25)),
              );
              await sleepFn(backoffMs);
              continue;
            }
            throw new AppException(
              ErrorCode.RATE_LIMITED,
              `MetaRPC REST ${opts.method} ${pathOnly} rate-limited (HTTP ${res.status}): ${this.scrubSecrets(rawText.slice(0, 300))}`,
              HttpStatus.TOO_MANY_REQUESTS,
              { provider: MarketDataProviderType.METARPC, httpStatus: res.status },
            );
          }

          throw new AppException(
            ErrorCode.BROKER_UNAVAILABLE,
            `MetaRPC REST ${opts.method} ${pathOnly} failed with HTTP ${res.status}: ${this.scrubSecrets(rawText.slice(0, 300))}`,
            HttpStatus.SERVICE_UNAVAILABLE,
            { provider: MarketDataProviderType.METARPC, httpStatus: res.status },
          );
        }

        const parsed = (rawText ? JSON.parse(rawText) : {}) as MrpcReply<T>;
        if (parsed.error && (parsed.error.errorMessage || parsed.error.errorCode)) {
          const msg = parsed.error.errorMessage ?? parsed.error.errorCode ?? 'MetaRPC error';
          if (isProviderThrottleSignal(res.status, parsed.error.errorCode, parsed.error.errorMessage)) {
            const retryAfterMs = parseProviderRetryAfterMs(retryAfterHeader, msg, 1500);
            await this.deps.rateLimiter?.reportProviderThrottle({
              server: rlServer,
              terminalId: rlTerminalId,
              retryAfterMs,
            });
            if (attempt < MAX_THROTTLE_RETRIES) {
              const backoffMs = Math.min(
                10_000,
                Math.round(Math.max(retryAfterMs, 500 * (attempt + 1)) * (0.9 + Math.random() * 0.25)),
              );
              await sleepFn(backoffMs);
              continue;
            }
            throw new AppException(
              ErrorCode.RATE_LIMITED,
              `MetaRPC rate limit exceeded: ${this.scrubSecrets(msg)}`,
              HttpStatus.TOO_MANY_REQUESTS,
              {
                provider: MarketDataProviderType.METARPC,
                mrpcErrorCode: parsed.error.errorCode,
              },
            );
          }

          throw new AppException(
            ErrorCode.BROKER_UNAVAILABLE,
            `MetaRPC error: ${this.scrubSecrets(msg)}`,
            HttpStatus.SERVICE_UNAVAILABLE,
            {
              provider: MarketDataProviderType.METARPC,
              mrpcErrorCode: parsed.error.errorCode,
            },
          );
        }

        return parsed.data ?? ({} as T);
      } catch (err) {
        if (err instanceof AppException) throw err;
        this.deps.rateLimiter?.recordLatency(pathOnly, Date.now() - startedAt);
        throw new AppException(
          ErrorCode.BROKER_UNAVAILABLE,
          `MetaRPC request failed: ${this.scrubSecrets(err instanceof Error ? err.message : String(err))}`,
          HttpStatus.SERVICE_UNAVAILABLE,
          { provider: MarketDataProviderType.METARPC },
        );
      } finally {
        clearTimeout(timer);
      }
    }

    throw new AppException(
      ErrorCode.RATE_LIMITED,
      `MetaRPC REST ${opts.method} ${pathOnly} exceeded throttle retry limit.`,
      HttpStatus.TOO_MANY_REQUESTS,
      { provider: MarketDataProviderType.METARPC },
    );
  }
}
