import {
  ConnectionState,
  EntitlementTier,
  ErrorCode,
  MarketCandleEvent,
  MarketDataProviderType,
  MarketStatus,
  PriceBasis,
  SymbolCategory,
  SymbolSpecDto,
  Timeframe,
} from '@bui-help/shared-types';
import { DEFAULT_XAUUSD_SESSION } from '@bui-help/trading-core';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import { MetricsService } from '../../common/metrics/metrics.service';
import { AppConfigService } from '../../config/app-config.service';
import { HealthController } from '../../health/health.controller';
import { KeyLevelsService } from '../../key-levels/key-levels.service';
import { MARKET_CHANNELS, MarketDataService } from '../../market-data/market-data.service';
import { MemoryBusService } from '../../redis/memory-bus.service';
import { CurrencyConversionService } from '../../risk/currency-conversion.service';
import { PositionSizingService } from '../../risk/position-sizing.service';
import { RiskService } from '../../risk/risk.service';
import { SymbolsService } from '../../symbols/symbols.service';
import {
  MetaRpcMarketDataProvider,
} from '../providers/metarpc-market-data.provider';
import {
  MetaRpcAccountInfo,
  MetaRpcReadOnlyClient,
  MetaRpcSymbolParams,
} from './metarpc-client.interface';
import {
  MetaRpcRateLimiterService,
  isProviderThrottleSignal,
  parseProviderRetryAfterMs,
} from './metarpc-rate-limiter.service';
import {
  MetaRpcRestReadOnlyAdapter,
  classifyMetaRpcEndpointPriority,
} from './metarpc-rest-readonly.adapter';
import {
  SymbolSpecCache,
  hashSymbolCacheTerminalScope,
  isValidSymbolSpecForCaching,
} from './metarpc-symbol-cache.util';
import { MetaRpcTerminalLockService } from './metarpc-terminal-lock.service';

function makeValidSpec(overrides: Partial<SymbolSpecDto> = {}): SymbolSpecDto {
  return {
    canonicalSymbol: 'XAUUSD',
    brokerSymbol: 'XAUUSD',
    brokerServer: 'MetaQuotes-Demo',
    provider: MarketDataProviderType.METARPC,
    category: SymbolCategory.METALS,
    description: 'Gold vs US Dollar',
    baseCurrency: 'XAU',
    quoteCurrency: 'USD',
    digits: 2,
    point: '0.01',
    tickSize: '0.01',
    tickValue: '1.00',
    contractSize: '100',
    minLot: '0.01',
    maxLot: '100.00',
    lotStep: '0.01',
    defaultSpreadPoints: '25',
    stopsLevelPoints: 0,
    freezeLevelPoints: 0,
    commissionPerLot: '0',
    priceBasis: PriceBasis.BID,
    isEnabled: true,
    isMockSpec: false,
    minEntitlementTier: EntitlementTier.AUTHENTICATED,
    tradingSessions: DEFAULT_XAUUSD_SESSION,
    ...overrides,
  };
}

function makeFakeRedisClient() {
  const strings = new Map<string, { value: string; expiresAtMs: number | null }>();
  const zsets = new Map<string, Array<{ score: number; member: string }>>();
  const getLive = (k: string, nowMs: number) => {
    const entry = strings.get(k);
    if (!entry) return null;
    if (entry.expiresAtMs !== null && nowMs >= entry.expiresAtMs) {
      strings.delete(k);
      return null;
    }
    return entry;
  };

  return {
    async set(key: string, value: string, mode?: string, ttl?: number) {
      const nowMs = Date.now();
      const expiresAtMs =
        mode === 'PX' && typeof ttl === 'number'
          ? nowMs + ttl
          : mode === 'EX' && typeof ttl === 'number'
            ? nowMs + ttl * 1000
            : null;
      strings.set(key, { value, expiresAtMs });
      return 'OK';
    },
    async eval(
      _script: string,
      _numKeys: number,
      windowKey: string,
      cooldownKey: string,
      limitStr: string,
      nowMsStr: string,
      windowMsStr: string,
      member: string,
    ) {
      const nowMs = Number(nowMsStr);
      const limit = Number(limitStr);
      const windowMs = Number(windowMsStr);

      const cdEntry = getLive(cooldownKey, nowMs);
      const cd = cdEntry ? Number(cdEntry.value) : 0;
      if (cd > nowMs) {
        return [0, -1, cd - nowMs];
      }

      const items = (zsets.get(windowKey) ?? []).filter((x) => x.score > nowMs - windowMs);
      if (items.length >= limit) {
        items.sort((a, b) => a.score - b.score);
        zsets.set(windowKey, items);
        const waitMs = Math.max(100, items[0].score + windowMs - nowMs);
        return [0, items.length, waitMs];
      }

      items.push({ score: nowMs, member });
      zsets.set(windowKey, items);
      return [1, items.length, 0];
    },
  };
}

function makeConfigMock(overrides: Record<string, unknown> = {}): AppConfigService {
  const values: Record<string, unknown> = {
    metarpcEnabled: true,
    metarpcConfigured: true,
    mrpcApiKey: 'test-api-key-never-logged',
    metarpcHost: 'mt5.mrpc.pro',
    metarpcPort: 443,
    metarpcServer: 'MetaQuotes-Demo',
    marketBrokerServer: 'MetaQuotes-Demo',
    metarpcLogin: '12345678',
    metarpcInvestorPassword: 'test-investor-password',
    metarpcTerminalId: '11111111-2222-4333-8444-555555555555',
    metarpcAllowTerminalCreation: false,
    metarpcDeleteOnDisconnect: false,
    metarpcDemoOnly: true,
    metarpcReadOnly: true,
    metarpcCallTimeoutMs: 5000,
    metarpcTerminalExpirationMin: 60,
    metarpcLockTtlSec: 30,
    metarpcLockRenewMs: 10000,
    metarpcReconnectMaxMs: 30000,
    metarpcMaxReconnectAttempts: 3,
    metarpcSymbolMap: {},
    enabledSymbols: ['XAUUSD'],
    metarpcSymbolCacheTtlSec: 600,
    metarpcRestMaxRequestsPerMinute: 240,
    metarpcRestReservedRpm: 30,
    keyLevelsRecomputeIntervalMs: 2000,
    keyLevelsMinPrevSessionBars: 2,
    candleMaxLimit: 500,
    marketPriceBasis: PriceBasis.BID,
    quoteDelayedMs: 5000,
    quoteStaleMs: 15000,
    riskUsdToUscRate: 100,
    ...overrides,
  };
  return values as unknown as AppConfigService;
}

function makeDemoAccount(): MetaRpcAccountInfo {
  return {
    login: 12345678,
    currency: 'USD',
    balance: 10000,
    equity: 10000,
    credit: 0,
    margin: 0,
    freeMargin: 10000,
    marginLevel: 0,
    leverage: 100,
    name: 'Demo Trader',
    server: 'MetaQuotes-Demo',
    company: 'MetaQuotes Ltd.',
    tradeMode: 'DEMO',
    tradeModeCode: 0,
    serverTime: 1735430400,
    utcServerShiftMinutes: 120,
    accountTradeAllowed: false,
    accountTradeExpert: false,
    terminalConnected: true,
    terminalTradeAllowed: false,
    isInvestor: true,
  };
}

function makeSymbolParams(name = 'XAUUSD'): MetaRpcSymbolParams {
  return {
    name,
    digits: 2,
    point: 0.01,
    bid: 3600.1,
    ask: 3600.35,
    spread: 25,
    contractSize: 100,
    tickSize: 0.01,
    tickValue: 1,
    volumeMin: 0.01,
    volumeMax: 100,
    volumeStep: 0.01,
    currencyBase: 'XAU',
    currencyProfit: 'USD',
    currencyMargin: 'USD',
    description: 'Gold vs US Dollar',
  };
}

describe('Phase 6.1 MetaRPC rate-limit, symbol cache & key-levels hardening', () => {
  describe('SymbolSpecCache', () => {
    it('serves repeated hits from cache and coalesces 20 concurrent lookups into 1 fetch', async () => {
      let nowMs = 1_700_000_000_000;
      const bus = new MemoryBusService();
      const cache = new SymbolSpecCache(600, bus, () => nowMs);
      let fetchCalls = 0;

      const identity = {
        provider: MarketDataProviderType.METARPC,
        brokerServer: 'MetaQuotes-Demo',
        terminalScopeHash: hashSymbolCacheTerminalScope(
          'MetaQuotes-Demo',
          '11111111-2222-4333-8444-555555555555',
        ),
        canonicalSymbol: 'XAUUSD',
      };

      const key = cache.buildKey(identity);
      expect(key).not.toContain('11111111-2222-4333-8444-555555555555');

      const slowFetch = async () => {
        fetchCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return makeValidSpec();
      };

      const concurrent = await Promise.all(
        Array.from({ length: 20 }, () => cache.getOrFetch(identity, slowFetch)),
      );
      expect(fetchCalls).toBe(1);
      expect(concurrent.every((s) => s?.canonicalSymbol === 'XAUUSD' && s.isStaleSpec === false)).toBe(
        true,
      );

      // Subsequent repeated lookups hit cache directly
      for (let i = 0; i < 5; i += 1) {
        nowMs += 1000;
        const hit = await cache.getOrFetch(identity, slowFetch);
        expect(hit?.isStaleSpec).toBe(false);
      }
      expect(fetchCalls).toBe(1);
      expect(cache.getMetrics()).toMatchObject({
        hits: 5,
        misses: 1,
        inFlightCoalesced: 19,
        staleServes: 0,
      });
    });

    it('refreshes on expiry, marks failed refreshes as STALE, skips invalid specs, and isolates scopes', async () => {
      let nowMs = 1_700_000_000_000;
      const bus = new MemoryBusService();
      const cache = new SymbolSpecCache(600, bus, () => nowMs);
      const scopeA = {
        provider: MarketDataProviderType.METARPC,
        brokerServer: 'MetaQuotes-Demo',
        terminalScopeHash: hashSymbolCacheTerminalScope('MetaQuotes-Demo', 'term-A'),
        canonicalSymbol: 'XAUUSD',
      };
      const scopeB = {
        ...scopeA,
        terminalScopeHash: hashSymbolCacheTerminalScope('MetaQuotes-Demo', 'term-B'),
      };

      await cache.getOrFetch(scopeA, async () => makeValidSpec({ defaultSpreadPoints: '25' }));
      const fetchedAtOriginal = new Date(nowMs).toISOString();

      // Different terminal scope must NOT share scope A's cached spec
      await cache.getOrFetch(scopeB, async () => makeValidSpec({ defaultSpreadPoints: '40' }));
      const bSpec = await cache.getOrFetch(scopeB, async () => {
        throw new Error('should hit cache');
      });
      expect(bSpec?.defaultSpreadPoints).toBe('40');

      // Invalid specs must never be cached
      expect(isValidSymbolSpecForCaching(makeValidSpec({ contractSize: '0' }))).toBe(false);
      expect(isValidSymbolSpecForCaching(makeValidSpec({ minLot: '10', maxLot: '1' }))).toBe(false);
      expect(await cache.put({ ...scopeA, canonicalSymbol: 'BAD' }, makeValidSpec({ contractSize: '0' }))).toBe(false);
      expect(cache.getMetrics().invalidSkipped).toBe(1);

      // Advance past TTL and simulate upstream failure -> explicit STALE fallback
      nowMs += 601_000;
      const stale = await cache.getOrFetch(scopeA, async () => {
        throw new Error('broker timeout');
      });
      expect(stale?.isStaleSpec).toBe(true);
      expect(stale?.specFetchedAt).toBe(fetchedAtOriginal);
      expect(cache.getMetrics().staleServes).toBe(1);

      // Scope B remains unaffected when scope A is invalidated
      await cache.invalidateScope({
        provider: MarketDataProviderType.METARPC,
        brokerServer: 'MetaQuotes-Demo',
        terminalScopeHash: scopeA.terminalScopeHash,
      });
      const bStillFresh = await cache.getOrFetch(scopeB, async () => {
        throw new Error('scope B should remain intact');
      });
      expect(bStillFresh?.defaultSpreadPoints).toBe('40');
      expect(bStillFresh?.isStaleSpec).toBe(true); // expired after +601s
    });
  });

  describe('RiskService stale specification safety', () => {
    it('rejects risk calculations when cached broker symbol specs are STALE', async () => {
      const staleSpec = makeValidSpec({
        isStaleSpec: true,
        specFetchedAt: '2026-12-29T00:00:00.000Z',
      });
      const symbolsService = {
        getSymbolOrThrow: jest.fn().mockResolvedValue(staleSpec),
      } as unknown as SymbolsService;
      const marketData = {
        getStatus: jest.fn(),
        getLatestQuoteSync: jest.fn(),
      } as unknown as MarketDataService;
      const riskService = new RiskService(
        symbolsService,
        marketData,
        new CurrencyConversionService(makeConfigMock()),
        new PositionSizingService(),
      );

      await expect(
        riskService.estimate({
          symbol: 'XAUUSD',
          direction: 'BUY' as never,
          mode: 'PERCENT' as never,
          entryPrice: '3600.00',
          stopLossPrice: '3590.00',
          accountEquity: '10000',
          accountCurrency: 'USD',
          accountCurrencyConfirmed: true,
          riskPercentage: '1',
          includeSpreadCost: true,
          includeCommission: false,
        }),
      ).rejects.toMatchObject({
        code: ErrorCode.RISK_SPEC_UNAVAILABLE,
        status: HttpStatus.SERVICE_UNAVAILABLE,
      });
    });
  });

  describe('MetaRpcRateLimiterService', () => {
    it('coordinates quota across instances, reserves CRITICAL headroom, and parses provider throttle signals', async () => {
      const fakeRedis = makeFakeRedisClient();
      const redisBus = {
        mode: 'redis' as const,
        getCommandClient: () => fakeRedis,
      } as unknown as MemoryBusService;

      const config = makeConfigMock({
        metarpcRestMaxRequestsPerMinute: 12,
        metarpcRestReservedRpm: 2,
      });
      const instanceA = new MetaRpcRateLimiterService(config, redisBus);
      const instanceB = new MetaRpcRateLimiterService(config, redisBus);
      const minuteBase = 1_700_000_040_000;
      const tBefore = minuteBase + 59_900;
      const tAfter = minuteBase + 60_050;

      // 10 NORMAL calls across two instances straddling a minute boundary succeed (limit 12 - 2 reserved = 10)
      for (let i = 0; i < 5; i += 1) {
        await instanceA.acquireSlot({
          server: 'MetaQuotes-Demo',
          terminalId: 'secret-tid-1',
          endpoint: '/SymbolParamsMany',
          priority: 'NORMAL',
          deadlineMs: 200,
          nowFn: () => tBefore,
        });
        await instanceB.acquireSlot({
          server: 'MetaQuotes-Demo',
          terminalId: 'secret-tid-1',
          endpoint: '/SymbolParamsMany',
          priority: 'NORMAL',
          deadlineMs: 200,
          nowFn: () => tAfter,
        });
      }

      // 11th NORMAL call right after minute rollover MUST STILL fail (no boundary burst!)
      await expect(
        instanceA.acquireSlot({
          server: 'MetaQuotes-Demo',
          terminalId: 'secret-tid-1',
          endpoint: '/SymbolParamsMany',
          priority: 'NORMAL',
          deadlineMs: 200,
          nowFn: () => tAfter + 10,
        }),
      ).rejects.toMatchObject({
        code: ErrorCode.RATE_LIMITED,
        status: HttpStatus.TOO_MANY_REQUESTS,
      });

      // Reserved headroom still allows 2 CRITICAL calls
      await instanceB.acquireSlot({
        server: 'MetaQuotes-Demo',
        terminalId: 'secret-tid-1',
        endpoint: '/CheckConnect',
        priority: 'CRITICAL',
        deadlineMs: 200,
        nowFn: () => tAfter + 10,
      });
      await instanceA.acquireSlot({
        server: 'MetaQuotes-Demo',
        terminalId: 'secret-tid-1',
        endpoint: '/QuoteHistory/Bars',
        priority: 'CRITICAL',
        deadlineMs: 200,
        nowFn: () => tAfter + 10,
      });

      // After sliding 60s window expires past tBefore, NORMAL calls succeed again
      await instanceA.acquireSlot({
        server: 'MetaQuotes-Demo',
        terminalId: 'secret-tid-1',
        endpoint: '/SymbolParamsMany',
        priority: 'NORMAL',
        deadlineMs: 200,
        nowFn: () => tBefore + 60_001,
      });

      // Metrics never contain raw terminal ID
      const metricsStr = JSON.stringify(instanceA.getMetrics(tAfter + 10));
      expect(metricsStr).not.toContain('secret-tid-1');
      expect(instanceA.getMetrics(tAfter + 10).rateLimitRejectionsLocal).toBe(1);

      // Helper parsers
      expect(isProviderThrottleSignal(429, null, '')).toBe(true);
      expect(isProviderThrottleSignal(200, 'TERMINAL_RATE_LIMIT_EXCEEDED', '')).toBe(true);
      expect(
        parseProviderRetryAfterMs(
          null,
          'More than 300 calls to this terminal in one minute. The call was not made; retry after 1 s.',
        ),
      ).toBe(1000);
      expect(parseProviderRetryAfterMs('3', null)).toBe(3000);
    });

    it('fails closed when Redis mode is active and Redis is unavailable', async () => {
      const brokenRedisBus = {
        mode: 'redis' as const,
        getCommandClient: () => null,
      } as unknown as MemoryBusService;
      const limiter = new MetaRpcRateLimiterService(makeConfigMock(), brokenRedisBus);

      await expect(
        limiter.acquireSlot({
          server: 'MetaQuotes-Demo',
          terminalId: 'secret-tid-2',
          endpoint: '/SymbolParamsMany',
          priority: 'NORMAL',
          deadlineMs: 200,
        }),
      ).rejects.toThrow(AppException);
      expect(limiter.getMetrics().rateLimitRejectionsRedis).toBe(1);
    });
  });

  describe('MetaRpcRestReadOnlyAdapter throttle handling', () => {
    it('retries bounded times on HTTP 200 TERMINAL_RATE_LIMIT_EXCEEDED and stops on HTTP 429 exhaustion', async () => {
      const bus = new MemoryBusService();
      const limiter = new MetaRpcRateLimiterService(makeConfigMock(), bus);
      const sleeps: number[] = [];

      let callCount = 0;
      const fetchFn = jest.fn(async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => null },
            text: async () =>
              JSON.stringify({
                error: {
                  errorCode: 'TERMINAL_RATE_LIMIT_EXCEEDED',
                  errorMessage:
                    'More than 300 calls to this terminal in one minute. The call was not made; retry after 1 s.',
                },
              }),
          };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          text: async () =>
            JSON.stringify({
              data: {
                state: 'CONNECTED',
                isConnected: true,
                isAlive: true,
                apiIsAlive: true,
                server: 'MetaQuotes-Demo',
                account: 12345678,
                sessionChangedDuringCall: false,
              },
            }),
        };
      }) as unknown as typeof fetch;

      const adapter = new MetaRpcRestReadOnlyAdapter(makeConfigMock(), {
        fetchFn,
        rateLimiter: limiter,
        sleepFn: async (ms) => {
          sleeps.push(ms);
        },
      });
      // Inject terminal ID without calling ConnectEx
      (adapter as unknown as { terminalId: string }).terminalId =
        '11111111-2222-4333-8444-555555555555';

      const state = await adapter.getConnectState();
      expect(state.isConnected).toBe(true);
      expect(callCount).toBe(2);
      expect(sleeps.length).toBe(1);
      expect(limiter.getMetrics().rateLimitRejectionsProvider).toBe(1);
      expect(classifyMetaRpcEndpointPriority('/CheckConnect')).toBe('CRITICAL');
      expect(classifyMetaRpcEndpointPriority('/SymbolParamsMany')).toBe('NORMAL');

      // Now verify HTTP 429 exhausts MAX_THROTTLE_RETRIES=2 (3 attempts max, zero retry storm)
      const fetch429 = jest.fn(async () => ({
        ok: false,
        status: 429,
        headers: { get: (h: string) => (h.toLowerCase() === 'retry-after' ? '1' : null) },
        text: async () => 'Too Many Requests',
      })) as unknown as typeof fetch;
      const adapter429 = new MetaRpcRestReadOnlyAdapter(makeConfigMock(), {
        fetchFn: fetch429,
        rateLimiter: new MetaRpcRateLimiterService(makeConfigMock(), new MemoryBusService()),
        sleepFn: async () => undefined,
      });
      (adapter429 as unknown as { terminalId: string }).terminalId =
        '11111111-2222-4333-8444-555555555555';

      await expect(adapter429.getConnectState()).rejects.toMatchObject({
        code: ErrorCode.RATE_LIMITED,
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
      expect(fetch429).toHaveBeenCalledTimes(3);
    });
  });

  describe('MetaRpcMarketDataProvider caching & unthrottled tick stream', () => {
    it('fetches symbol spec once across repeated lookups while live ticks stream unthrottled', async () => {
      const bus = new MemoryBusService();
      const metrics = new MetricsService();
      const tickHolder: {
        cb: ((q: { symbol: string; bid: number; ask: number; time: number }) => void) | null;
      } = { cb: null };
      const client: Partial<MetaRpcReadOnlyClient> = {
        adapterKind: 'OFFICIAL_REST_API',
        attachExistingTerminal: jest.fn().mockResolvedValue({
          connectState: {
            state: 'CONNECTED',
            isConnected: true,
            isAlive: true,
            apiIsAlive: true,
            server: 'MetaQuotes-Demo',
            account: 12345678,
            sessionChangedDuringCall: false,
          },
          health: {
            isAlive: true,
            hasAuthorizationError: false,
            apiIsAlive: true,
            terminalConnected: true,
          },
          account: makeDemoAccount(),
        }),
        getSymbolParams: jest.fn().mockResolvedValue(makeSymbolParams('XAUUSD')),
        streamTicks: jest.fn((_syms, onQuote) => {
          tickHolder.cb = onQuote;
          return { unsubscribe: jest.fn() };
        }),
        disconnect: jest.fn().mockResolvedValue(undefined),
        closeChannelOnly: jest.fn(),
      };
      const lockService = {
        acquire: jest.fn().mockResolvedValue({ key: 'lock', token: 'tok' }),
        renew: jest.fn().mockResolvedValue(true),
        release: jest.fn().mockResolvedValue(undefined),
      } as unknown as MetaRpcTerminalLockService;

      const provider = new MetaRpcMarketDataProvider(
        makeConfigMock(),
        client as MetaRpcReadOnlyClient,
        lockService,
        bus,
        metrics,
      );
      await provider.connect();
      await provider.subscribeTicks(['XAUUSD']);

      const receivedTicks: number[] = [];
      provider.onTick((t) => receivedTicks.push(Number(t.bid)));

      // Repeated symbol lookups hit cache (only 1 getSymbolParams call)
      for (let i = 0; i < 30; i += 1) {
        const spec = await provider.getSymbol('XAUUSD');
        expect(spec?.canonicalSymbol).toBe('XAUUSD');
      }
      expect(client.getSymbolParams).toHaveBeenCalledTimes(1);

      // 20 live ticks flow directly without touching getSymbolParams or REST limiter
      const baseNow = Date.now();
      for (let i = 0; i < 20; i += 1) {
        tickHolder.cb?.({
          symbol: 'XAUUSD',
          bid: 3600 + i * 0.1,
          ask: 3600.25 + i * 0.1,
          time: baseNow + i * 50,
        });
      }
      expect(receivedTicks.length).toBe(20);
      expect(client.getSymbolParams).toHaveBeenCalledTimes(1);

      const prom = metrics.renderPrometheus();
      expect(prom).toContain('buihelp_symbol_cache_hits_total 29');
      expect(prom).toContain('buihelp_symbol_cache_misses_total 1');
      expect(prom).not.toContain('test-api-key-never-logged');
      expect(prom).not.toContain('test-investor-password');
      expect(prom).not.toContain('11111111-2222-4333-8444-555555555555');
      expect(prom).not.toContain('12345678');
      await provider.disconnect();
    });
  });

  describe('HealthController /metrics access protection', () => {
    it('enforces METRICS_TOKEN when configured and restricts unauthenticated production scraping to private/loopback IPs', () => {
      const metrics = new MetricsService();
      const dummyPrisma = {} as never;
      const dummyBus = new MemoryBusService();

      const tokenCtrl = new HealthController(
        { metricsToken: 's3cr3t-metrics-tok', isProduction: true } as AppConfigService,
        dummyPrisma,
        dummyBus,
        metrics,
      );
      expect(() => tokenCtrl.getMetrics({ headers: {}, socket: {} } as never)).toThrow(AppException);
      expect(() =>
        tokenCtrl.getMetrics({ headers: { 'x-metrics-token': 'wrong' }, socket: {} } as never),
      ).toThrow(AppException);
      expect(
        tokenCtrl.getMetrics({
          headers: { 'x-metrics-token': 's3cr3t-metrics-tok' },
          socket: {},
        } as never),
      ).toContain('buihelp_metarpc_rest_requests_per_minute');
      expect(
        tokenCtrl.getMetrics({
          headers: { authorization: 'Bearer s3cr3t-metrics-tok' },
          socket: {},
        } as never),
      ).toContain('buihelp_symbol_cache_hits_total');

      const prodIpCtrl = new HealthController(
        { metricsToken: '', isProduction: true } as AppConfigService,
        dummyPrisma,
        dummyBus,
        metrics,
      );
      expect(() =>
        prodIpCtrl.getMetrics({
          headers: { 'x-forwarded-for': '203.0.113.10' },
          socket: { remoteAddress: '10.0.0.2' },
        } as never),
      ).toThrow(AppException);
      expect(
        prodIpCtrl.getMetrics({
          headers: {},
          socket: { remoteAddress: '::ffff:127.0.0.1' },
        } as never),
      ).toContain('buihelp_metarpc_rest_requests_per_minute');
    });
  });

  describe('KeyLevelsService coalescing & immediate closed/correction handling', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('coalesces sustained 5 ticks/sec forming updates, runs closed/corrected immediately, and keeps current high/low accurate', async () => {
      const bus = new MemoryBusService();
      const metrics = new MetricsService();
      const spec = makeValidSpec();
      const symbolsService = {
        listSymbols: jest.fn().mockResolvedValue([spec]),
        getSymbolOrThrow: jest.fn().mockResolvedValue(spec),
        getProviderMeta: jest.fn().mockReturnValue({
          provider: MarketDataProviderType.METARPC,
          brokerServer: 'MetaQuotes-Demo',
          isSimulated: false,
        }),
      } as unknown as SymbolsService;

      let latestHigh = 3605;
      const baseSec = Math.floor(Date.UTC(2026, 11, 29, 10, 0, 0) / 1000);
      const marketData = {
        getCandlesWithMeta: jest.fn(async () => ({
          candles: [
            {
              time: baseSec - 86400,
              open: 3590,
              high: 3600,
              low: 3580,
              close: 3595,
              volume: 100,
              isClosed: true,
            },
            {
              time: baseSec - 86400 + 300,
              open: 3595,
              high: 3602,
              low: 3585,
              close: 3598,
              volume: 100,
              isClosed: true,
            },
            {
              time: baseSec,
              open: 3598,
              high: latestHigh,
              low: 3597,
              close: latestHigh - 0.5,
              volume: 50,
              isClosed: false,
            },
          ],
          meta: {
            source: MarketDataProviderType.METARPC,
            isSimulated: false,
            priceBasis: PriceBasis.BID,
            serverTimeMsc: (baseSec + 60) * 1000,
            lastUpdatedMsc: (baseSec + 60) * 1000,
          },
        })),
      } as unknown as MarketDataService;

      const published: string[] = [];
      await bus.subscribe('market:key-levels:XAUUSD', (_ch, payload) => {
        published.push(payload);
      });

      const service = new KeyLevelsService(
        makeConfigMock({ keyLevelsRecomputeIntervalMs: 2000 }),
        symbolsService,
        marketData,
        bus,
        metrics,
      );
      await service.onModuleInit();

      // Simulate 25 forming updates over ~5 seconds (5 ticks/sec) with rising highs
      const ch = MARKET_CHANNELS.candle('XAUUSD', Timeframe.M5);
      for (let i = 0; i < 25; i += 1) {
        latestHigh = 3605 + i;
        const evt: MarketCandleEvent = {
          symbol: 'XAUUSD',
          timeframe: Timeframe.M5,
          source: MarketDataProviderType.METARPC,
          marketStatus: MarketStatus.OPEN,
          priceBasis: PriceBasis.BID,
          isSimulated: false,
          connectionState: ConnectionState.LIVE,
          sequence: i + 1,
          isClosed: false,
          candle: {
            time: baseSec,
            open: 3598,
            high: latestHigh,
            low: 3597,
            close: latestHigh - 0.5,
            volume: 50 + i,
            isClosed: false,
          },
        };
        await bus.publish(ch, JSON.stringify(evt));
        if (i % 5 === 4) {
          await jest.advanceTimersByTimeAsync(1000);
        }
      }
      await jest.advanceTimersByTimeAsync(2500);

      const statsAfterForming = metrics.getKeyLevelsStats();
      expect(statsAfterForming.recomputeCount).toBeLessThanOrEqual(6);
      expect(statsAfterForming.coalescedCount).toBeGreaterThanOrEqual(19);
      const lastDto = JSON.parse(published[published.length - 1]).keyLevels;
      expect(lastDto.currentSession.high).toBe(3629);

      // Closed candle runs immediately without waiting 2000ms
      const beforeClosed = metrics.getKeyLevelsStats().recomputeCount;
      latestHigh = 3650;
      await bus.publish(
        ch,
        JSON.stringify({
          symbol: 'XAUUSD',
          timeframe: Timeframe.M5,
          isClosed: true,
          candle: { time: baseSec, open: 3598, high: 3650, low: 3597, close: 3648, volume: 100, isClosed: true },
        }),
      );
      await Promise.resolve();
      expect(metrics.getKeyLevelsStats().recomputeCount).toBe(beforeClosed + 1);

      // Candle correction also runs immediately
      const beforeCorr = metrics.getKeyLevelsStats().recomputeCount;
      await bus.publish(
        MARKET_CHANNELS.candleCorrection('XAUUSD', Timeframe.M5),
        JSON.stringify({
          symbol: 'XAUUSD',
          timeframe: Timeframe.M5,
          source: MarketDataProviderType.METARPC,
        }),
      );
      for (let i = 0; i < 10; i += 1) {
        await Promise.resolve();
      }
      expect(metrics.getKeyLevelsStats().recomputeCount).toBe(beforeCorr + 1);

      await service.onModuleDestroy();
    });

    it('prevents overlapping concurrent recomputations', async () => {
      const bus = new MemoryBusService();
      const metrics = new MetricsService();
      const spec = makeValidSpec();
      const symbolsService = {
        listSymbols: jest.fn().mockResolvedValue([spec]),
        getSymbolOrThrow: jest.fn().mockResolvedValue(spec),
        getProviderMeta: jest.fn().mockReturnValue({
          provider: MarketDataProviderType.METARPC,
          brokerServer: 'MetaQuotes-Demo',
          isSimulated: false,
        }),
      } as unknown as SymbolsService;

      let active = 0;
      let maxActive = 0;
      const firstGate: { resolve: (() => void) | null } = { resolve: null };
      let firstBlocked = false;
      const marketData = {
        getCandlesWithMeta: jest.fn(async () => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          if (!firstBlocked) {
            firstBlocked = true;
            await new Promise<void>((r) => {
              firstGate.resolve = r;
            });
          }
          active -= 1;
          return {
            candles: [],
            meta: {
              source: MarketDataProviderType.METARPC,
              isSimulated: false,
              priceBasis: PriceBasis.BID,
              serverTimeMsc: Date.now(),
              lastUpdatedMsc: null,
            },
          };
        }),
      } as unknown as MarketDataService;

      const service = new KeyLevelsService(
        makeConfigMock({ keyLevelsRecomputeIntervalMs: 500 }),
        symbolsService,
        marketData,
        bus,
        metrics,
      );
      await service.onModuleInit();

      const ch = MARKET_CHANNELS.candle('XAUUSD', Timeframe.M5);
      // Fire 5 immediate closed events while first recompute is blocked
      for (let i = 0; i < 5; i += 1) {
        await bus.publish(ch, JSON.stringify({ symbol: 'XAUUSD', timeframe: Timeframe.M5, isClosed: true }));
      }
      firstGate.resolve?.();
      for (let i = 0; i < 15; i += 1) {
        await Promise.resolve();
      }

      expect(maxActive).toBe(1);
      // 1 initial + 1 single queued rerun (no unbounded burst)
      expect(metrics.getKeyLevelsStats().recomputeCount).toBe(2);
      await service.onModuleDestroy();
    });
  });
});
