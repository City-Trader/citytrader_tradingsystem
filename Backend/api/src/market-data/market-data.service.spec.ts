import {
  ConnectionState,
  MarketDataProviderType,
  PriceBasis,
  Timeframe,
} from '@bui-help/shared-types';
import { ConfigService } from '@nestjs/config';
import { MockMarketDataProvider } from '../broker/providers/mock-market-data.provider';
import { CandlesService } from '../candles/candles.service';
import { MemoryCandleRepository } from '../candles/memory-candle.repository';
import { MetricsService } from '../common/metrics/metrics.service';
import { AppConfigService } from '../config/app-config.service';
import { MemoryBusService } from '../redis/memory-bus.service';
import { SymbolsService } from '../symbols/symbols.service';
import { MarketDataService, computeStartupRetryDelayMs } from './market-data.service';

describe('MarketDataService', () => {
  function createHarness() {
    const configService = new ConfigService({
      NODE_ENV: 'test',
      MARKET_DATA_PROVIDER: MarketDataProviderType.MOCK,
      MARKET_BROKER_SERVER: 'MOCK-DEMO-01',
      MARKET_PRICE_BASIS: PriceBasis.BID,
      MARKET_ENABLED_SYMBOLS: 'XAUUSD',
      MOCK_TICK_INTERVAL_MS: 60000, // manual tick injection in test
      MOCK_HISTORICAL_BARS: 100,
      MOCK_IGNORE_MARKET_HOURS: true,
      MARKET_REPLAY_BUFFER_SIZE: 5,
    });
    const appConfig = new AppConfigService(configService);
    const provider = new MockMarketDataProvider(appConfig);
    const bus = new MemoryBusService();
    const repo = new MemoryCandleRepository();
    const symbols = new SymbolsService(provider);
    const candles = new CandlesService(appConfig, symbols, provider, repo, bus);
    const metrics = new MetricsService();
    const market = new MarketDataService(appConfig, provider, symbols, candles, bus, metrics);
    return { provider, market };
  }

  it('never labels MOCK feed as LIVE, transitions on disconnect, and tracks replay overflow', async () => {
    const { provider, market } = createHarness();
    await market.onModuleInit();

    try {
      expect(market.getStatus().connectionState).toBe(ConnectionState.MOCK);
      expect(market.getStatus().isSimulated).toBe(true);

      // Push 6 ticks (replay buffer size = 5)
      const startMsc = Date.now();
      for (let i = 1; i <= 6; i += 1) {
        await market.handleIncomingTick({
          symbol: 'XAUUSD',
          bid: 3636 + i * 0.1,
          ask: 3636.3 + i * 0.1,
          time_msc: startMsc + i * 100,
          source: MarketDataProviderType.MOCK,
          digits: 2,
          receivedAtMsc: startMsc + i * 100 + 2,
        });
      }

      // Asking from sequence 0 exceeds replay buffer of size 5 => snapshotRequired=true
      const expiredReplay = market.getReplaySince('XAUUSD', Timeframe.M5, 0);
      expect(expiredReplay.snapshotRequired).toBe(true);

      // Asking from latest-2 returns exact 2 events
      const latestSeq = market.getSeriesSequence('XAUUSD', Timeframe.M5);
      const validReplay = market.getReplaySince('XAUUSD', Timeframe.M5, latestSeq - 2);
      expect(validReplay.snapshotRequired).toBe(false);
      expect(validReplay.events).toHaveLength(2);
      expect(validReplay.events[1].sequence).toBe(latestSeq);

      // Disconnect transitions truthfully to DISCONNECTED
      provider.simulateDisconnect('test drop');
      expect(market.getStatus().connectionState).toBe(ConnectionState.DISCONNECTED);

      // Reconnect increments counter and restores MOCK state
      provider.simulateReconnect();
      expect(market.getStatus().reconnectCount).toBe(1);
    } finally {
      await market.onModuleDestroy();
    }
  });

  it('computes bounded exponential startup retry backoff with jitter and recovers after transient failure', async () => {
    expect(computeStartupRetryDelayMs(1, () => 0.5)).toBe(2000);
    expect(computeStartupRetryDelayMs(2, () => 0.5)).toBe(4000);
    expect(computeStartupRetryDelayMs(10, () => 1)).toBe(30000);

    const { provider, market } = createHarness();
    const originalConnect = provider.connect.bind(provider);
    let calls = 0;
    jest.spyOn(provider, 'connect').mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error('transient network failure');
      }
      return originalConnect();
    });

    await market.onModuleInit();
    expect(calls).toBe(1);
    expect(market.getStatus().connectionState).toBe(ConnectionState.DISCONNECTED);

    // Wait briefly for the first backoff retry (1600ms-2400ms) to succeed automatically
    await new Promise((r) => setTimeout(r, 2700));
    try {
      expect(calls).toBe(2);
      expect(market.getStatus().connectionState).toBe(ConnectionState.MOCK);
    } finally {
      await market.onModuleDestroy();
    }
  });
});
