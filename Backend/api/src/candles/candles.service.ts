import {
  ALL_TIMEFRAMES,
  ErrorCode,
  MarketDataProviderType,
  OhlcCandle,
  PriceBasis,
  SymbolSpecDto,
  Timeframe,
} from '@bui-help/shared-types';
import {
  CandleAggregator,
  CorrectedCandleRecord,
  DEFAULT_XAUUSD_SESSION,
  NormalizedTick,
  ProcessTickResult,
  ReconciliationResult,
} from '@bui-help/trading-core';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  MARKET_DATA_PROVIDER,
  MarketDataProvider,
} from '../broker/interfaces/market-data-provider.interface';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';
import { SymbolsService } from '../symbols/symbols.service';
import {
  CANDLE_REPOSITORY,
  CandleRecordInput,
  CandleRepository,
} from './candle-repository.interface';

export interface CandlesSnapshotResult {
  candles: OhlcCandle[];
  spec: SymbolSpecDto;
  timeframe: Timeframe;
  cacheHit: boolean;
  priceBasis: PriceBasis;
  source: MarketDataProviderType;
  isSimulated: boolean;
}

@Injectable()
export class CandlesService {
  private readonly logger = new Logger(CandlesService.name);
  private aggregator: CandleAggregator;
  private readonly sessionBySymbol = new Map<string, SymbolSpecDto>();

  constructor(
    private readonly config: AppConfigService,
    private readonly symbolsService: SymbolsService,
    @Inject(MARKET_DATA_PROVIDER) private readonly provider: MarketDataProvider,
    @Inject(CANDLE_REPOSITORY) private readonly repo: CandleRepository,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {
    this.aggregator = new CandleAggregator({
      priceBasis: config.marketPriceBasis,
      timeframes: ALL_TIMEFRAMES,
      defaultSession: DEFAULT_XAUUSD_SESSION,
    });
  }

  public async initializeSeries(specs: SymbolSpecDto[]): Promise<void> {
    const sessionMap = new Map(specs.map((s) => [s.canonicalSymbol, s.tradingSessions]));
    this.sessionBySymbol.clear();
    for (const spec of specs) {
      this.sessionBySymbol.set(spec.canonicalSymbol, spec);
    }

    this.aggregator = new CandleAggregator({
      priceBasis: this.config.marketPriceBasis,
      timeframes: ALL_TIMEFRAMES,
      defaultSession: DEFAULT_XAUUSD_SESSION,
      sessionBySymbol: sessionMap,
    });

    for (const spec of specs) {
      if (!spec.isEnabled) {
        continue;
      }
      for (const tf of ALL_TIMEFRAMES) {
        try {
          const snapshotTimeMsc = Date.now();
          const bars = await this.provider.getHistoricalCandles(
            spec.canonicalSymbol,
            tf,
            this.config.mockHistoricalBars,
          );
          if (bars.length > 0) {
            this.aggregator.seedHistoricalBars(
              spec.canonicalSymbol,
              tf,
              bars,
              spec.digits,
              snapshotTimeMsc,
            );
            await this.persistBars(spec, tf, bars, 'HISTORICAL_SYNC');
          } else {
            // Restart fallback: preserve persisted bars (including any incomplete/forming bar)
            // when upstream history is temporarily unavailable.
            const savedBars = await this.repo.findCandles({
              provider: this.provider.providerType,
              brokerServer: this.provider.brokerServer,
              symbol: spec.canonicalSymbol,
              timeframe: tf,
              limit: this.config.candleMaxLimit,
            });
            if (savedBars.length > 0) {
              this.aggregator.seedHistoricalBars(spec.canonicalSymbol, tf, savedBars, spec.digits);
            }
          }
        } catch (err) {
          this.logger.warn(
            { symbol: spec.canonicalSymbol, tf, err: err instanceof Error ? err.message : err },
            'Could not bootstrap historical candles for series.',
          );
        }
      }
    }
  }

  public processTick(tick: NormalizedTick): ProcessTickResult {
    return this.aggregator.processTick(tick);
  }

  public flushExpired(nowMsc: number) {
    return this.aggregator.flushExpired(nowMsc);
  }

  public getActiveCandle(symbol: string, timeframe: Timeframe): OhlcCandle | null {
    return this.aggregator.getActiveCandle(symbol, timeframe);
  }

  public getLateClosedBarTicks(): number {
    return this.aggregator.getLateClosedBarTicks();
  }

  public getPriceBasis(): PriceBasis {
    return this.aggregator.getPriceBasis();
  }

  public async persistFinalizedCandle(
    symbol: string,
    timeframe: Timeframe,
    candle: OhlcCandle,
    sourceTimestampMsc?: number,
  ): Promise<void> {
    const spec =
      this.sessionBySymbol.get(symbol.toUpperCase()) ??
      (await this.symbolsService.getSymbolOrThrow(symbol));

    await this.persistBars(spec, timeframe, [candle], 'AGGREGATED', sourceTimestampMsc);
    // Invalidate finalized history cache for this series
    await this.bus.del(this.finalizedCacheKey(spec.canonicalSymbol, timeframe));
  }

  public async reconcileSymbolSeries(
    spec: SymbolSpecDto,
    timeframes: readonly Timeframe[] = ALL_TIMEFRAMES,
    lookbackBars?: number,
  ): Promise<{ results: ReconciliationResult[]; corrections: CorrectedCandleRecord[] }> {
    const results: ReconciliationResult[] = [];
    const corrections: CorrectedCandleRecord[] = [];
    const point = Number(spec.point);
    const limit = lookbackBars ?? this.config.candleDefaultLimit;

    for (const tf of timeframes) {
      const snapshotTimeMsc = Date.now();
      const refBars = await this.provider.getHistoricalCandles(spec.canonicalSymbol, tf, limit);
      if (refBars.length === 0) {
        continue;
      }
      const recon = this.aggregator.reconcileWithHistoricalBars(
        spec.canonicalSymbol,
        tf,
        refBars,
        point,
        snapshotTimeMsc,
        spec.digits,
      );
      results.push(recon);
      corrections.push(...recon.correctedCandles);

      if (recon.added > 0 || recon.updated > 0) {
        const closedToPersist = refBars
          .filter((b) => b.isClosed)
          .map((b) => ({ ...b, isReconciled: true }));
        await this.persistBars(spec, tf, closedToPersist, 'RECONCILED');
        await this.bus.del(this.finalizedCacheKey(spec.canonicalSymbol, tf));
      }
    }
    return { results, corrections };
  }

  public async invalidateKeyLevelCaches(symbol: string, timeframe: Timeframe): Promise<void> {
    await this.bus.del(
      `keylevels:${this.provider.providerType}:${this.provider.brokerServer}:${symbol.toUpperCase()}:${timeframe}:${this.config.marketPriceBasis}`,
    );
  }

  /**
   * Returns oldest-first candles compatible with Lightweight Charts.
   * Strategy:
   *  - Cache finalized historical series in Redis (or dev memory bus)
   *  - Always overlay the fresh active candle from CandleAggregator on top
   */
  public async getHistoricalSnapshot(params: {
    symbol: string;
    timeframe: Timeframe;
    limit?: number;
    fromSec?: number;
    toSec?: number;
  }): Promise<CandlesSnapshotResult> {
    const spec = await this.symbolsService.getSymbolOrThrow(params.symbol);
    const limit = Math.min(
      params.limit ?? this.config.candleDefaultLimit,
      this.config.candleMaxLimit,
    );

    if (params.fromSec !== undefined && params.toSec !== undefined && params.fromSec >= params.toSec) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        '`from` timestamp must be strictly less than `to`.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const cacheKey = this.finalizedCacheKey(spec.canonicalSymbol, params.timeframe);
    let finalizedBars: OhlcCandle[] | null = null;
    let cacheHit = false;

    const cachedRaw = await this.bus.get(cacheKey);
    if (cachedRaw) {
      try {
        finalizedBars = JSON.parse(cachedRaw) as OhlcCandle[];
        cacheHit = true;
      } catch {
        finalizedBars = null;
      }
    }

    if (!finalizedBars) {
      // Load from repository first; fall back to aggregator/provider if repository empty
      const repoBars = await this.repo.findCandles({
        provider: this.provider.providerType,
        brokerServer: this.provider.brokerServer,
        symbol: spec.canonicalSymbol,
        timeframe: params.timeframe,
        limit: this.config.candleMaxLimit,
      });

      const aggBars = this.aggregator.getSeriesCandles(spec.canonicalSymbol, params.timeframe, {
        limit: this.config.candleMaxLimit,
      });

      const merged = new Map<number, OhlcCandle>();
      for (const b of repoBars) {
        if (b.isClosed) {
          merged.set(b.time, b);
        }
      }
      for (const b of aggBars) {
        if (b.isClosed) {
          merged.set(b.time, b);
        }
      }

      if (merged.size === 0 && !this.provider.getHealth().connected) {
        throw new AppException(
          ErrorCode.FEED_DISCONNECTED,
          'Upstream market data feed is disconnected and no cached candles are available.',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }

      finalizedBars = Array.from(merged.values()).sort((a, b) => a.time - b.time);
      await this.bus.set(
        cacheKey,
        JSON.stringify(finalizedBars),
        this.config.candleCacheTtlSec,
      );
    }

    // Overlay fresh active bar so live chart stays consistent with WebSocket updates.
    const combined = new Map<number, OhlcCandle>();
    for (const bar of finalizedBars) {
      combined.set(bar.time, bar);
    }
    const active = this.aggregator.getActiveCandle(spec.canonicalSymbol, params.timeframe);
    if (active) {
      combined.set(active.time, active);
    }

    let bars = Array.from(combined.values()).sort((a, b) => a.time - b.time);
    if (params.fromSec !== undefined) {
      const fromSec = params.fromSec;
      bars = bars.filter((c) => c.time >= fromSec);
    }
    if (params.toSec !== undefined) {
      const toSec = params.toSec;
      bars = bars.filter((c) => c.time < toSec);
    }
    if (bars.length > limit) {
      bars = bars.slice(bars.length - limit);
    }

    return {
      candles: bars,
      spec,
      timeframe: params.timeframe,
      cacheHit,
      priceBasis: this.config.marketPriceBasis,
      source: this.provider.providerType,
      isSimulated: this.provider.isSimulated,
    };
  }

  private async persistBars(
    spec: SymbolSpecDto,
    timeframe: Timeframe,
    bars: OhlcCandle[],
    ingestionSource: CandleRecordInput['ingestionSource'],
    sourceTimestampMsc?: number,
  ): Promise<void> {
    if (bars.length === 0) {
      return;
    }
    const inputs: CandleRecordInput[] = bars.map((candle) => ({
      provider: this.provider.providerType,
      brokerServer: this.provider.brokerServer,
      symbol: spec.canonicalSymbol,
      timeframe,
      priceBasis: this.config.marketPriceBasis,
      digits: spec.digits,
      session: spec.tradingSessions,
      candle,
      sourceTimestampMsc,
      ingestionSource,
    }));

    try {
      await this.repo.upsertCandles(inputs);
    } catch (error) {
      this.logger.warn(
        {
          symbol: spec.canonicalSymbol,
          timeframe,
          count: bars.length,
          err: error instanceof Error ? error.message : error,
        },
        'Candle persistence failed; continuing with in-memory/cache state.',
      );
    }
  }

  private finalizedCacheKey(symbol: string, timeframe: Timeframe): string {
    return `candles:final:${this.provider.providerType}:${this.provider.brokerServer}:${symbol}:${timeframe}:${this.config.marketPriceBasis}`;
  }
}
