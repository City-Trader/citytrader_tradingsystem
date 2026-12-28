import {
  ALL_TIMEFRAMES,
  EntitlementTier,
  MarketDataProviderType,
  OhlcCandle,
  ProviderCapabilities,
  SymbolCategory,
  SymbolSpecDto,
  Timeframe,
  TradingSessionConfig,
} from '@bui-help/shared-types';
import {
  DEFAULT_XAUUSD_SESSION,
  DeterministicMockGenerator,
  RawTickInput,
} from '@bui-help/trading-core';
import { Logger } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import {
  ConnectionListener,
  MarketDataProvider,
  ProviderHealth,
  TickListener,
} from '../interfaces/market-data-provider.interface';

/**
 * Deterministic SIMULATED market data provider for local development and Phase 2 MVP.
 * Every quote, candle, and spec produced here is explicitly flagged MOCK / isSimulated=true.
 */
export class MockMarketDataProvider implements MarketDataProvider {
  public readonly providerType = MarketDataProviderType.MOCK;
  public readonly isSimulated = true;
  public readonly capabilities: ProviderCapabilities = {
    realtimeTicks: true,
    historicalCandles: true,
    symbolSpecs: true,
    tradingSessions: true,
    ibApiVerification: false,
    liveTrading: false,
  };

  private readonly logger = new Logger(MockMarketDataProvider.name);
  private readonly specs = new Map<string, SymbolSpecDto>();
  private readonly generators = new Map<string, DeterministicMockGenerator>();
  private readonly latestTicks = new Map<string, RawTickInput>();
  private readonly historicalCache = new Map<string, OhlcCandle[]>();
  private readonly subscribedSymbols = new Set<string>();
  private readonly tickListeners = new Set<TickListener>();
  private readonly connectionListeners = new Set<ConnectionListener>();

  private timer: NodeJS.Timeout | null = null;
  private connected = false;

  constructor(private readonly config: AppConfigService) {
    this.registerMockSymbolSpecs();
  }

  public get brokerServer(): string {
    return this.config.marketBrokerServer;
  }

  public async connect(): Promise<void> {
    if (this.connected) {
      return;
    }
    this.connected = true;
    const nowMsc = Date.now();
    // Pre-generate coherent historical bars anchored to basePrice so chart load & live ticks align.
    for (const [symbol, gen] of this.generators.entries()) {
      for (const tf of ALL_TIMEFRAMES) {
        const key = `${symbol}:${tf}`;
        this.historicalCache.set(
          key,
          gen.generateHistoricalCandles(tf, this.config.mockHistoricalBars, nowMsc),
        );
      }
      this.latestTicks.set(symbol, gen.nextTick(nowMsc));
    }

    this.startTickLoop();
    this.emitConnection({ connected: true, reason: 'Mock provider started (SIMULATED DATA).' });
    this.logger.warn(
      `MockMarketDataProvider active on ${this.brokerServer} — emitting SIMULATED data only (not real broker prices).`,
    );
  }

  public async disconnect(): Promise<void> {
    this.stopTickLoop();
    if (this.connected) {
      this.connected = false;
      this.emitConnection({ connected: false, reason: 'Mock provider stopped.' });
    }
  }

  /**
   * Simulates a feed drop for testing STALE/DISCONNECTED state handling cleanly.
   */
  public simulateDisconnect(reason = 'Simulated upstream disconnect'): void {
    this.stopTickLoop();
    this.connected = false;
    this.emitConnection({ connected: false, reason });
  }

  /**
   * Simulates reconnecting after a drop for testing backfill and recovery flows.
   */
  public simulateReconnect(): void {
    if (!this.connected) {
      this.connected = true;
      this.startTickLoop();
      this.emitConnection({
        connected: true,
        reconnected: true,
        reason: 'Simulated upstream reconnected.',
      });
    }
  }

  public getHealth(): ProviderHealth {
    return {
      connected: this.connected,
      isSimulated: true,
      provider: this.providerType,
      brokerServer: this.brokerServer,
      capabilities: this.capabilities,
      message: this.connected
        ? 'SIMULATED MOCK FEED ACTIVE — NOT REAL BROKER MARKET DATA.'
        : 'Mock feed is currently disconnected.',
    };
  }

  public async getSymbols(): Promise<SymbolSpecDto[]> {
    return Array.from(this.specs.values());
  }

  public async getSymbol(canonicalSymbol: string): Promise<SymbolSpecDto | null> {
    return this.specs.get(canonicalSymbol.toUpperCase()) ?? null;
  }

  public async getTradingSession(canonicalSymbol: string): Promise<TradingSessionConfig | null> {
    return this.specs.get(canonicalSymbol.toUpperCase())?.tradingSessions ?? null;
  }

  public async getHistoricalCandles(
    canonicalSymbol: string,
    timeframe: Timeframe,
    limit: number,
  ): Promise<OhlcCandle[]> {
    const symbol = canonicalSymbol.toUpperCase();
    const key = `${symbol}:${timeframe}`;
    let bars = this.historicalCache.get(key);
    if (!bars) {
      const gen = this.generators.get(symbol);
      if (!gen) {
        return [];
      }
      bars = gen.generateHistoricalCandles(timeframe, Math.max(limit, this.config.mockHistoricalBars), Date.now());
      this.historicalCache.set(key, bars);
    }
    const sliced = bars.slice(Math.max(0, bars.length - limit));
    return sliced.map((b) => ({ ...b }));
  }

  public async getLatestQuote(canonicalSymbol: string): Promise<RawTickInput | null> {
    const tick = this.latestTicks.get(canonicalSymbol.toUpperCase());
    return tick ? { ...tick } : null;
  }

  public async subscribeTicks(canonicalSymbols: string[]): Promise<void> {
    for (const sym of canonicalSymbols) {
      const normalized = sym.toUpperCase();
      if (this.specs.has(normalized)) {
        this.subscribedSymbols.add(normalized);
      }
    }
  }

  public async unsubscribeTicks(canonicalSymbols: string[]): Promise<void> {
    for (const sym of canonicalSymbols) {
      this.subscribedSymbols.delete(sym.toUpperCase());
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

  private registerMockSymbolSpecs(): void {
    const enabled = this.config.enabledSymbols;
    const xauSpec: SymbolSpecDto = {
      canonicalSymbol: 'XAUUSD',
      brokerSymbol: 'XAUUSD',
      brokerServer: this.brokerServer,
      provider: MarketDataProviderType.MOCK,
      description: 'Gold vs US Dollar (Simulated Mock Specification)',
      category: SymbolCategory.METALS,
      baseCurrency: 'XAU',
      quoteCurrency: 'USD',
      digits: 2,
      point: '0.01',
      tickSize: '0.01',
      tickValue: '1.00',
      contractSize: '100',
      minLot: '0.01',
      maxLot: '100',
      lotStep: '0.01',
      stopsLevelPoints: 30,
      freezeLevelPoints: 10,
      defaultSpreadPoints: '30',
      commissionPerLot: '7.00',
      priceBasis: this.config.marketPriceBasis,
      isMockSpec: true,
      isEnabled: enabled.includes('XAUUSD'),
      minEntitlementTier: EntitlementTier.PUBLIC_MOCK,
      tradingSessions: DEFAULT_XAUUSD_SESSION,
    };

    this.specs.set('XAUUSD', xauSpec);
    this.generators.set(
      'XAUUSD',
      new DeterministicMockGenerator(
        {
          symbol: 'XAUUSD',
          basePrice: this.config.mockBasePriceXauusd,
          spread: this.config.mockSpreadXauusd,
          digits: xauSpec.digits,
          session: DEFAULT_XAUUSD_SESSION,
          volatilityPerMin: 0.85,
        },
        this.config.mockSeed,
        this.config.mockIgnoreMarketHours,
      ),
    );
  }

  private startTickLoop(): void {
    this.stopTickLoop();
    this.timer = setInterval(() => {
      const nowMsc = Date.now();
      for (const symbol of this.subscribedSymbols) {
        const gen = this.generators.get(symbol);
        if (!gen) {
          continue;
        }
        const tick = gen.nextTick(nowMsc);
        this.latestTicks.set(symbol, tick);
        for (const listener of this.tickListeners) {
          listener(tick);
        }
      }
    }, this.config.mockTickIntervalMs);
    this.timer.unref?.();
  }

  private stopTickLoop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private emitConnection(event: { connected: boolean; reason?: string; reconnected?: boolean }): void {
    for (const listener of this.connectionListeners) {
      listener(event);
    }
  }
}
