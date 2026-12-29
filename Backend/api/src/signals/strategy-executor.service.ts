import {
  ConnectionState,
  MarketCandleEvent,
  SignalDto,
  SignalSource,
  StrategyEvaluationOutcome,
  StrategyExecutionMode,
  Timeframe,
} from '@bui-help/shared-types';
import { getTradingDayStartUtcMs } from '@bui-help/trading-core';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { IndicatorsService } from '../indicators/indicators.service';
import { KeyLevelsService } from '../key-levels/key-levels.service';
import { MARKET_CHANNELS, MarketDataService } from '../market-data/market-data.service';
import { CACHE_EVENT_BUS, CacheAndEventBus, EventHandler } from '../redis/event-bus.interface';
import { StrategyRegistryService } from '../strategies/strategy-registry.service';
import { SymbolsService } from '../symbols/symbols.service';
import { SIGNAL_REPOSITORY, SignalRepository } from './signal-repository.interface';
import { SignalStreamService } from './signal-stream.service';
import { SignalValidationService } from './signal-validation.service';

@Injectable()
export class StrategyExecutorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StrategyExecutorService.name);
  private readonly subscribedChannels = new Set<string>();
  private readonly busHandler: EventHandler;

  constructor(
    private readonly config: AppConfigService,
    private readonly registry: StrategyRegistryService,
    private readonly symbolsService: SymbolsService,
    private readonly marketData: MarketDataService,
    private readonly keyLevels: KeyLevelsService,
    private readonly indicators: IndicatorsService,
    private readonly validator: SignalValidationService,
    @Inject(SIGNAL_REPOSITORY) private readonly repo: SignalRepository,
    private readonly stream: SignalStreamService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {
    this.busHandler = (_ch, payload) => {
      void this.handleCandleEvent(payload);
    };
  }

  public async onModuleInit(): Promise<void> {
    try {
      const symbols = await this.symbolsService.listSymbols({ enabled: true });
      for (const spec of symbols) {
        const ch = MARKET_CHANNELS.candle(spec.canonicalSymbol, Timeframe.M5);
        this.subscribedChannels.add(ch);
        await this.bus.subscribe(ch, this.busHandler);
      }
    } catch (error) {
      this.logger.debug(
        { err: error instanceof Error ? error.message : error },
        'StrategyExecutor could not attach market channels during startup.',
      );
    }
  }

  public async onModuleDestroy(): Promise<void> {
    for (const ch of this.subscribedChannels) {
      await this.bus.unsubscribe(ch, this.busHandler);
    }
    this.subscribedChannels.clear();
  }

  /**
   * Evaluates all active strategies for a confirmed closed candle event (or intrabar if permitted).
   * Returns any newly created signals.
   */
  public async evaluateCandleEvent(evt: MarketCandleEvent): Promise<SignalDto[]> {
    // Guard: never re-evaluate or emit duplicate signals/trades on reconciliation corrections
    if (evt.isReconciliation) {
      return [];
    }

    const activeStrategies = await this.registry.getActiveStrategies();
    if (activeStrategies.length === 0) return [];

    // Guard: reject stale / disconnected market feeds
    if (
      evt.connectionState === ConnectionState.STALE ||
      evt.connectionState === ConnectionState.DISCONNECTED
    ) {
      return [];
    }

    const spec = await this.symbolsService.getSymbolOrThrow(evt.symbol);
    const created: SignalDto[] = [];

    for (const strat of activeStrategies) {
      if (!strat.symbols.includes(spec.canonicalSymbol)) continue;
      if (!strat.timeframes.includes(evt.timeframe)) continue;
      if (
        (this.config.signalEvalOnCandleCloseOnly ||
          strat.executionMode === StrategyExecutionMode.CANDLE_CLOSE) &&
        !evt.isClosed
      ) {
        continue;
      }

      const impl = this.registry.getImplementation(strat.code, strat.version);
      if (!impl) continue;

      const [candlesSnap, kl, ind, existingActive] = await Promise.all([
        this.marketData.getCandlesWithMeta({ symbol: spec.canonicalSymbol, timeframe: evt.timeframe, limit: 200 }),
        this.keyLevels.getKeyLevelsForSymbol(spec.canonicalSymbol, evt.timeframe),
        this.indicators.getIndicatorsForSymbol(spec.canonicalSymbol, { timeframe: evt.timeframe }),
        this.repo.findActiveForSymbol(spec.canonicalSymbol, evt.timeframe),
      ]);

      // Reject stale quote or incomplete historical session data for ALL strategies.
      const currentQuote = this.marketData.getLatestQuoteSync(spec.canonicalSymbol);
      if (kl.dataStatus !== 'COMPLETE') {
        continue;
      }
      if (currentQuote && currentQuote.ageMs > this.config.quoteStaleMs) {
        continue;
      }

      const indicatorMap: Record<string, number | null> = {};
      for (const item of ind.indicators) {
        indicatorMap[`${item.indicator}_${item.period}`] = item.value;
      }

      const sourceEventId = `${evt.source}:${spec.brokerServer}:${spec.canonicalSymbol}:${evt.timeframe}:${evt.candle.time}:${evt.isClosed ? 'C' : 'O'}`;
      const evalRes = await impl.evaluate({
        strategyCode: strat.code,
        strategyVersion: strat.version,
        executionMode: strat.executionMode,
        symbolSpec: spec,
        timeframe: evt.timeframe,
        candles: candlesSnap.candles.filter((c) => c.isClosed),
        latestClosedCandle: evt.isClosed ? evt.candle : null,
        currentQuote,
        keyLevels: kl,
        indicators: indicatorMap,
        sourceEventId,
        sourceEventTimeMsc: evt.candle.time * 1000,
        dataQualityStatus: kl.dataStatus,
        isSimulated: evt.isSimulated || strat.simulationOnly || strat.isTestFixture,
        hasActiveSignal: existingActive.some((s) => s.strategyVersionId === strat.id),
        config: strat.configJson,
      });

      if (
        (evalRes.outcome !== StrategyEvaluationOutcome.BUY_CANDIDATE &&
          evalRes.outcome !== StrategyEvaluationOutcome.SELL_CANDIDATE) ||
        !evalRes.candidate
      ) {
        continue;
      }

      this.validator.validateCandidateOrThrow(evalRes.candidate, spec);

      const dedupeKey = `${strat.code}@${strat.version}:${spec.canonicalSymbol}:${evt.timeframe}:${evt.candle.time}:${evalRes.candidate.direction}`;
      const sessionStartMs = getTradingDayStartUtcMs(evt.candle.time * 1000, spec.tradingSessions);

      const res = await this.repo.createWithOutbox({
        strategyVersionId: strat.id,
        strategyCode: strat.code,
        strategyVersion: strat.version,
        provider: evt.source,
        brokerServer: spec.brokerServer,
        symbol: spec.canonicalSymbol,
        brokerSymbol: spec.brokerSymbol,
        timeframe: evt.timeframe,
        priceBasis: evt.priceBasis,
        entryMode: strat.executionMode,
        direction: evalRes.candidate.direction,
        source: evt.isSimulated || strat.isTestFixture ? SignalSource.MOCK : SignalSource.STRATEGY_ENGINE,
        pdh: kl.previousSession ? String(kl.previousSession.high) : null,
        pdl: kl.previousSession ? String(kl.previousSession.low) : null,
        mlp: kl.previousSession ? String(kl.previousSession.midLevel) : null,
        entryPrice: evalRes.candidate.entryPrice,
        entryLow: evalRes.candidate.entryLow ?? null,
        entryHigh: evalRes.candidate.entryHigh ?? null,
        stopLoss: evalRes.candidate.stopLoss,
        tp1: evalRes.candidate.tp1,
        tp2: evalRes.candidate.tp2 ?? null,
        sessionDate: new Date(sessionStartMs),
        sourceCandleTime: new Date(evt.candle.time * 1000),
        sourceEventId,
        expiresAt: evalRes.candidate.expiresAtIso ? new Date(evalRes.candidate.expiresAtIso) : null,
        isSimulated: evt.isSimulated || strat.simulationOnly || strat.isTestFixture,
        dataQualityStatus: kl.dataStatus,
        dedupeKey,
        metadata: evalRes.candidate.metadata,
      });

      if (res.created && res.signal) {
        created.push(res.signal);
        await this.stream.flushOutbox();
      }
    }

    return created;
  }

  private async handleCandleEvent(rawPayload: string): Promise<void> {
    try {
      const evt = JSON.parse(rawPayload) as MarketCandleEvent;
      if (!evt.isClosed) return;
      await this.evaluateCandleEvent(evt);
    } catch (error) {
      this.logger.debug(
        { err: error instanceof Error ? error.message : error },
        'Skipped strategy evaluation due to guard or transient error.',
      );
    }
  }
}
