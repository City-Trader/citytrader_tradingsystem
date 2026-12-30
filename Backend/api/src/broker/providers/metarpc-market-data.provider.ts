import {
  ConnectionState,
  ErrorCode,
  MarketDataProviderType,
  OhlcCandle,
  ProviderCapabilities,
  SymbolSpecDto,
  Timeframe,
  TradingSessionConfig,
} from '@bui-help/shared-types';
import { RawTickInput, getBucketCloseTimeMsc } from '@bui-help/trading-core';
import { HttpStatus, Logger } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import {
  MetaRpcOperationalMetrics,
  MetricsService,
} from '../../common/metrics/metrics.service';
import { AppConfigService } from '../../config/app-config.service';
import { CacheAndEventBus } from '../../redis/event-bus.interface';
import {
  ConnectionListener,
  MarketDataProvider,
  ProviderHealth,
  TickListener,
} from '../interfaces/market-data-provider.interface';
import {
  assertDemoReadOnlyAccount,
  assertTerminalCreationAllowed,
  deriveDeterministicTerminalGuid,
} from '../metarpc/metarpc-account-guard.util';
import {
  MetaRpcAccountInfo,
  MetaRpcReadOnlyClient,
  MetaRpcSubscription,
  MetaRpcTimeframeCode,
  redactMetaRpcSecretText,
} from '../metarpc/metarpc-client.interface';
import { MetaRpcRateLimiterMetrics } from '../metarpc/metarpc-rate-limiter.service';
import {
  SymbolCacheMetrics,
  SymbolSpecCache,
  hashSymbolCacheTerminalScope,
} from '../metarpc/metarpc-symbol-cache.util';
import {
  BrokerConfirmedQuoteSession,
  buildMetaRpcTradingSession,
  mapMetaRpcSymbolSpec,
  resolveBrokerSymbol,
  resolveCanonicalSymbol,
  validateMetaRpcQuote,
} from '../metarpc/metarpc-symbol.mapper';
import {
  MetaRpcTerminalLockService,
  TerminalLockHandle,
} from '../metarpc/metarpc-terminal-lock.service';
import { normalizeMetaRpcUtcSec } from '../metarpc/metarpc-time.util';

export function computeReconnectDelayWithJitter(
  attempt: number,
  maxMs: number,
  randomFn: () => number = Math.random,
): number {
  const safeAttempt = Math.max(1, Math.trunc(attempt));
  const safeMax = Math.max(1000, Math.trunc(maxMs));
  const base = Math.min(safeMax, 1000 * Math.pow(2, Math.min(safeAttempt - 1, 8)));
  const jitterFactor = 0.8 + randomFn() * 0.4; // +/- 20% jitter
  return Math.max(250, Math.min(safeMax, Math.round(base * jitterFactor)));
}

/**
 * Shared server-level read-only MetaRPC market data provider (Phase 6.1).
 *
 * Honesty & Safety Guarantees:
 *  - isSimulated is ALWAYS false (real DEMO broker data or truthfully UNCONFIGURED/DISCONNECTED/STALE).
 *  - Never silently falls back to MOCK data.
 *  - Never creates duplicate terminals (distributed lock + deterministic UUID v5 + creation gate).
 *  - Rejects REAL, CONTEST, and UNKNOWN account classifications immediately on connect.
 *  - Never exposes or invokes order placement, modification, closing, or demo signup RPCs.
 *  - Refuses to fabricate DST-ambiguous historical bar timestamps.
 */
export class MetaRpcMarketDataProvider implements MarketDataProvider {
  public readonly providerType = MarketDataProviderType.METARPC;
  public readonly isSimulated = false;
  public readonly capabilities: ProviderCapabilities = {
    realtimeTicks: true,
    historicalCandles: true,
    symbolSpecs: true,
    tradingSessions: true,
    ibApiVerification: false,
    liveTrading: false,
  };

  private readonly logger = new Logger(MetaRpcMarketDataProvider.name);
  private readonly tickListeners = new Set<TickListener>();
  private readonly connectionListeners = new Set<ConnectionListener>();
  private readonly subscribedSymbols = new Set<string>();
  private readonly cachedSpecs = new Map<string, SymbolSpecDto>();
  private readonly cachedBrokerSessions = new Map<string, BrokerConfirmedQuoteSession | null>();
  private readonly symbolCache: SymbolSpecCache;

  private state: ConnectionState;
  private connected = false;
  private hasConnectedOnce = false;
  private ownsTerminal = false;
  private resolvedBrokerServer: string;
  private activeTerminalId: string | null = null;
  private cachedScopeServer: string | null = null;
  private cachedScopeHash: string | null = null;
  private lastAccountInfo: MetaRpcAccountInfo | null = null;
  private lastMessage: string;
  private lastFreshTickMs: number | null = null;

  private activeSubscription: MetaRpcSubscription | null = null;
  private lockHandle: TerminalLockHandle | null = null;
  private lockRenewTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private stopping = false;

  constructor(
    private readonly config: AppConfigService,
    private readonly client: MetaRpcReadOnlyClient,
    private readonly lockService: MetaRpcTerminalLockService,
    bus?: CacheAndEventBus,
    private readonly metrics?: MetricsService,
  ) {
    this.resolvedBrokerServer = config.metarpcServer || config.marketBrokerServer;
    this.symbolCache = new SymbolSpecCache(config.metarpcSymbolCacheTtlSec, bus);
    if (!config.metarpcConfigured || client.adapterKind === 'UNAVAILABLE_LICENSE_GATE') {
      this.state = ConnectionState.UNCONFIGURED;
      this.lastMessage =
        client.adapterKind === 'UNAVAILABLE_LICENSE_GATE'
          ? 'MetaRPC SDK unavailable: awaiting upstream LICENSE review and owner approval.'
          : 'MetaRPC provider is not configured. Set METARPC_ENABLED=true, MRPC_API_KEY, METARPC_SERVER, METARPC_LOGIN, and METARPC_INVESTOR_PASSWORD.';
    } else {
      this.state = ConnectionState.DISCONNECTED;
      this.lastMessage = 'MetaRPC provider configured (not connected yet).';
    }
  }

  public get brokerServer(): string {
    return this.resolvedBrokerServer;
  }

  public async connect(): Promise<void> {
    this.stopping = false;
    this.assertReadyToConnect();

    const gate = assertTerminalCreationAllowed({
      configuredTerminalId: this.config.metarpcTerminalId,
      allowTerminalCreation: this.config.metarpcAllowTerminalCreation,
    });
    const terminalId =
      gate.terminalId ||
      deriveDeterministicTerminalGuid(this.config.metarpcServer, this.config.metarpcLogin);

    const lockKey = MetaRpcTerminalLockService.buildLockKey(this.config.metarpcServer, terminalId);
    const lock = await this.lockService.acquire(lockKey, this.config.metarpcLockTtlSec);
    if (!lock) {
      this.state = ConnectionState.DISCONNECTED;
      this.lastMessage = 'MetaRPC terminal lock is already held by another instance; refusing duplicate connection.';
      throw new AppException(
        ErrorCode.BROKER_UNAVAILABLE,
        this.lastMessage,
        HttpStatus.CONFLICT,
        { provider: this.providerType, reason: 'DUPLICATE_TERMINAL_LOCKED' },
      );
    }

    this.lockHandle = lock;
    this.ownsTerminal = !gate.reusingConfiguredTerminal;
    this.state = ConnectionState.CONNECTING;
    this.lastMessage = `Connecting READ-ONLY to MetaRPC DEMO terminal (${this.config.metarpcServer})...`;

    try {
      const numericLogin = Number(this.config.metarpcLogin);
      if (!Number.isInteger(numericLogin) || numericLogin <= 0) {
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          'METARPC_LOGIN must be a positive integer demo account number.',
          HttpStatus.BAD_REQUEST,
          { provider: this.providerType },
        );
      }

      let info: MetaRpcAccountInfo;
      if (gate.reusingConfiguredTerminal && typeof this.client.attachExistingTerminal === 'function') {
        const attached = await this.client.attachExistingTerminal(terminalId);
        if (
          !attached.connectState.isConnected ||
          !attached.connectState.isAlive ||
          !attached.connectState.apiIsAlive ||
          !attached.health.isAlive ||
          attached.health.hasAuthorizationError ||
          !attached.health.terminalConnected
        ) {
          throw new AppException(
            ErrorCode.BROKER_UNAVAILABLE,
            'Existing MetaRPC terminal failed read-only health/connect verification (ConnectEx was NOT called).',
            HttpStatus.SERVICE_UNAVAILABLE,
            { provider: this.providerType },
          );
        }
        info = attached.account;
      } else {
        const ok = await this.client.connect({
          user: numericLogin,
          investorPassword: this.config.metarpcInvestorPassword,
          server: this.config.metarpcServer,
          host: this.config.metarpcHost,
          port: this.config.metarpcPort,
          timeoutSeconds: Math.max(1, Math.ceil(this.config.metarpcCallTimeoutMs / 1000)),
          name: 'city-trader-shared-demo-readonly',
          terminalId,
          expirationMinutes: this.config.metarpcTerminalExpirationMin,
          readOnly: true,
        });

        if (!ok) {
          throw new AppException(
            ErrorCode.BROKER_UNAVAILABLE,
            'MetaRPC connect() returned false.',
            HttpStatus.SERVICE_UNAVAILABLE,
            { provider: this.providerType },
          );
        }

        info = await this.client.getAccountSummary();
      }
      assertDemoReadOnlyAccount(info, {
        login: this.config.metarpcLogin,
        server: this.config.metarpcServer,
        demoOnly: this.config.metarpcDemoOnly,
        readOnly: this.config.metarpcReadOnly,
      });

      this.lastAccountInfo = info;
      this.resolvedBrokerServer = info.server;
      const newScopeHash = hashSymbolCacheTerminalScope(info.server, terminalId);
      if (
        (this.cachedScopeServer !== null && this.cachedScopeServer !== info.server) ||
        (this.cachedScopeHash !== null && this.cachedScopeHash !== newScopeHash)
      ) {
        await this.symbolCache.invalidateScope({
          provider: this.providerType,
          brokerServer: this.cachedScopeServer ?? undefined,
          terminalScopeHash: this.cachedScopeHash ?? undefined,
        });
        this.cachedSpecs.clear();
        this.cachedBrokerSessions.clear();
      }
      this.activeTerminalId = terminalId;
      this.cachedScopeServer = info.server;
      this.cachedScopeHash = newScopeHash;
      this.connected = true;
      this.reconnectAttempts = 0;
      this.pushOperationalMetrics();

      const wasReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;

      // Never claim LIVE until a validated fresh tick arrives!
      this.state = this.lastFreshTickMs === null ? ConnectionState.CONNECTING : ConnectionState.DELAYED;
      this.lastMessage = `Connected READ-ONLY to MetaRPC DEMO (${info.server}); awaiting fresh quote.`;

      this.startLockRenewal();
      this.emitConnection({ connected: true, reconnected: wasReconnect, reason: this.lastMessage });

      if (this.subscribedSymbols.size > 0) {
        this.openTickStream();
      }
    } catch (err) {
      // Never send GET /Disconnect to a preconfigured shared terminal on failed attach/check.
      if (this.ownsTerminal) {
        await this.safeTeardownClient(false);
      } else {
        this.client.closeChannelOnly();
      }
      this.ownsTerminal = false;
      await this.releaseLock();
      this.connected = false;
      this.state = ConnectionState.DISCONNECTED;
      this.lastMessage = this.sanitizeError(err);
      this.emitConnection({ connected: false, reason: this.lastMessage });
      if (err instanceof AppException) throw err;
      throw new AppException(
        ErrorCode.BROKER_UNAVAILABLE,
        this.lastMessage,
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: this.providerType },
      );
    }
  }

  public async disconnect(): Promise<void> {
    if (
      this.stopping &&
      !this.connected &&
      !this.lockHandle &&
      !this.activeSubscription &&
      !this.reconnectTimer
    ) {
      return;
    }

    this.stopping = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopLockRenewal();
    this.cancelStream();

    // Only terminate cloud terminals explicitly created/owned by this process.
    // Preconfigured shared METARPC_TERMINAL_ID pods stay alive across restarts/redeploys.
    const shouldDelete =
      this.ownsTerminal &&
      this.config.metarpcDeleteOnDisconnect &&
      !this.config.metarpcTerminalId.trim();
    if (this.ownsTerminal) {
      await this.safeTeardownClient(shouldDelete);
    } else {
      this.client.closeChannelOnly();
    }
    this.ownsTerminal = false;
    await this.releaseLock();

    const wasConnected = this.connected;
    this.connected = false;
    this.state = this.config.metarpcConfigured
      ? ConnectionState.DISCONNECTED
      : ConnectionState.UNCONFIGURED;
    this.lastMessage = 'MetaRPC provider disconnected.';
    if (wasConnected) {
      this.emitConnection({ connected: false, reason: this.lastMessage });
    }
  }

  public getSymbolCacheMetrics(): SymbolCacheMetrics {
    return this.symbolCache.getMetrics();
  }

  public getOperationalMetrics(): Partial<MetaRpcOperationalMetrics> {
    const cache = this.symbolCache.getMetrics();
    const rl = this.getClientRateLimiterMetrics();
    return {
      symbolCacheHits: cache.hits,
      symbolCacheMisses: cache.misses,
      symbolCacheInFlightCoalesced: cache.inFlightCoalesced,
      symbolCacheStaleServes: cache.staleServes,
      symbolCacheLastRefreshAtMs: cache.lastRefreshAtMs,
      ...(rl
        ? {
            requestsPerMinute: rl.requestsPerMinute,
            requestsByEndpoint: rl.requestsByEndpoint,
            rateLimitRejectionsLocal: rl.rateLimitRejectionsLocal,
            rateLimitRejectionsProvider: rl.rateLimitRejectionsProvider,
            rateLimitRejectionsRedis: rl.rateLimitRejectionsRedis,
            pendingQueueSize: rl.pendingQueueSize,
            lastLatencyMs: rl.lastLatencyMs,
            avgLatencyMs: rl.avgLatencyMs,
          }
        : {}),
    };
  }

  public getHealth(): ProviderHealth {
    this.pushOperationalMetrics();
    const effectiveState = this.computeEffectiveConnectionState();
    return {
      connected: this.connected,
      isSimulated: false,
      provider: this.providerType,
      brokerServer: this.resolvedBrokerServer,
      capabilities: this.capabilities,
      message: this.lastMessage,
      connectionState: effectiveState,
    };
  }

  public async getSymbols(): Promise<SymbolSpecDto[]> {
    this.assertReadyToConnect();
    this.assertConnected();
    const symbolMap = this.config.metarpcSymbolMap;
    const enabledSymbols = this.config.enabledSymbols;
    const results: SymbolSpecDto[] = [];

    // Query enabled symbols directly by exact broker name first so brokers with >5,000
    // instruments (e.g. MetaQuotes-Demo: 13,040 symbols) never miss XAUUSD past page 10.
    if (enabledSymbols.length > 0) {
      for (const canonicalRaw of enabledSymbols) {
        const canonical = canonicalRaw.trim().toUpperCase();
        if (!canonical) continue;
        const spec = await this.getSymbol(canonical);
        if (spec) {
          results.push(spec);
        }
      }
      return results;
    }

    const all = await this.client.getSymbolParamsMany();
    for (const p of all) {
      const canonical = resolveCanonicalSymbol(p.name, symbolMap);
      const spec = mapMetaRpcSymbolSpec(p, canonical, this.resolvedBrokerServer);
      const identity = this.buildSymbolCacheIdentity(canonical);
      const cached = await this.symbolCache.put(identity, spec);
      if (cached) {
        this.cachedSpecs.set(canonical, spec);
      }
      results.push({ ...spec, isStaleSpec: false });
    }
    this.pushOperationalMetrics();
    return results;
  }

  public async getSymbol(canonicalSymbol: string): Promise<SymbolSpecDto | null> {
    this.assertReadyToConnect();
    this.assertConnected();
    const canonical = canonicalSymbol.trim().toUpperCase();
    const brokerSymbol = resolveBrokerSymbol(canonical, this.config.metarpcSymbolMap);
    const identity = this.buildSymbolCacheIdentity(canonical);

    const spec = await this.symbolCache.getOrFetch(identity, async () => {
      const params = await this.client.getSymbolParams(brokerSymbol);
      if (!params) {
        return null;
      }
      const brokerSession = await this.resolveBrokerQuoteSession(brokerSymbol);
      return mapMetaRpcSymbolSpec(params, canonical, this.resolvedBrokerServer, brokerSession);
    });

    if (spec && !spec.isStaleSpec) {
      this.cachedSpecs.set(canonical, spec);
    }
    this.pushOperationalMetrics();
    return spec;
  }

  public async getTradingSession(canonicalSymbol: string): Promise<TradingSessionConfig | null> {
    const spec = await this.getSymbol(canonicalSymbol);
    return spec?.tradingSessions ?? null;
  }

  public async getHistoricalCandles(
    canonicalSymbol: string,
    timeframe: Timeframe,
    limit: number,
  ): Promise<OhlcCandle[]> {
    this.assertReadyToConnect();
    this.assertConnected();
    const canonical = canonicalSymbol.trim().toUpperCase();
    const brokerSymbol = resolveBrokerSymbol(canonical, this.config.metarpcSymbolMap);
    const safeLimit = Math.max(1, Math.min(Math.floor(limit), 2000));
    const bars = await this.client.priceHistory(
      brokerSymbol,
      timeframe as MetaRpcTimeframeCode,
      { maxBars: safeLimit },
    );

    const deduped = new Map<number, OhlcCandle>();
    for (const b of bars) {
      // Validate OHLC sanity before ingesting.
      if (
        !Number.isFinite(b.open) ||
        !Number.isFinite(b.high) ||
        !Number.isFinite(b.low) ||
        !Number.isFinite(b.close) ||
        b.open <= 0 ||
        b.high <= 0 ||
        b.low <= 0 ||
        b.close <= 0 ||
        b.high < Math.max(b.open, b.close) ||
        b.low > Math.min(b.open, b.close)
      ) {
        this.logger.warn(
          { symbol: canonical, timeframe },
          'Skipped MetaRPC historical bar with invalid OHLC bounds.',
        );
        continue;
      }

      // DST safety: prefer explicit timeUtc; refuse fabricating timestamps across unknown historical DST.
      const ts = normalizeMetaRpcUtcSec({
        explicitUtcSec: b.timeUtc,
        serverLocalSec: b.time,
        utcServerShiftMinutes: this.lastAccountInfo?.utcServerShiftMinutes,
      });
      if (!ts.ok || ts.utcSec === undefined) {
        this.logger.warn(
          { symbol: canonical, timeframe, reason: ts.reason },
          'Skipped MetaRPC historical bar without verified UTC timestamp (DST safety).',
        );
        continue;
      }

      // Determine bar finality truthfully from UTC close boundary instead of assuming
      // the latest in-progress broker candle is already closed.
      const session =
        this.cachedSpecs.get(canonical)?.tradingSessions ??
        buildMetaRpcTradingSession(this.resolvedBrokerServer);
      const nowMs = Date.now();
      const bucketCloseMs = getBucketCloseTimeMsc(ts.utcSec * 1000, timeframe, session);

      // Deduplicate by UTC open time (later entry for identical bar overwrites cleanly).
      deduped.set(ts.utcSec, {
        time: ts.utcSec,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.tickVolume,
        isClosed: nowMs >= bucketCloseMs,
      });
    }

    return Array.from(deduped.values()).sort((a, b) => a.time - b.time);
  }

  private async resolveBrokerQuoteSession(
    brokerSymbol: string,
  ): Promise<BrokerConfirmedQuoteSession | null> {
    if (this.cachedBrokerSessions.has(brokerSymbol)) {
      return this.cachedBrokerSessions.get(brokerSymbol) ?? null;
    }
    if (typeof this.client.getSymbolSessionQuote !== 'function') {
      return null;
    }
    // Monday (dayOfWeek=1), session 0 captures standard weekday broker quote hours.
    const raw = await this.client.getSymbolSessionQuote(brokerSymbol, 1, 0);
    const resolved: BrokerConfirmedQuoteSession | null = raw
      ? {
          from: raw.from,
          to: raw.to,
          ...(this.lastAccountInfo?.utcServerShiftMinutes !== undefined
            ? { utcServerShiftMinutes: this.lastAccountInfo.utcServerShiftMinutes }
            : {}),
        }
      : null;
    this.cachedBrokerSessions.set(brokerSymbol, resolved);
    return resolved;
  }

  public async getLatestQuote(canonicalSymbol: string): Promise<RawTickInput | null> {
    this.assertReadyToConnect();
    this.assertConnected();
    const canonical = canonicalSymbol.trim().toUpperCase();
    const brokerSymbol = resolveBrokerSymbol(canonical, this.config.metarpcSymbolMap);
    const q = await this.client.ensureSymbol(brokerSymbol, 3000);
    return this.acceptQuote(q, canonical, brokerSymbol);
  }

  public async subscribeTicks(canonicalSymbols: string[]): Promise<void> {
    let changed = false;
    for (const sym of canonicalSymbols) {
      const norm = sym.trim().toUpperCase();
      if (!this.subscribedSymbols.has(norm)) {
        this.subscribedSymbols.add(norm);
        changed = true;
      }
    }
    if (changed && this.connected && !this.stopping) {
      this.openTickStream();
    }
  }

  public async unsubscribeTicks(canonicalSymbols: string[]): Promise<void> {
    let changed = false;
    for (const sym of canonicalSymbols) {
      if (this.subscribedSymbols.delete(sym.trim().toUpperCase())) {
        changed = true;
      }
    }
    if (changed) {
      if (this.subscribedSymbols.size === 0) {
        this.cancelStream();
      } else if (this.connected && !this.stopping) {
        this.openTickStream();
      }
    }
  }

  public onTick(listener: TickListener): () => void {
    this.tickListeners.add(listener);
    return () => this.tickListeners.delete(listener);
  }

  public onConnectionChange(listener: ConnectionListener): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  private openTickStream(): void {
    this.cancelStream();
    if (this.subscribedSymbols.size === 0 || !this.connected || this.stopping) {
      return;
    }

    const symbolMap = this.config.metarpcSymbolMap;
    const brokerSymbols = Array.from(this.subscribedSymbols).map((c) =>
      resolveBrokerSymbol(c, symbolMap),
    );

    this.activeSubscription = this.client.streamTicks(
      brokerSymbols,
      (quote) => {
        const canonical = resolveCanonicalSymbol(quote.symbol, symbolMap);
        const expectedBroker = resolveBrokerSymbol(canonical, symbolMap);
        const raw = this.acceptQuote(quote, canonical, expectedBroker);
        if (!raw) return;
        for (const listener of this.tickListeners) {
          listener(raw);
        }
      },
      (err) => {
        if (this.stopping) return;
        this.connected = false;
        this.state = ConnectionState.DISCONNECTED;
        this.lastMessage = `MetaRPC stream error: ${this.sanitizeError(err)}`;
        this.emitConnection({ connected: false, reason: this.lastMessage });
        this.scheduleReconnect();
      },
    );
  }

  private acceptQuote(
    quote: { symbol: string; bid: number; ask: number; last?: number; time: number },
    canonical: string,
    expectedBrokerSymbol: string,
  ): RawTickInput | null {
    const digits = this.cachedSpecs.get(canonical)?.digits ?? 2;
    const validation = validateMetaRpcQuote({
      quote,
      expectedBrokerSymbol,
      digits,
      delayedMs: this.config.quoteDelayedMs,
      staleMs: this.config.quoteStaleMs,
    });

    if (!validation.ok) {
      return null;
    }

    if (validation.freshness === 'FRESH') {
      this.lastFreshTickMs = validation.timeMsc;
      this.state = ConnectionState.LIVE;
      this.lastMessage = `Receiving validated non-simulated DEMO quotes (${this.resolvedBrokerServer}).`;
    } else if (validation.freshness === 'DELAYED') {
      this.state = ConnectionState.DELAYED;
    } else {
      this.state = ConnectionState.STALE;
    }

    return {
      symbol: canonical,
      bid: validation.bid,
      ask: validation.ask,
      digits,
      ...(typeof quote.last === 'number' && Number.isFinite(quote.last) && quote.last > 0
        ? { last: quote.last }
        : {}),
      time_msc: validation.timeMsc,
      source: MarketDataProviderType.METARPC,
    };
  }

  private computeEffectiveConnectionState(): ConnectionState {
    if (!this.config.metarpcConfigured || this.client.adapterKind === 'UNAVAILABLE_LICENSE_GATE') {
      return ConnectionState.UNCONFIGURED;
    }
    if (!this.connected) {
      return this.state === ConnectionState.CONNECTING
        ? ConnectionState.CONNECTING
        : ConnectionState.DISCONNECTED;
    }
    if (this.lastFreshTickMs === null) {
      return ConnectionState.CONNECTING;
    }
    const ageMs = Math.max(0, Date.now() - this.lastFreshTickMs);
    if (ageMs > this.config.quoteStaleMs) return ConnectionState.STALE;
    if (ageMs > this.config.quoteDelayedMs) return ConnectionState.DELAYED;
    return ConnectionState.LIVE;
  }

  private cancelStream(): void {
    if (this.activeSubscription) {
      try {
        this.activeSubscription.unsubscribe();
      } catch {
        // Ignore cancellation errors during teardown.
      }
      this.activeSubscription = null;
    }
  }

  private startLockRenewal(): void {
    this.stopLockRenewal();
    this.lockRenewTimer = setInterval(() => {
      if (!this.lockHandle) return;
      void this.lockService
        .renew(this.lockHandle, this.config.metarpcLockTtlSec)
        .catch(() => false)
        .then((ok) => {
          if (!ok && !this.stopping) {
            this.logger.warn('Lost MetaRPC distributed terminal lock; disconnecting safely.');
            void this.disconnect();
          }
        });
    }, this.config.metarpcLockRenewMs);
    this.lockRenewTimer.unref?.();
  }

  private stopLockRenewal(): void {
    if (this.lockRenewTimer) {
      clearInterval(this.lockRenewTimer);
      this.lockRenewTimer = null;
    }
  }

  private async releaseLock(): Promise<void> {
    if (this.lockHandle) {
      const handle = this.lockHandle;
      this.lockHandle = null;
      await this.lockService.release(handle).catch(() => undefined);
    }
  }

  private async safeTeardownClient(deleteOnDisconnect: boolean): Promise<void> {
    try {
      await this.client.disconnect(deleteOnDisconnect);
    } catch {
      try {
        this.client.closeChannelOnly();
      } catch {
        // Ignore teardown errors.
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.stopping || this.reconnectTimer) return;
    const maxAttempts = this.config.metarpcMaxReconnectAttempts ?? 10;
    if (this.reconnectAttempts >= maxAttempts) {
      this.state = ConnectionState.DISCONNECTED;
      this.lastMessage = `MetaRPC stopped reconnecting after ${maxAttempts} attempts.`;
      this.emitConnection({ connected: false, reason: this.lastMessage });
      return;
    }
    this.reconnectAttempts += 1;
    const delay = computeReconnectDelayWithJitter(
      this.reconnectAttempts,
      this.config.metarpcReconnectMaxMs,
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch(() => {
        // Tracked via state/lastMessage; next retry only if stream/caller re-enters.
      });
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private assertReadyToConnect(): void {
    if (this.client.adapterKind === 'UNAVAILABLE_LICENSE_GATE') {
      this.state = ConnectionState.UNCONFIGURED;
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        'MetaRPC official SDK (@metarpc/nodemt5) is blocked pending upstream LICENSE clarification and owner approval.',
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: this.providerType, blocker: 'SDK_LICENSE_REVIEW_REQUIRED' },
      );
    }
    if (!this.config.metarpcConfigured) {
      this.state = ConnectionState.UNCONFIGURED;
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        'MetaRPC provider is not configured. Enable METARPC_ENABLED=true and supply required server-side demo credentials.',
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: this.providerType },
      );
    }
  }

  private assertConnected(): void {
    if (!this.connected) {
      throw new AppException(
        ErrorCode.FEED_DISCONNECTED,
        'MetaRPC provider is disconnected.',
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: this.providerType },
      );
    }
  }

  private sanitizeError(err: unknown): string {
    const raw = err instanceof Error ? err.message : String(err);
    return redactMetaRpcSecretText(raw, [
      this.config.mrpcApiKey,
      this.config.metarpcInvestorPassword,
      this.config.metarpcTerminalId,
    ]);
  }

  private buildSymbolCacheIdentity(canonicalSymbol: string) {
    const brokerServer = this.resolvedBrokerServer || this.config.metarpcServer || 'unknown';
    const terminalScopeHash =
      this.cachedScopeServer === brokerServer && this.cachedScopeHash
        ? this.cachedScopeHash
        : hashSymbolCacheTerminalScope(
            brokerServer,
            this.activeTerminalId || this.config.metarpcTerminalId || this.config.metarpcLogin || 'default',
          );
    return {
      provider: this.providerType,
      brokerServer,
      terminalScopeHash,
      canonicalSymbol: canonicalSymbol.trim().toUpperCase(),
    };
  }

  private getClientRateLimiterMetrics(): MetaRpcRateLimiterMetrics | null {
    const candidate = this.client as {
      getRateLimiterMetrics?: () => MetaRpcRateLimiterMetrics | null;
    };
    return typeof candidate.getRateLimiterMetrics === 'function'
      ? candidate.getRateLimiterMetrics()
      : null;
  }

  private pushOperationalMetrics(): void {
    this.metrics?.updateMetaRpcMetrics(this.getOperationalMetrics());
  }

  private emitConnection(event: {
    connected: boolean;
    reason?: string;
    reconnected?: boolean;
  }): void {
    for (const listener of this.connectionListeners) {
      listener(event);
    }
  }
}
