import {
  ConnectionState,
  ErrorCode,
  JournalEntrySource,
  MarketDataProviderType,
  Timeframe,
} from '@bui-help/shared-types';
import { HttpStatus } from '@nestjs/common';
import { redactAuditMetadata } from '../../audit/audit-repository.interface';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { CacheAndEventBus } from '../../redis/event-bus.interface';
import {
  MetaRpcMarketDataProvider,
  computeReconnectDelayWithJitter,
} from '../providers/metarpc-market-data.provider';
import { MetaRpcTradingAccountProvider } from '../providers/metarpc-trading-account.provider';
import { DEFAULT_XAUUSD_SESSION, TickNormalizer } from '@bui-help/trading-core';
import {
  assertDemoReadOnlyAccount,
  assertTerminalCreationAllowed,
  deriveDeterministicTerminalGuid,
} from './metarpc-account-guard.util';
import {
  MetaRpcAccountInfo,
  MetaRpcBar,
  MetaRpcHistoryDeal,
  MetaRpcHistoryPosition,
  MetaRpcQuote,
  MetaRpcReadOnlyClient,
  MetaRpcSdkUnavailableAdapter,
  MetaRpcSymbolParams,
  redactMetaRpcSecretText,
} from './metarpc-client.interface';
import {
  buildOverlappingHistoryWindow,
  normalizeMetaRpcClosedPositions,
} from './metarpc-history.util';
import {
  resolveBrokerSymbol,
  resolveCanonicalSymbol,
  validateMetaRpcQuote,
} from './metarpc-symbol.mapper';
import { MetaRpcTerminalLockService } from './metarpc-terminal-lock.service';
import {
  detectEpochUnit,
  normalizeMetaRpcTickTimeMs,
  normalizeMetaRpcUtcSec,
} from './metarpc-time.util';

function makeConfig(overrides: Partial<Record<string, unknown>> = {}): AppConfigService {
  const base: Record<string, unknown> = {
    metarpcEnabled: true,
    metarpcAllowTerminalCreation: false,
    metarpcDemoOnly: true,
    metarpcReadOnly: true,
    mrpcApiKey: 'secret-mrpc-api-key-9999',
    metarpcHost: 'mt5.mrpc.pro',
    metarpcPort: 443,
    metarpcTerminalId: '11111111-2222-5333-8444-555555555555',
    metarpcTerminalExpirationMin: 60,
    metarpcDeleteOnDisconnect: false,
    metarpcServer: 'Lirunex-Demo',
    metarpcLogin: '50012345',
    metarpcInvestorPassword: 'investor-secret-password-8888',
    metarpcSymbolMap: { XAUUSD: 'XAUUSDm' },
    metarpcCallTimeoutMs: 5000,
    metarpcReconnectMaxMs: 2000,
    metarpcMaxReconnectAttempts: 3,
    metarpcLockTtlSec: 30,
    metarpcLockRenewMs: 60000,
    metarpcHistoryMaxLookbackDays: 90,
    metarpcConfigured: true,
    marketBrokerServer: 'Lirunex-Demo',
    enabledSymbols: ['XAUUSD'],
    quoteDelayedMs: 5000,
    quoteStaleMs: 15000,
    ...overrides,
  };
  return base as unknown as AppConfigService;
}

function makeMemoryBus(): CacheAndEventBus {
  const store = new Map<string, string>();
  return {
    mode: 'memory',
    get: async (k) => store.get(k) ?? null,
    set: async (k, v) => {
      store.set(k, v);
    },
    del: async (k) => {
      store.delete(k);
    },
    publish: async () => undefined,
    subscribe: async () => undefined,
    unsubscribe: async () => undefined,
    checkHealth: async () => ({ ok: true, mode: 'memory' }),
    getCommandClient: () => null,
    getRedisAdapterClients: () => null,
  };
}

function makeMockClient(overrides: {
  accountInfo?: Partial<MetaRpcAccountInfo>;
  connectResult?: boolean;
  symbols?: MetaRpcSymbolParams[];
  bars?: MetaRpcBar[];
  positionsHistory?: MetaRpcHistoryPosition[];
  deals?: MetaRpcHistoryDeal[];
} = {}) {
  let tickHandler: ((q: MetaRpcQuote) => void) | null = null;
  let errorHandler: ((e: Error) => void) | null = null;
  const unsubCalls: number[] = [];
  const disconnectCalls: boolean[] = [];

  const defaultAccount: MetaRpcAccountInfo = {
    login: 50012345,
    currency: 'USD',
    balance: 10000,
    equity: 10050,
    credit: 0,
    margin: 250,
    freeMargin: 9800,
    marginLevel: 4020,
    leverage: 500,
    name: 'Demo Trader',
    server: 'Lirunex-Demo',
    company: 'Test Broker',
    tradeMode: 'DEMO',
    tradeModeCode: 0,
    serverTime: 1760000000 + 10800,
    serverTimeUtc: 1760000000,
    utcServerShiftMinutes: 180,
    ...overrides.accountInfo,
  };

  const defaultSymbols: MetaRpcSymbolParams[] = overrides.symbols ?? [
    {
      name: 'XAUUSDm',
      digits: 2,
      point: 0.01,
      bid: 3650.1,
      ask: 3650.35,
      spread: 25,
      contractSize: 100,
      tickSize: 0.01,
      tickValue: 1,
      volumeMin: 0.01,
      volumeMax: 100,
      volumeStep: 0.01,
      stopsLevel: 10,
      freezeLevel: 5,
      currencyBase: 'XAU',
      currencyProfit: 'USD',
      exists: true,
    },
  ];

  const client: MetaRpcReadOnlyClient = {
    adapterKind: 'MOCK',
    connect: jest.fn(async () => overrides.connectResult ?? true),
    disconnect: jest.fn(async (del: boolean) => {
      disconnectCalls.push(del);
    }),
    closeChannelOnly: jest.fn(),
    getAccountSummary: jest.fn(async () => defaultAccount),
    getSymbolParamsMany: jest.fn(async () => defaultSymbols),
    getSymbolParams: jest.fn(async (s: string) => defaultSymbols.find((p) => p.name === s) ?? null),
    ensureSymbol: jest.fn(async (s: string) => ({
      symbol: s,
      bid: 3650.1,
      ask: 3650.35,
      time: Date.now(),
    })),
    getSymbolTick: jest.fn(async (s: string) => ({
      symbol: s,
      bid: 3650.1,
      ask: 3650.35,
      time: Date.now(),
    })),
    priceHistory: jest.fn(async () => overrides.bars ?? []),
    streamTicks: jest.fn((_syms, onTick, onErr) => {
      tickHandler = onTick;
      errorHandler = onErr;
      return {
        unsubscribe: () => {
          unsubCalls.push(Date.now());
        },
      };
    }),
    getOpenedOrders: jest.fn(async () => ({
      positions: [
        {
          ticket: '90071992547409931',
          symbol: 'XAUUSDm',
          type: 0,
          volume: 0.1,
          priceOpen: 3640.0,
          priceCurrent: 3650.1,
          stopLoss: 3630.0,
          takeProfit: 3670.0,
          swap: -0.5,
          profit: 101.0,
          commission: -0.7,
          magic: '0',
          comment: 'readonly',
          openTime: 1760000000 + 10800,
          openTimeUtc: 1760000000,
        },
      ],
      orders: [],
    })),
    getPositionsHistory: jest.fn(async () => overrides.positionsHistory ?? []),
    getOrderHistory: jest.fn(async () => ({ deals: overrides.deals ?? [] })),
  };

  return {
    client,
    unsubCalls,
    disconnectCalls,
    emitTick: (q: MetaRpcQuote) => tickHandler?.(q),
    emitError: (e: Error) => errorHandler?.(e),
  };
}

describe('Phase 6.1 MetaRPC provider-independent architecture', () => {
  it('fails closed with UNCONFIGURED while SDK LICENSE review is unresolved', async () => {
    const unavailable = new MetaRpcSdkUnavailableAdapter();
    const lock = new MetaRpcTerminalLockService(makeMemoryBus());
    const provider = new MetaRpcMarketDataProvider(makeConfig(), unavailable, lock);

    expect(provider.getHealth().connectionState).toBe(ConnectionState.UNCONFIGURED);
    expect(provider.getHealth().isSimulated).toBe(false);
    await expect(provider.connect()).rejects.toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
      response: { code: ErrorCode.PROVIDER_NOT_CONFIGURED },
    });
  });

  it('reports UNCONFIGURED when credentials are missing', async () => {
    const { client } = makeMockClient();
    const lock = new MetaRpcTerminalLockService(makeMemoryBus());
    const provider = new MetaRpcMarketDataProvider(
      makeConfig({ metarpcConfigured: false, mrpcApiKey: '' }),
      client,
      lock,
    );

    expect(provider.getHealth().connectionState).toBe(ConnectionState.UNCONFIGURED);
    await expect(provider.connect()).rejects.toBeInstanceOf(AppException);
    expect(client.connect).not.toHaveBeenCalled();
  });

  it('rejects REAL, CONTEST, UNKNOWN, and mismatched server/login accounts', () => {
    const base: MetaRpcAccountInfo = {
      login: 50012345,
      currency: 'USD',
      balance: 1000,
      equity: 1000,
      credit: 0,
      margin: 0,
      freeMargin: 1000,
      marginLevel: 0,
      leverage: 100,
      name: 'Acct',
      server: 'Lirunex-Demo',
      company: 'Broker',
      tradeMode: 'DEMO',
      tradeModeCode: 0,
      serverTime: 1760000000,
    };

    expect(() =>
      assertDemoReadOnlyAccount(
        { ...base, tradeMode: 'REAL', tradeModeCode: 2 },
        { login: '50012345', server: 'Lirunex-Demo', demoOnly: true, readOnly: true },
      ),
    ).toThrow(AppException);

    expect(() =>
      assertDemoReadOnlyAccount(
        { ...base, tradeMode: 'CONTEST', tradeModeCode: 1 },
        { login: '50012345', server: 'Lirunex-Demo', demoOnly: true, readOnly: true },
      ),
    ).toThrow(AppException);

    expect(() =>
      assertDemoReadOnlyAccount(
        { ...base, tradeMode: 'UNKNOWN', tradeModeCode: 99 },
        { login: '50012345', server: 'Lirunex-Demo', demoOnly: true, readOnly: true },
      ),
    ).toThrow(AppException);

    expect(() =>
      assertDemoReadOnlyAccount(base, {
        login: '99999999',
        server: 'Lirunex-Demo',
        demoOnly: true,
        readOnly: true,
      }),
    ).toThrow(AppException);

    expect(() =>
      assertDemoReadOnlyAccount(base, {
        login: '50012345',
        server: 'Other-Demo',
        demoOnly: true,
        readOnly: true,
      }),
    ).toThrow(AppException);
  });

  it('prevents accidental terminal creation and duplicate connections across instances', async () => {
    expect(() =>
      assertTerminalCreationAllowed({
        configuredTerminalId: '',
        allowTerminalCreation: false,
      }),
    ).toThrow(AppException);

    const g1 = deriveDeterministicTerminalGuid('Lirunex-Demo', '50012345');
    const g2 = deriveDeterministicTerminalGuid('lirunex-demo', 50012345);
    expect(g1).toBe(g2);
    expect(g1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const sharedLock = new MetaRpcTerminalLockService(makeMemoryBus());
    const cfg = makeConfig();
    const m1 = makeMockClient();
    const m2 = makeMockClient();
    const p1 = new MetaRpcMarketDataProvider(cfg, m1.client, sharedLock);
    const p2 = new MetaRpcMarketDataProvider(cfg, m2.client, sharedLock);

    await p1.connect();
    await expect(p2.connect()).rejects.toMatchObject({
      status: HttpStatus.CONFLICT,
      response: { details: expect.objectContaining({ reason: 'DUPLICATE_TERMINAL_LOCKED' }) },
    });
    expect(m2.client.connect).not.toHaveBeenCalled();

    await p1.disconnect();
    // After p1 releases lock, p2 can acquire cleanly.
    await p2.connect();
    await p2.disconnect();
  });

  it('verifies timestamps safely and refuses DST-ambiguous historical offset subtraction', () => {
    expect(detectEpochUnit(1760000000)).toBe('SECONDS');
    expect(detectEpochUnit(1760000000123)).toBe('MILLISECONDS');
    expect(detectEpochUnit(0)).toBe('INVALID');

    const nowMs = 1760000005000;
    expect(normalizeMetaRpcTickTimeMs(1760000000, nowMs).ok).toBe(false); // seconds as ms rejected
    expect(normalizeMetaRpcTickTimeMs(nowMs + 20_000, nowMs).ok).toBe(false); // future rejected
    expect(normalizeMetaRpcTickTimeMs(1760000004000, nowMs)).toMatchObject({
      ok: true,
      utcMs: 1760000004000,
      source: 'EXPLICIT_UTC',
    });

    // Explicit UTC always preferred.
    expect(
      normalizeMetaRpcUtcSec({
        explicitUtcSec: 1760000000,
        serverLocalSec: 1760010800,
        utcServerShiftMinutes: 180,
      }),
    ).toMatchObject({ ok: true, utcSec: 1760000000, source: 'EXPLICIT_UTC' });

    // Missing explicit UTC without verified DST window MUST fail instead of fabricating timestamps.
    expect(
      normalizeMetaRpcUtcSec({
        serverLocalSec: 1760010800,
        utcServerShiftMinutes: 180,
      }),
    ).toMatchObject({ ok: false, source: 'UNSUPPORTED_DST_AMBIGUOUS' });

    // Missing explicit UTC far outside reference window MUST fail (DST-unsafe).
    expect(
      normalizeMetaRpcUtcSec({
        serverLocalSec: 1750000000,
        utcServerShiftMinutes: 180,
        verifiedOffsetWindow: { referenceServerTimeSec: 1760010800, maxAgeSeconds: 3600 },
      }),
    ).toMatchObject({ ok: false, source: 'UNSUPPORTED_DST_AMBIGUOUS' });

    // Live check within safe short window may derive UTC explicitly tagged.
    expect(
      normalizeMetaRpcUtcSec({
        serverLocalSec: 1760010800,
        utcServerShiftMinutes: 180,
        verifiedOffsetWindow: { referenceServerTimeSec: 1760010800, maxAgeSeconds: 300 },
      }),
    ).toMatchObject({ ok: true, utcSec: 1760000000, source: 'VERIFIED_OFFSET_DERIVED' });
  });

  it('streams ticks, enforces stale/crossed validation, cleans up streams, and skips DST-unsafe bars', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { client, unsubCalls, disconnectCalls, emitTick, emitError } = makeMockClient({
      bars: [
        {
          time: nowSec - 300 + 10800,
          timeUtc: nowSec - 300,
          open: 3648,
          high: 3652,
          low: 3647,
          close: 3650,
          tickVolume: 120,
          spread: 25,
        },
        {
          // No timeUtc -> must be skipped safely!
          time: nowSec - 86400 * 120,
          open: 3500,
          high: 3510,
          low: 3495,
          close: 3505,
          tickVolume: 90,
          spread: 25,
        },
      ],
    });

    const lock = new MetaRpcTerminalLockService(makeMemoryBus());
    const provider = new MetaRpcMarketDataProvider(makeConfig(), client, lock);

    const receivedTicks: unknown[] = [];
    const connEvents: Array<{ connected: boolean; reconnected?: boolean }> = [];
    provider.onTick((t) => receivedTicks.push(t));
    provider.onConnectionChange((e) => connEvents.push(e));

    await provider.connect();
    // Must NOT claim LIVE before receiving a validated fresh tick.
    expect(provider.getHealth().connectionState).toBe(ConnectionState.CONNECTING);

    const specs = await provider.getSymbols();
    expect(specs).toHaveLength(1);
    expect(specs[0].canonicalSymbol).toBe('XAUUSD');
    expect(specs[0].brokerSymbol).toBe('XAUUSDm');
    expect(specs[0].provider).toBe(MarketDataProviderType.METARPC);
    expect(specs[0].isMockSpec).toBe(false);
    expect((specs[0].tradingSessions.description ?? '').toLowerCase()).not.toContain('mock');

    const candles = await provider.getHistoricalCandles('XAUUSD', Timeframe.M5, 100);
    expect(candles).toHaveLength(1);
    expect(candles[0].time).toBe(nowSec - 300);
    expect(candles[0].isClosed).toBe(true);

    await provider.subscribeTicks(['XAUUSD']);

    // Crossed quote rejected.
    emitTick({ symbol: 'XAUUSDm', bid: 3655, ask: 3650, time: Date.now() });
    expect(receivedTicks).toHaveLength(0);

    // Valid fresh tick transitions to LIVE.
    emitTick({ symbol: 'XAUUSDm', bid: 3650.2, ask: 3650.45, time: Date.now() });
    expect(receivedTicks).toHaveLength(1);
    expect(provider.getHealth().connectionState).toBe(ConnectionState.LIVE);

    // Stale quote validation check.
    expect(
      validateMetaRpcQuote({
        quote: { symbol: 'XAUUSDm', bid: 3650.2, ask: 3650.45, time: Date.now() - 30_000 },
        expectedBrokerSymbol: 'XAUUSDm',
        digits: 2,
        delayedMs: 5000,
        staleMs: 15000,
      }),
    ).toMatchObject({ ok: true, freshness: 'STALE' });

    // Stream error transitions to DISCONNECTED and unsubscribes on teardown.
    emitError(new Error('stream dropped'));
    expect(provider.getHealth().connectionState).toBe(ConnectionState.DISCONNECTED);
    expect(connEvents.some((e) => e.connected === false)).toBe(true);

    await provider.disconnect();
    expect(unsubCalls.length).toBeGreaterThanOrEqual(1);
    // Shared configured terminalId must NEVER receive GET /Disconnect on shutdown/redeploy.
    expect(disconnectCalls).toEqual([]);

    expect(resolveBrokerSymbol('XAUUSD', { XAUUSD: 'XAUUSDm' })).toBe('XAUUSDm');
    expect(resolveCanonicalSymbol('XAUUSDm', { XAUUSD: 'XAUUSDm' })).toBe('XAUUSD');
  });

  it('handles overlapping OPEN_TIME history windows, balance exclusion, dedupe, single fee deduction, and blocks mutations', async () => {
    const requestedFrom = new Date('2026-12-10T00:00:00Z');
    const requestedTo = new Date('2026-12-20T00:00:00Z');
    const window = buildOverlappingHistoryWindow({
      requestedFromUtc: requestedFrom,
      requestedToUtc: requestedTo,
      filterBasis: 'OPEN_TIME',
      maxLookbackDays: 90,
      openTimeOverlapDays: 30,
    });
    expect(window.queryFromUtc.getTime()).toBeLessThan(requestedFrom.getTime());

    // Position opened BEFORE requestedFrom (Dec 1) and closed INSIDE window (Dec 12).
    const pos: MetaRpcHistoryPosition = {
      ticket: '90071992547409931',
      symbol: 'XAUUSDm',
      type: 0,
      volume: 1.0,
      openTime: 0,
      closeTime: 0,
      openTimeUtc: Math.floor(new Date('2026-12-01T10:00:00Z').getTime() / 1000),
      closeTimeUtc: Math.floor(new Date('2026-12-12T15:00:00Z').getTime() / 1000),
      openPrice: 3600,
      closePrice: 3610,
      stopLoss: 3590,
      takeProfit: 3620,
      profit: 200,
      commission: -7,
      swap: -3,
      fee: -1,
      magic: '0',
      comment: null,
    };

    const balanceDeal: MetaRpcHistoryDeal = {
      ticket: '1',
      symbol: '',
      type: 2, // BALANCE deposit — must be excluded from trade P/L
      entry: 0,
      volume: 0,
      price: 0,
      profit: 5000,
      commission: 0,
      swap: 0,
      fee: 0,
      positionId: '0',
      comment: 'deposit',
      time: 0,
      timeUtc: Math.floor(new Date('2026-12-01T00:00:00Z').getTime() / 1000),
    };

    const res = normalizeMetaRpcClosedPositions({
      positions: [pos, pos], // duplicate input row must deduplicate cleanly
      deals: [balanceDeal],
      brokerServer: 'Lirunex-Demo',
      login: '50012345',
      accountCurrency: 'USD',
      requestedFromUtc: requestedFrom,
      requestedToUtc: requestedTo,
    });

    expect(res.records).toHaveLength(1);
    expect(res.deduplicatedCount).toBe(1);
    expect(res.skippedBalanceDeals).toBe(1);
    expect(res.records[0].source).toBe(JournalEntrySource.AUTHORIZED_BROKER_HISTORY);
    // 200 + (-7) + (-3) + (-1) = 189.0000 (fees deducted EXACTLY once!)
    expect(res.records[0].netProfit).toBe('189.0000');

    // Read-only TradingAccountProvider ALWAYS blocks execution mutations.
    const { client } = makeMockClient({ positionsHistory: [pos], deals: [balanceDeal] });
    const acctProvider = new MetaRpcTradingAccountProvider(makeConfig(), client);
    expect(acctProvider.supportsLiveTrading).toBe(false);
    expect(acctProvider.isSimulated).toBe(false);

    await expect(
      acctProvider.modifyPositionTpSl('ref', '123', '3600', '3620', 'idem-1'),
    ).rejects.toMatchObject({
      status: HttpStatus.FORBIDDEN,
      response: { code: ErrorCode.LIVE_TRADING_BLOCKED },
    });
    await expect(
      acctProvider.closePosition('ref', '123', null, 'idem-2'),
    ).rejects.toMatchObject({
      status: HttpStatus.FORBIDDEN,
      response: { code: ErrorCode.LIVE_TRADING_BLOCKED },
    });
  });

  it('redacts MetaRPC API keys, investor passwords, and terminal GUIDs in logs and audit metadata', () => {
    const scrubbed = redactMetaRpcSecretText(
      'Failed login with key=secret-mrpc-api-key-9999 pwd=investor-secret-password-8888 id=11111111-2222-5333-8444-555555555555',
      [
        'secret-mrpc-api-key-9999',
        'investor-secret-password-8888',
        '11111111-2222-5333-8444-555555555555',
      ],
    );
    expect(scrubbed).not.toContain('secret-mrpc-api-key-9999');
    expect(scrubbed).not.toContain('investor-secret-password-8888');
    expect(scrubbed).not.toContain('11111111-2222-5333-8444-555555555555');

    expect(
      redactAuditMetadata({
        MRPC_API_KEY: 'abc',
        METARPC_INVESTOR_PASSWORD: 'def',
        investorPassword: 'ghi',
        terminalGuid: 'jkl',
        provider: 'METARPC',
      }),
    ).toEqual({
      MRPC_API_KEY: '[REDACTED]',
      METARPC_INVESTOR_PASSWORD: '[REDACTED]',
      investorPassword: '[REDACTED]',
      terminalGuid: '[REDACTED]',
      provider: 'METARPC',
    });
  });

  it('bounds reconnect attempts with jitter, validates/deduplicates historical OHLC bars, and preserves 64-bit tickets', async () => {
    // Jitter always stays within +/- 20% and bounded by maxMs.
    expect(computeReconnectDelayWithJitter(1, 30000, () => 0)).toBe(800);
    expect(computeReconnectDelayWithJitter(1, 30000, () => 1)).toBe(1200);
    expect(computeReconnectDelayWithJitter(10, 5000, () => 1)).toBe(5000);

    const nowSec = Math.floor(Date.now() / 1000);
    const { client } = makeMockClient({
      bars: [
        {
          time: nowSec - 600,
          timeUtc: nowSec - 600,
          open: 3640,
          high: 3645,
          low: 3638,
          close: 3642,
          tickVolume: 50,
          spread: 20,
        },
        {
          // Duplicate openTime — latest entry wins cleanly.
          time: nowSec - 600,
          timeUtc: nowSec - 600,
          open: 3640,
          high: 3646,
          low: 3638,
          close: 3644,
          tickVolume: 65,
          spread: 20,
        },
        {
          // Invalid OHLC (high < open) — must be skipped.
          time: nowSec - 300,
          timeUtc: nowSec - 300,
          open: 3650,
          high: 3640,
          low: 3635,
          close: 3645,
          tickVolume: 10,
          spread: 20,
        },
      ],
    });

    const lock = new MetaRpcTerminalLockService(makeMemoryBus());
    const provider = new MetaRpcMarketDataProvider(
      makeConfig({ metarpcMaxReconnectAttempts: 1 }),
      client,
      lock,
    );
    await provider.connect();

    const bars = await provider.getHistoricalCandles('XAUUSD', Timeframe.M5, 50);
    expect(bars).toHaveLength(1);
    expect(bars[0]).toMatchObject({ time: nowSec - 600, high: 3646, close: 3644, volume: 65 });

    // Read-only TradingAccountProvider preserves 64-bit ticket strings accurately.
    const acctProvider = new MetaRpcTradingAccountProvider(makeConfig(), client);
    const summary = await acctProvider.getAccountSummary();
    expect(summary.isSimulated).toBe(false);
    expect(summary.accountLogin).toBe('50012345');
    const positions = await acctProvider.getOpenPositions();
    expect(positions[0].positionTicket).toBe('90071992547409931');

    // Out-of-order and duplicate ticks handled safely via TickNormalizer.
    const normalizer = new TickNormalizer({
      defaultSession: DEFAULT_XAUUSD_SESSION,
      duplicateWindowSize: 100,
      outOfOrderWindowMs: 5000,
      ignoreMarketHours: true,
    });
    const baseMs = Date.now();
    expect(
      normalizer.normalize({
        symbol: 'XAUUSD',
        bid: 3650.1,
        ask: 3650.3,
        digits: 2,
        time_msc: baseMs,
        source: MarketDataProviderType.METARPC,
      }).accepted,
    ).toBe(true);
    expect(
      normalizer.normalize({
        symbol: 'XAUUSD',
        bid: 3650.1,
        ask: 3650.3,
        digits: 2,
        time_msc: baseMs,
        source: MarketDataProviderType.METARPC,
      }).accepted,
    ).toBe(false); // duplicate rejected
    expect(
      normalizer.normalize({
        symbol: 'XAUUSD',
        bid: 3650.0,
        ask: 3650.2,
        digits: 2,
        time_msc: baseMs - 60_000,
        source: MarketDataProviderType.METARPC,
      }).accepted,
    ).toBe(false); // stale out-of-order tick rejected

    await provider.disconnect();
  });

  it('handles normal day, midnight boundary, weekend gap, DST boundaries, and session timestamp checks', () => {
    // Midnight UTC boundary
    const midnightUtc = Math.floor(Date.parse('2026-12-29T00:00:00Z') / 1000);
    expect(normalizeMetaRpcUtcSec({ explicitUtcSec: midnightUtc })).toMatchObject({
      ok: true,
      utcSec: midnightUtc,
      source: 'EXPLICIT_UTC',
    });

    // Weekend gap (Saturday UTC explicit timestamp preserved without fabricating intermediate bars)
    const satUtc = Math.floor(Date.parse('2026-12-26T22:00:00Z') / 1000);
    expect(normalizeMetaRpcUtcSec({ explicitUtcSec: satUtc })).toMatchObject({
      ok: true,
      utcSec: satUtc,
    });

    // DST transition day without explicit UTC MUST refuse blind offset subtraction
    const dstTransitionLocal = Math.floor(Date.parse('2026-11-01T01:30:00Z') / 1000);
    expect(
      normalizeMetaRpcUtcSec({
        serverLocalSec: dstTransitionLocal,
        utcServerShiftMinutes: 120,
      }),
    ).toMatchObject({ ok: false, source: 'UNSUPPORTED_DST_AMBIGUOUS' });

    // Disabled config fails closed (never triggers implicit trial terminal)
    const { client } = makeMockClient();
    const disabledProvider = new MetaRpcMarketDataProvider(
      makeConfig({ metarpcEnabled: false, metarpcConfigured: false, mrpcApiKey: '' }),
      client,
      new MetaRpcTerminalLockService(makeMemoryBus()),
    );
    expect(disabledProvider.getHealth().connectionState).toBe(ConnectionState.UNCONFIGURED);
    expect(client.connect).not.toHaveBeenCalled();
  });

  it('disconnects safely when distributed lock ownership is lost/expired', async () => {
    jest.useFakeTimers();
    try {
      const bus = makeMemoryBus();
      const lock = new MetaRpcTerminalLockService(bus);
      jest.spyOn(lock, 'renew').mockResolvedValue(false);

      const { client } = makeMockClient();
      const provider = new MetaRpcMarketDataProvider(
        makeConfig({ metarpcLockRenewMs: 2000 }),
        client,
        lock,
      );
      const events: Array<{ connected: boolean }> = [];
      provider.onConnectionChange((e) => events.push(e));

      await provider.connect();
      expect(provider.getHealth().connected).toBe(true);

      await jest.advanceTimersByTimeAsync(2500);
      expect(provider.getHealth().connected).toBe(false);
      expect(events.some((e) => e.connected === false)).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});
