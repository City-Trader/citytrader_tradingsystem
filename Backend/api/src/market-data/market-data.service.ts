import {
  CandleQueryMeta,
  ConnectionState,
  MarketCandleCorrectedEvent,
  MarketCandleEvent,
  MarketQuoteEvent,
  MarketStatus,
  MarketStatusDto,
  MarketStatusEvent,
  OhlcCandle,
  QuoteSnapshotDto,
  SymbolSpecDto,
  Timeframe,
} from '@bui-help/shared-types';
import {
  DEFAULT_XAUUSD_SESSION,
  NormalizedTick,
  RawTickInput,
  TickNormalizer,
  getMarketStatus,
} from '@bui-help/trading-core';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  MARKET_DATA_PROVIDER,
  MarketDataProvider,
  ProviderConnectionEvent,
} from '../broker/interfaces/market-data-provider.interface';
import { CandlesService } from '../candles/candles.service';
import { MetaRpcOperationalMetrics, MetricsService } from '../common/metrics/metrics.service';
import { AppConfigService } from '../config/app-config.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';
import { SymbolsService } from '../symbols/symbols.service';

export const MARKET_CHANNELS = {
  quote: (symbol: string) => `market:quote:${symbol.toUpperCase()}`,
  candle: (symbol: string, timeframe: Timeframe) =>
    `market:candle:${symbol.toUpperCase()}:${timeframe}`,
  candleCorrection: (symbol: string, timeframe: Timeframe) =>
    `market:candle-corrected:${symbol.toUpperCase()}:${timeframe}`,
  status: 'market:status',
};

interface PendingReconciliationTask {
  symbol: string;
  timeframe: Timeframe;
  barTime: number;
  attempts: number;
  nextCheckAtMsc: number;
}

const RECONCILE_RETRY_DELAYS_MS = [5_000, 15_000, 45_000] as const;
const MAX_STARTUP_RETRY_ATTEMPTS = 8;
const STARTUP_RETRY_BASE_MS = 2_000;
const STARTUP_RETRY_MAX_MS = 30_000;

export function computeStartupRetryDelayMs(
  attempt: number,
  randomFn: () => number = Math.random,
): number {
  const safeAttempt = Math.max(1, Math.trunc(attempt));
  const base = Math.min(STARTUP_RETRY_MAX_MS, STARTUP_RETRY_BASE_MS * Math.pow(2, safeAttempt - 1));
  const jitter = 0.8 + randomFn() * 0.4;
  return Math.max(500, Math.min(STARTUP_RETRY_MAX_MS, Math.round(base * jitter)));
}

interface CachedQuoteEntry {
  quote: QuoteSnapshotDto;
  receivedAtMsc: number;
}

@Injectable()
export class MarketDataService implements OnModuleInit, OnModuleDestroy {
  public readonly serverEpoch = randomUUID();
  private readonly logger = new Logger(MarketDataService.name);

  private normalizer: TickNormalizer;
  private readonly symbolSpecs = new Map<string, SymbolSpecDto>();
  private readonly latestQuotes = new Map<string, CachedQuoteEntry>();
  private readonly sequences = new Map<string, number>();
  private readonly quoteSequences = new Map<string, number>();
  private readonly replayBuffers = new Map<string, MarketCandleEvent[]>();

  private providerConnected = false;
  private currentConnectionState: ConnectionState = ConnectionState.DISCONNECTED;
  private currentMarketStatus: MarketStatus = MarketStatus.CLOSED;
  private lastAcceptedMsc: number | null = null;
  private reconnectCount = 0;

  private unsubscribeTick?: () => void;
  private unsubscribeConn?: () => void;
  private monitorTimer: NodeJS.Timeout | null = null;
  private startupRetryTimer: NodeJS.Timeout | null = null;
  private startupRetryAttempt = 0;
  private startupInFlight = false;
  private isDestroyed = false;
  private isInitializing = false;
  private readonly initTickBuffer: RawTickInput[] = [];
  private readonly pendingReconciliations = new Map<string, PendingReconciliationTask>();
  private reconciliationInFlight = false;

  constructor(
    private readonly config: AppConfigService,
    @Inject(MARKET_DATA_PROVIDER) private readonly provider: MarketDataProvider,
    private readonly symbolsService: SymbolsService,
    private readonly candlesService: CandlesService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
    private readonly metrics: MetricsService,
  ) {
    this.normalizer = new TickNormalizer({
      defaultSession: DEFAULT_XAUUSD_SESSION,
      duplicateWindowSize: config.duplicateWindowSize,
      outOfOrderWindowMs: config.outOfOrderWindowMs,
      ignoreMarketHours: config.mockIgnoreMarketHours && provider.isSimulated,
    });
  }

  public async onModuleInit(): Promise<void> {
    this.isDestroyed = false;
    this.startupRetryAttempt = 0;
    this.unsubscribeConn = this.provider.onConnectionChange((evt) => {
      void this.handleConnectionChange(evt);
    });
    this.unsubscribeTick = this.provider.onTick((raw) => {
      void this.handleIncomingTick(raw);
    });

    await this.attemptProviderBootstrap();
  }

  private async attemptProviderBootstrap(): Promise<void> {
    if (this.isDestroyed || this.startupInFlight || this.providerConnected) {
      return;
    }

    this.startupInFlight = true;
    this.isInitializing = true;
    try {
      await this.provider.connect();
      this.providerConnected = this.provider.getHealth().connected;

      const specs = await this.symbolsService.listSymbols({ enabled: true });
      const sessionMap = new Map<string, SymbolSpecDto['tradingSessions']>();
      for (const spec of specs) {
        this.symbolSpecs.set(spec.canonicalSymbol, spec);
        sessionMap.set(spec.canonicalSymbol, spec.tradingSessions);
      }

      this.normalizer = new TickNormalizer({
        defaultSession: DEFAULT_XAUUSD_SESSION,
        sessionBySymbol: sessionMap,
        duplicateWindowSize: this.config.duplicateWindowSize,
        outOfOrderWindowMs: this.config.outOfOrderWindowMs,
        ignoreMarketHours: this.config.mockIgnoreMarketHours && this.provider.isSimulated,
      });

      await this.candlesService.initializeSeries(specs);

      // Seed initial quote cache from provider snapshot
      for (const spec of specs) {
        const latest = await this.provider.getLatestQuote(spec.canonicalSymbol);
        if (latest) {
          this.initTickBuffer.push(latest);
        }
      }

      await this.provider.subscribeTicks(specs.map((s) => s.canonicalSymbol));
      this.isInitializing = false;
      this.startupRetryAttempt = 0;
      this.clearStartupRetryTimer();

      // Drain any ticks received during history backfill in source-event order.
      const buffered = this.initTickBuffer
        .splice(0, this.initTickBuffer.length)
        .sort((a, b) => a.time_msc - b.time_msc);
      for (const raw of buffered) {
        await this.handleIncomingTick(raw);
      }

      this.refreshConnectionState(true);
      this.startMonitorLoop();
    } catch (error) {
      this.isInitializing = false;
      this.initTickBuffer.length = 0;
      this.providerConnected = false;
      const pState = this.provider.getHealth().connectionState;
      this.currentConnectionState =
        pState === ConnectionState.UNCONFIGURED || pState === ConnectionState.CONNECTING
          ? pState
          : ConnectionState.DISCONNECTED;
      this.logger.warn(
        {
          provider: this.provider.providerType,
          attempt: this.startupRetryAttempt,
          err: error instanceof Error ? error.message : error,
        },
        `Market data provider did not connect; feed truthfully reported as ${this.currentConnectionState}.`,
      );
      this.syncMetrics();

      if (pState !== ConnectionState.UNCONFIGURED) {
        this.scheduleStartupRetry();
      }
    } finally {
      this.startupInFlight = false;
    }
  }

  private scheduleStartupRetry(): void {
    if (this.isDestroyed || this.startupRetryTimer || this.providerConnected) {
      return;
    }
    if (this.startupRetryAttempt >= MAX_STARTUP_RETRY_ATTEMPTS) {
      this.logger.warn(
        { provider: this.provider.providerType, attempts: this.startupRetryAttempt },
        'Market data startup retry limit reached; waiting for manual recovery or restart.',
      );
      return;
    }
    this.startupRetryAttempt += 1;
    const delayMs = computeStartupRetryDelayMs(this.startupRetryAttempt);
    this.logger.log(
      {
        provider: this.provider.providerType,
        attempt: this.startupRetryAttempt,
        maxAttempts: MAX_STARTUP_RETRY_ATTEMPTS,
        delayMs,
      },
      'Scheduling market data provider startup retry.',
    );
    this.startupRetryTimer = setTimeout(() => {
      this.startupRetryTimer = null;
      void this.attemptProviderBootstrap();
    }, delayMs);
    this.startupRetryTimer.unref?.();
  }

  private clearStartupRetryTimer(): void {
    if (this.startupRetryTimer) {
      clearTimeout(this.startupRetryTimer);
      this.startupRetryTimer = null;
    }
  }

  public async onModuleDestroy(): Promise<void> {
    this.isDestroyed = true;
    this.clearStartupRetryTimer();
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
    this.unsubscribeTick?.();
    this.unsubscribeConn?.();
    await this.provider.disconnect();
  }

  public async handleIncomingTick(raw: RawTickInput): Promise<void> {
    if (this.isInitializing) {
      if (this.initTickBuffer.length < 2000) {
        this.initTickBuffer.push(raw);
      }
      return;
    }

    const normalized = this.normalizer.normalize(raw);
    if (!normalized.accepted) {
      this.syncMetrics();
      return;
    }

    const tick: NormalizedTick = normalized.tick;
    const spec = this.symbolSpecs.get(tick.symbol);
    if (!spec) {
      return;
    }

    this.lastAcceptedMsc = tick.receivedAtMsc;
    this.currentMarketStatus = tick.marketStatus;
    this.refreshConnectionState(false);

    // 1. Update quote sequence & Redis/Memory live quote cache (NO per-tick DB writes!)
    const qSeq = (this.quoteSequences.get(tick.symbol) ?? 0) + 1;
    this.quoteSequences.set(tick.symbol, qSeq);

    const quoteSnapshot: QuoteSnapshotDto = {
      ...tick.quote,
      brokerSymbol: spec.brokerSymbol,
      brokerServer: this.provider.brokerServer,
      digits: spec.digits,
      connectionState: this.currentConnectionState,
      isSimulated: this.provider.isSimulated,
      ageMs: Math.max(0, Date.now() - tick.time_msc),
      sequence: qSeq,
      ...(tick.last ? { last: Number(tick.last.toFixed(spec.digits)) } : {}),
    };

    this.latestQuotes.set(tick.symbol, {
      quote: quoteSnapshot,
      receivedAtMsc: tick.receivedAtMsc,
    });

    await this.bus.set(
      `quote:${this.provider.providerType}:${this.provider.brokerServer}:${tick.symbol}`,
      JSON.stringify(quoteSnapshot),
      60,
    );

    const quoteEvent: MarketQuoteEvent = {
      ...tick.quote,
      brokerSymbol: spec.brokerSymbol,
      brokerServer: this.provider.brokerServer,
      digits: spec.digits,
      connectionState: this.currentConnectionState,
      isSimulated: this.provider.isSimulated,
      sequence: qSeq,
    };
    await this.bus.publish(MARKET_CHANNELS.quote(tick.symbol), JSON.stringify(quoteEvent));

    // 2. Aggregate OHLC bars deterministically across timeframes
    const aggResult = this.candlesService.processTick(tick);

    for (const update of aggResult.updates) {
      const seriesKey = this.seriesKey(update.symbol, update.timeframe);
      const seq = (this.sequences.get(seriesKey) ?? 0) + 1;
      this.sequences.set(seriesKey, seq);

      const candleEvent: MarketCandleEvent = {
        symbol: update.symbol,
        timeframe: update.timeframe,
        sequence: seq,
        isClosed: update.isClosed,
        source: this.provider.providerType,
        marketStatus: tick.marketStatus,
        connectionState: this.currentConnectionState,
        isSimulated: this.provider.isSimulated,
        priceBasis: this.candlesService.getPriceBasis(),
        candle: update.candle,
      };

      this.appendReplayEvent(seriesKey, candleEvent);
      await this.bus.publish(
        MARKET_CHANNELS.candle(update.symbol, update.timeframe),
        JSON.stringify(candleEvent),
      );
    }

    // 3. Persist ONLY finalized candles asynchronously to PostgreSQL / MemoryRepository
    for (const finalized of aggResult.finalizedCandles) {
      void this.candlesService.persistFinalizedCandle(
        finalized.symbol,
        finalized.timeframe,
        finalized.candle,
        tick.time_msc,
      );
      this.schedulePostCloseReconciliation(
        finalized.symbol,
        finalized.timeframe,
        finalized.candle.time,
      );
    }

    this.syncMetrics();
  }

  public async getCandlesWithMeta(params: {
    symbol: string;
    timeframe: Timeframe;
    limit?: number;
    fromSec?: number;
    toSec?: number;
  }): Promise<{ candles: OhlcCandle[]; meta: CandleQueryMeta }> {
    const snapshot = await this.candlesService.getHistoricalSnapshot(params);
    const key = this.seriesKey(snapshot.spec.canonicalSymbol, snapshot.timeframe);
    return {
      candles: snapshot.candles,
      meta: {
        symbol: snapshot.spec.canonicalSymbol,
        brokerSymbol: snapshot.spec.brokerSymbol,
        brokerServer: snapshot.spec.brokerServer,
        timeframe: snapshot.timeframe,
        priceBasis: snapshot.priceBasis,
        source: snapshot.source,
        isSimulated: snapshot.isSimulated,
        connectionState: this.currentConnectionState,
        marketStatus: this.currentMarketStatus,
        count: snapshot.candles.length,
        cacheHit: snapshot.cacheHit,
        serverTimeMsc: Date.now(),
        lastUpdatedMsc: this.lastAcceptedMsc,
        latestSequence: this.sequences.get(key) ?? 0,
      },
    };
  }

  public async getQuotes(symbols?: string[]): Promise<QuoteSnapshotDto[]> {
    const targetSymbols =
      symbols && symbols.length > 0
        ? symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)
        : Array.from(this.symbolSpecs.keys());

    const results: QuoteSnapshotDto[] = [];
    const nowMsc = Date.now();
    for (const sym of targetSymbols) {
      const spec = await this.symbolsService.getSymbolOrThrow(sym);
      const cached = this.latestQuotes.get(spec.canonicalSymbol);
      if (cached) {
        results.push({
          ...cached.quote,
          connectionState: this.currentConnectionState,
          ageMs: Math.max(0, nowMsc - cached.quote.time_msc),
        });
        continue;
      }
      const redisRaw = await this.bus.get(
        `quote:${this.provider.providerType}:${this.provider.brokerServer}:${spec.canonicalSymbol}`,
      );
      if (redisRaw) {
        const parsed = JSON.parse(redisRaw) as QuoteSnapshotDto;
        results.push({
          ...parsed,
          connectionState: this.currentConnectionState,
          ageMs: Math.max(0, nowMsc - parsed.time_msc),
        });
      }
    }
    return results;
  }

  public getLatestQuoteSync(symbol: string): QuoteSnapshotDto | null {
    const entry = this.latestQuotes.get(symbol.toUpperCase());
    if (!entry) {
      return null;
    }
    return {
      ...entry.quote,
      connectionState: this.currentConnectionState,
      ageMs: Math.max(0, Date.now() - entry.quote.time_msc),
    };
  }

  public getReplaySince(
    symbol: string,
    timeframe: Timeframe,
    sinceSequence?: number,
    sinceCandleTime?: number,
  ): {
    latestSequence: number;
    snapshotRequired: boolean;
    events: MarketCandleEvent[];
    missedCandles: OhlcCandle[];
    latestCandle: OhlcCandle | null;
  } {
    const normalizedSymbol = symbol.toUpperCase();
    const key = this.seriesKey(normalizedSymbol, timeframe);
    const buffer = this.replayBuffers.get(key) ?? [];
    const latestSequence = this.sequences.get(key) ?? 0;
    const latestCandle = this.candlesService.getActiveCandle(normalizedSymbol, timeframe);

    if (sinceSequence === undefined) {
      return {
        latestSequence,
        snapshotRequired: false,
        events: [],
        missedCandles: [],
        latestCandle,
      };
    }

    if (sinceSequence > latestSequence) {
      // Client cursor is from a different epoch/restart
      return {
        latestSequence,
        snapshotRequired: true,
        events: [],
        missedCandles: [],
        latestCandle,
      };
    }

    if (sinceSequence === latestSequence) {
      return {
        latestSequence,
        snapshotRequired: false,
        events: [],
        missedCandles: [],
        latestCandle,
      };
    }

    const earliest = buffer[0]?.sequence;
    if (earliest === undefined || sinceSequence < earliest - 1) {
      return {
        latestSequence,
        snapshotRequired: true,
        events: [],
        missedCandles: [],
        latestCandle,
      };
    }

    const events = buffer.filter((e) => e.sequence > sinceSequence);
    const missedByTime = new Map<number, OhlcCandle>();
    for (const evt of events) {
      if (sinceCandleTime === undefined || evt.candle.time >= sinceCandleTime) {
        missedByTime.set(evt.candle.time, evt.candle);
      }
    }

    return {
      latestSequence,
      snapshotRequired: false,
      events,
      missedCandles: Array.from(missedByTime.values()).sort((a, b) => a.time - b.time),
      latestCandle,
    };
  }

  public getStatus(): MarketStatusDto {
    const stats = this.normalizer.getStats();
    const wsStats = this.metrics.getWsStats();
    const quoteAgeMs =
      this.lastAcceptedMsc === null ? null : Math.max(0, Date.now() - this.lastAcceptedMsc);
    const health = this.provider.getHealth();

    return {
      provider: this.provider.providerType,
      brokerServer: this.provider.brokerServer,
      connectionState: this.currentConnectionState,
      marketStatus: this.currentMarketStatus,
      isSimulated: this.provider.isSimulated,
      priceBasis: this.candlesService.getPriceBasis(),
      quoteAgeMs,
      avgFeedLatencyMs: stats.avgLatencyMs,
      lastFeedLatencyMs: stats.lastLatencyMs,
      p95FeedLatencyMs: stats.p95LatencyMs,
      acceptedTicks: stats.acceptedTicks,
      duplicateTicks: stats.duplicateTicks,
      outOfOrderAcceptedTicks: stats.outOfOrderAcceptedTicks,
      droppedOutOfOrderTicks: stats.droppedOutOfOrderTicks,
      invalidTicks: stats.invalidTicks,
      lateClosedBarTicks: this.candlesService.getLateClosedBarTicks(),
      reconnectCount: this.reconnectCount,
      activeSubscriptions: wsStats.activeSubscriptions,
      connectedClients: wsStats.connectedClients,
      serverEpoch: this.serverEpoch,
      capabilities: health.capabilities,
      dataWarning: this.provider.isSimulated
        ? 'SIMULATED MOCK DATA — NOT REAL BROKER MARKET PRICES.'
        : this.currentConnectionState !== ConnectionState.LIVE
          ? `Feed state is ${this.currentConnectionState}. Do not treat cached data as LIVE.`
          : null,
      serverTimeMsc: Date.now(),
      updatedAt: new Date().toISOString(),
    };
  }

  public getStatusEvent(): MarketStatusEvent {
    const status = this.getStatus();
    return {
      provider: status.provider,
      brokerServer: status.brokerServer,
      connectionState: status.connectionState,
      marketStatus: status.marketStatus,
      isSimulated: status.isSimulated,
      quoteAgeMs: status.quoteAgeMs,
      feedLatencyMs: status.lastFeedLatencyMs,
      serverEpoch: status.serverEpoch,
      updatedAt: status.updatedAt,
      message: status.dataWarning ?? this.provider.getHealth().message,
    };
  }

  public getSeriesSequence(symbol: string, timeframe: Timeframe): number {
    return this.sequences.get(this.seriesKey(symbol.toUpperCase(), timeframe)) ?? 0;
  }

  private async handleConnectionChange(event: ProviderConnectionEvent): Promise<void> {
    this.providerConnected = event.connected;
    if (event.reconnected) {
      this.reconnectCount += 1;
      for (const spec of this.symbolSpecs.values()) {
        try {
          const { corrections } = await this.candlesService.reconcileSymbolSeries(spec);
          await this.publishCorrections(spec, corrections);
        } catch (err) {
          this.logger.warn(
            { symbol: spec.canonicalSymbol, err: err instanceof Error ? err.message : err },
            'Failed reconciling historical bars after reconnect.',
          );
        }
      }
    }
    this.refreshConnectionState(true);
    this.syncMetrics();
  }

  private startMonitorLoop(): void {
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
    }
    this.monitorTimer = setInterval(() => {
      const nowMsc = Date.now();
      // Finalize expired bars even if no tick arrives right on the boundary.
      const flushed = this.candlesService.flushExpired(nowMsc);
      for (const item of flushed) {
        const key = this.seriesKey(item.symbol, item.timeframe);
        const seq = (this.sequences.get(key) ?? 0) + 1;
        this.sequences.set(key, seq);
        const evt: MarketCandleEvent = {
          symbol: item.symbol,
          timeframe: item.timeframe,
          sequence: seq,
          isClosed: true,
          source: this.provider.providerType,
          marketStatus: this.currentMarketStatus,
          connectionState: this.currentConnectionState,
          isSimulated: this.provider.isSimulated,
          priceBasis: this.candlesService.getPriceBasis(),
          candle: item.candle,
        };
        this.appendReplayEvent(key, evt);
        void this.bus.publish(MARKET_CHANNELS.candle(item.symbol, item.timeframe), JSON.stringify(evt));
        void this.candlesService.persistFinalizedCandle(item.symbol, item.timeframe, item.candle, nowMsc);
        this.schedulePostCloseReconciliation(item.symbol, item.timeframe, item.candle.time);
      }

      if (!this.provider.isSimulated && this.providerConnected && !this.reconciliationInFlight) {
        void this.processPendingReconciliations(nowMsc);
      }

      this.refreshConnectionState(true);
      this.syncMetrics();
    }, 1000);
    this.monitorTimer.unref?.();
  }

  private refreshConnectionState(broadcastIfChanged = false): void {
    const prev = this.currentConnectionState;
    const nowMsc = Date.now();

    if (!this.providerConnected) {
      const pState = this.provider.getHealth().connectionState;
      this.currentConnectionState =
        pState === ConnectionState.UNCONFIGURED || pState === ConnectionState.CONNECTING
          ? pState
          : ConnectionState.DISCONNECTED;
    } else {
      const ignoreHours = this.config.mockIgnoreMarketHours && this.provider.isSimulated;
      const marketStatus = getMarketStatus(nowMsc, DEFAULT_XAUUSD_SESSION, ignoreHours);
      this.currentMarketStatus = marketStatus;

      if (marketStatus === MarketStatus.CLOSED) {
        this.currentConnectionState = ConnectionState.MARKET_CLOSED;
      } else {
        const ageMs =
          this.lastAcceptedMsc === null ? Number.POSITIVE_INFINITY : nowMsc - this.lastAcceptedMsc;

        if (ageMs > this.config.quoteStaleMs) {
          this.currentConnectionState = ConnectionState.STALE;
        } else if (this.provider.isSimulated) {
          // Rule: Simulated data must NEVER be advertised as LIVE.
          this.currentConnectionState = ConnectionState.MOCK;
        } else if (ageMs > this.config.quoteDelayedMs) {
          this.currentConnectionState = ConnectionState.DELAYED;
        } else {
          this.currentConnectionState = ConnectionState.LIVE;
        }
      }
    }

    if (broadcastIfChanged && prev !== this.currentConnectionState) {
      this.logger.log(`Market feed state transition: ${prev} -> ${this.currentConnectionState}`);
      void this.bus.publish(MARKET_CHANNELS.status, JSON.stringify(this.getStatusEvent())).catch((err) => {
        this.logger.debug(
          { err: err instanceof Error ? err.message : err },
          'Skipped market status publish during shutdown/disconnect.',
        );
      });
    }
  }

  private schedulePostCloseReconciliation(
    symbol: string,
    timeframe: Timeframe,
    barTime: number,
  ): void {
    if (this.provider.isSimulated) return;
    const key = `${symbol.toUpperCase()}:${timeframe}:${barTime}`;
    if (this.pendingReconciliations.has(key) || this.pendingReconciliations.size > 100) {
      return;
    }
    this.pendingReconciliations.set(key, {
      symbol: symbol.toUpperCase(),
      timeframe,
      barTime,
      attempts: 0,
      nextCheckAtMsc: Date.now() + RECONCILE_RETRY_DELAYS_MS[0],
    });
  }

  private async processPendingReconciliations(nowMsc: number): Promise<void> {
    const due = Array.from(this.pendingReconciliations.entries()).filter(
      ([, task]) => nowMsc >= task.nextCheckAtMsc,
    );
    if (due.length === 0) return;

    this.reconciliationInFlight = true;
    try {
      for (const [key, task] of due.slice(0, 3)) {
        const spec = this.symbolSpecs.get(task.symbol);
        if (!spec) {
          this.pendingReconciliations.delete(key);
          continue;
        }
        try {
          const { results, corrections } = await this.candlesService.reconcileSymbolSeries(
            spec,
            [task.timeframe],
            20,
          );
          await this.publishCorrections(spec, corrections);
          const confirmed = results.some((r) => r.added > 0 || r.updated > 0 || r.unchanged > 0);
          if (confirmed || task.attempts + 1 >= RECONCILE_RETRY_DELAYS_MS.length) {
            this.pendingReconciliations.delete(key);
          } else {
            task.attempts += 1;
            task.nextCheckAtMsc = Date.now() + RECONCILE_RETRY_DELAYS_MS[task.attempts];
          }
        } catch (err) {
          task.attempts += 1;
          if (task.attempts >= RECONCILE_RETRY_DELAYS_MS.length) {
            this.pendingReconciliations.delete(key);
          } else {
            task.nextCheckAtMsc = Date.now() + RECONCILE_RETRY_DELAYS_MS[task.attempts];
          }
          this.logger.debug(
            { symbol: task.symbol, timeframe: task.timeframe, err: err instanceof Error ? err.message : err },
            'Deferred post-close reconciliation after transient error.',
          );
        }
      }
    } finally {
      this.reconciliationInFlight = false;
    }
  }

  private async publishCorrections(
    spec: SymbolSpecDto,
    corrections: Array<{
      symbol: string;
      timeframe: Timeframe;
      previous: OhlcCandle;
      corrected: OhlcCandle;
      diffs: Array<{
        field: 'open' | 'high' | 'low' | 'close' | 'volume';
        generated: number;
        reference: number;
        diff: number;
      }>;
    }>,
  ): Promise<void> {
    for (const c of corrections) {
      await this.candlesService.invalidateKeyLevelCaches(c.symbol, c.timeframe);
      const evt: MarketCandleCorrectedEvent = {
        symbol: c.symbol,
        timeframe: c.timeframe,
        source: this.provider.providerType,
        brokerServer: spec.brokerServer,
        priceBasis: this.candlesService.getPriceBasis(),
        reason: 'BROKER_HISTORY_RECONCILIATION',
        previous: c.previous,
        corrected: c.corrected,
        diffs: c.diffs,
        reconciledAt: new Date().toISOString(),
      };
      await this.bus.publish(
        MARKET_CHANNELS.candleCorrection(c.symbol, c.timeframe),
        JSON.stringify(evt),
      );
      this.logger.log(
        {
          symbol: c.symbol,
          timeframe: c.timeframe,
          barTime: c.corrected.time,
          diffs: c.diffs,
        },
        'Reconciled closed candle against authoritative broker history.',
      );
    }
  }

  private appendReplayEvent(seriesKey: string, event: MarketCandleEvent): void {
    let buffer = this.replayBuffers.get(seriesKey);
    if (!buffer) {
      buffer = [];
      this.replayBuffers.set(seriesKey, buffer);
    }
    buffer.push(event);
    const maxLen = this.config.replayBufferSize;
    if (buffer.length > maxLen) {
      buffer.splice(0, buffer.length - maxLen);
    }
  }

  private syncMetrics(): void {
    const stats = this.normalizer.getStats();
    this.metrics.updateMarketMetrics({
      quoteAgeMs:
        this.lastAcceptedMsc === null ? null : Math.max(0, Date.now() - this.lastAcceptedMsc),
      lastFeedLatencyMs: stats.lastLatencyMs,
      avgFeedLatencyMs: stats.avgLatencyMs,
      p95FeedLatencyMs: stats.p95LatencyMs,
      acceptedTicks: stats.acceptedTicks,
      duplicateTicks: stats.duplicateTicks,
      outOfOrderAcceptedTicks: stats.outOfOrderAcceptedTicks,
      droppedOutOfOrderTicks: stats.droppedOutOfOrderTicks,
      invalidTicks: stats.invalidTicks,
      lateClosedBarTicks: this.candlesService.getLateClosedBarTicks(),
      reconnectCount: this.reconnectCount,
      connected: this.providerConnected,
    });
    const opCandidate = this.provider as {
      getOperationalMetrics?: () => Partial<MetaRpcOperationalMetrics>;
    };
    if (typeof opCandidate.getOperationalMetrics === 'function') {
      this.metrics.updateMetaRpcMetrics(opCandidate.getOperationalMetrics());
    }
  }

  private seriesKey(symbol: string, timeframe: Timeframe): string {
    return `${symbol}:${timeframe}`;
  }
}
