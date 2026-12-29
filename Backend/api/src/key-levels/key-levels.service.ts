import {
  KeyLevelsDto,
  MarketCandleCorrectedEvent,
  MarketCandleEvent,
  MarketKeyLevelsEvent,
  Timeframe,
} from '@bui-help/shared-types';
import { computeKeyLevels } from '@bui-help/trading-core';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { MetricsService } from '../common/metrics/metrics.service';
import { MARKET_CHANNELS, MarketDataService } from '../market-data/market-data.service';
import { CACHE_EVENT_BUS, CacheAndEventBus, EventHandler } from '../redis/event-bus.interface';
import { SymbolsService } from '../symbols/symbols.service';

export const KEY_LEVELS_CHANNEL = (symbol: string) =>
  `market:key-levels:${symbol.toUpperCase()}`;

@Injectable()
export class KeyLevelsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KeyLevelsService.name);
  private readonly lastSnapshots = new Map<string, KeyLevelsDto>();
  private readonly lastFingerprints = new Map<string, string>();
  private readonly subscribedChannels = new Set<string>();
  private readonly busHandler: EventHandler;
  private readonly pendingFormingTimers = new Map<string, NodeJS.Timeout>();
  private readonly pendingReasons = new Map<string, MarketKeyLevelsEvent['reason'] | undefined>();
  private readonly inFlightKeys = new Set<string>();
  private readonly rerunRequestedKeys = new Set<string>();
  private readonly lastRunAtMs = new Map<string, number>();

  constructor(
    private readonly config: AppConfigService,
    private readonly symbolsService: SymbolsService,
    private readonly marketData: MarketDataService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
    @Optional() private readonly metrics?: MetricsService,
  ) {
    this.busHandler = (channel, payload) => {
      void this.handleMarketEvent(channel, payload);
    };
  }

  public async onModuleInit(): Promise<void> {
    try {
      const symbols = await this.symbolsService.listSymbols({ enabled: true });
      for (const spec of symbols) {
        const ch = MARKET_CHANNELS.candle(spec.canonicalSymbol, Timeframe.M5);
        this.subscribedChannels.add(ch);
        await this.bus.subscribe(ch, this.busHandler);
        for (const tf of [Timeframe.M5, Timeframe.D1]) {
          const corrCh = MARKET_CHANNELS.candleCorrection(spec.canonicalSymbol, tf);
          this.subscribedChannels.add(corrCh);
          await this.bus.subscribe(corrCh, this.busHandler);
        }
      }
      this.subscribedChannels.add(MARKET_CHANNELS.status);
      await this.bus.subscribe(MARKET_CHANNELS.status, this.busHandler);
    } catch (error) {
      this.logger.warn(
        { err: error instanceof Error ? error.message : error },
        'KeyLevelsService could not subscribe to market channels during init.',
      );
    }
  }

  public async onModuleDestroy(): Promise<void> {
    for (const timer of this.pendingFormingTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingFormingTimers.clear();
    this.pendingReasons.clear();
    for (const ch of this.subscribedChannels) {
      await this.bus.unsubscribe(ch, this.busHandler);
    }
    this.subscribedChannels.clear();
  }

  public async listKeyLevels(options?: {
    symbol?: string;
    timeframe?: Timeframe;
    minPreviousBars?: number;
  }): Promise<KeyLevelsDto[]> {
    const specs = options?.symbol
      ? [await this.symbolsService.getSymbolOrThrow(options.symbol)]
      : await this.symbolsService.listSymbols({ enabled: true });

    const out: KeyLevelsDto[] = [];
    for (const spec of specs) {
      out.push(
        await this.getKeyLevelsForSymbol(
          spec.canonicalSymbol,
          options?.timeframe ?? Timeframe.M5,
          options?.minPreviousBars,
        ),
      );
    }
    return out;
  }

  public async getKeyLevelsForSymbol(
    symbol: string,
    timeframe: Timeframe = Timeframe.M5,
    minPreviousBars?: number,
  ): Promise<KeyLevelsDto> {
    const spec = await this.symbolsService.getSymbolOrThrow(symbol);
    const cacheKey = this.buildCacheKey(spec.canonicalSymbol, timeframe);
    const snapshot = await this.marketData.getCandlesWithMeta({
      symbol: spec.canonicalSymbol,
      timeframe,
      limit: this.config.candleMaxLimit,
    });

    const computed = computeKeyLevels({
      candles: snapshot.candles,
      digits: spec.digits,
      session: spec.tradingSessions,
      referenceTimeMsc: snapshot.meta.serverTimeMsc,
      minPreviousSessionBars: minPreviousBars ?? this.config.keyLevelsMinPrevSessionBars,
    });

    const dto: KeyLevelsDto = {
      symbol: spec.canonicalSymbol,
      brokerSymbol: spec.brokerSymbol,
      brokerServer: spec.brokerServer,
      source: snapshot.meta.source,
      isSimulated: snapshot.meta.isSimulated,
      priceBasis: snapshot.meta.priceBasis,
      dataStatus: computed.dataStatus,
      digits: spec.digits,
      previousSession: computed.previousSession,
      currentSession: computed.currentSession,
      previousWeek: computed.previousWeek,
      configuredSessions: computed.configuredSessions,
      levels: computed.levels,
      warning: computed.warning,
      computedAt: new Date().toISOString(),
      lastUpdatedAt: snapshot.meta.lastUpdatedMsc
        ? new Date(snapshot.meta.lastUpdatedMsc).toISOString()
        : null,
    };

    this.lastSnapshots.set(cacheKey, dto);
    await this.bus.set(cacheKey, JSON.stringify(dto), 30);
    return dto;
  }

  private async handleMarketEvent(channel: string, rawPayload: string): Promise<void> {
    try {
      if (channel === MARKET_CHANNELS.status) {
        const specs = await this.symbolsService.listSymbols({ enabled: true });
        for (const spec of specs) {
          await this.scheduleRecompute(spec.canonicalSymbol, Timeframe.M5, true, 'STATUS_CHANGE');
        }
        return;
      }

      if (channel.startsWith('market:candle-corrected:')) {
        const evt = JSON.parse(rawPayload) as MarketCandleCorrectedEvent;
        const cacheKey = this.buildCacheKey(evt.symbol, evt.timeframe);
        await this.bus.del(cacheKey);
        this.lastFingerprints.delete(cacheKey);
        await this.scheduleRecompute(evt.symbol, evt.timeframe, true, 'RECONCILIATION');
        return;
      }

      if (channel.startsWith('market:candle:')) {
        const evt = JSON.parse(rawPayload) as MarketCandleEvent;
        // Closed candles execute immediately; forming ticks coalesce within configured interval.
        await this.scheduleRecompute(evt.symbol, evt.timeframe, Boolean(evt.isClosed));
      }
    } catch (error) {
      this.logger.debug(
        { channel, err: error instanceof Error ? error.message : error },
        'Skipped key-level recompute on transient error.',
      );
    }
  }

  private async scheduleRecompute(
    symbol: string,
    timeframe: Timeframe,
    immediate: boolean,
    explicitReason?: MarketKeyLevelsEvent['reason'],
  ): Promise<void> {
    const key = this.buildCacheKey(symbol, timeframe);
    const intervalMs = Math.max(250, this.config.keyLevelsRecomputeIntervalMs ?? 2000);

    if (this.inFlightKeys.has(key)) {
      // Bound queued work to exactly 1 pending follow-up execution (never unbounded).
      this.rerunRequestedKeys.add(key);
      if (explicitReason) this.pendingReasons.set(key, explicitReason);
      this.metrics?.incrementKeyLevelsCoalesced();
      return;
    }

    if (immediate) {
      const existingTimer = this.pendingFormingTimers.get(key);
      if (existingTimer) {
        clearTimeout(existingTimer);
        this.pendingFormingTimers.delete(key);
      }
      this.pendingReasons.delete(key);
      await this.runSerializedRecompute(key, symbol, timeframe, explicitReason);
      return;
    }

    const lastRun = this.lastRunAtMs.get(key) ?? 0;
    const elapsed = Date.now() - lastRun;
    if (elapsed >= intervalMs && !this.pendingFormingTimers.has(key)) {
      await this.runSerializedRecompute(key, symbol, timeframe, explicitReason);
      return;
    }

    if (this.pendingFormingTimers.has(key)) {
      this.metrics?.incrementKeyLevelsCoalesced();
      return;
    }

    const delayMs = Math.max(50, intervalMs - elapsed);
    const timer = setTimeout(() => {
      this.pendingFormingTimers.delete(key);
      const pendingReason = this.pendingReasons.get(key);
      this.pendingReasons.delete(key);
      void this.runSerializedRecompute(key, symbol, timeframe, pendingReason);
    }, delayMs);
    timer.unref?.();
    this.pendingFormingTimers.set(key, timer);
    this.metrics?.incrementKeyLevelsCoalesced();
  }

  private async runSerializedRecompute(
    key: string,
    symbol: string,
    timeframe: Timeframe,
    explicitReason?: MarketKeyLevelsEvent['reason'],
  ): Promise<void> {
    this.inFlightKeys.add(key);
    try {
      this.lastRunAtMs.set(key, Date.now());
      this.metrics?.incrementKeyLevelsRecompute();
      await this.recomputeAndPublishIfChanged(symbol, timeframe, explicitReason);
    } finally {
      this.inFlightKeys.delete(key);
      if (this.rerunRequestedKeys.delete(key)) {
        const nextReason = this.pendingReasons.get(key);
        this.pendingReasons.delete(key);
        void this.runSerializedRecompute(key, symbol, timeframe, nextReason);
      }
    }
  }

  private async recomputeAndPublishIfChanged(
    symbol: string,
    timeframe: Timeframe,
    explicitReason?: MarketKeyLevelsEvent['reason'],
  ): Promise<void> {
    const key = this.buildCacheKey(symbol, timeframe);
    const prev = this.lastSnapshots.get(key);
    const next = await this.getKeyLevelsForSymbol(symbol, timeframe);

    const fingerprint = JSON.stringify({
      source: next.source,
      dataStatus: next.dataStatus,
      prevSessionId: next.previousSession?.sessionId ?? null,
      prevHigh: next.previousSession?.high ?? null,
      prevLow: next.previousSession?.low ?? null,
      prevMlp: next.previousSession?.midLevel ?? null,
      curSessionId: next.currentSession?.sessionId ?? null,
      curHigh: next.currentSession?.high ?? null,
      curLow: next.currentSession?.low ?? null,
    });

    if (!explicitReason && this.lastFingerprints.get(key) === fingerprint) {
      return;
    }
    this.lastFingerprints.set(key, fingerprint);

    let reason: MarketKeyLevelsEvent['reason'] = explicitReason ?? 'RECONCILIATION';
    if (!explicitReason && prev) {
      if (prev.currentSession?.sessionId !== next.currentSession?.sessionId) {
        reason = 'SESSION_ROLLOVER';
      } else if ((next.currentSession?.high ?? -Infinity) > (prev.currentSession?.high ?? -Infinity)) {
        reason = 'NEW_HIGH';
      } else if ((next.currentSession?.low ?? Infinity) < (prev.currentSession?.low ?? Infinity)) {
        reason = 'NEW_LOW';
      }
    }

    const event: MarketKeyLevelsEvent = { reason, keyLevels: next };
    await this.bus.publish(KEY_LEVELS_CHANNEL(symbol), JSON.stringify(event));
  }

  private buildCacheKey(symbol: string, timeframe: Timeframe): string {
    const meta = this.symbolsService.getProviderMeta();
    return `keylevels:${meta.provider}:${meta.brokerServer}:${symbol.toUpperCase()}:${timeframe}:${this.config.marketPriceBasis}`;
  }
}
