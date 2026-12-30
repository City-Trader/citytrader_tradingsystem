import {
  AccountType,
  ErrorCode,
  JournalEntrySource,
  JournalTradeDirection,
  MarketDataProviderType,
} from '@bui-help/shared-types';
import { calculateClosedTradeAnalytics } from '@bui-help/trading-core';
import { AccountsService } from './accounts.service';
import { MemoryBrokerAccountRepository } from './memory-broker-account.repository';
import { AnalyticsService } from '../analytics/analytics.service';
import { MetaRpcReadOnlyClient } from '../broker/metarpc/metarpc-client.interface';
import { MetaRpcRestReadOnlyAdapter } from '../broker/metarpc/metarpc-rest-readonly.adapter';
import { MetaRpcTradingAccountProvider } from '../broker/providers/metarpc-trading-account.provider';
import { JournalService } from '../journal/journal.service';
import { MemoryJournalRepository } from '../journal/memory-journal.repository';
import { PositionsService } from '../positions/positions.service';

function makeMetaRpcConfig() {
  return {
    metarpcEnabled: true,
    metarpcConfigured: true,
    metarpcDemoOnly: true,
    metarpcReadOnly: true,
    metarpcLogin: '50012345',
    metarpcServer: 'MetaQuotes-Demo',
    metarpcTerminalId: 'existing-tid',
    metarpcHost: 'mt5.mrpc.pro',
    metarpcPort: 443,
    mrpcApiKey: 'secret-key-for-test-only',
    metarpcCallTimeoutMs: 5000,
    metarpcHistoryMaxLookbackDays: 90,
    marketBrokerServer: 'MetaQuotes-Demo',
    nodeEnv: 'test',
    isProduction: false,
    isDeployed: false,
    globalTradingEnabled: false,
    liveTradingEnabled: false,
    demoSimulatedTradingEnabled: false,
    riskUsdToUscRate: 100,
  };
}

function makeMockClient(overrides: Partial<MetaRpcReadOnlyClient> = {}): MetaRpcReadOnlyClient {
  return {
    adapterKind: 'OFFICIAL_REST_API',
    connect: jest.fn(async () => true),
    attachExistingTerminal: jest.fn(async () => ({
      connectState: {
        state: 'Connected',
        isConnected: true,
        isAlive: true,
        apiIsAlive: true,
        server: 'MetaQuotes-Demo',
        account: 50012345,
        sessionChangedDuringCall: false,
      },
      health: {
        isAlive: true,
        hasAuthorizationError: false,
        apiIsAlive: true,
        terminalConnected: true,
      },
      account: {
        login: 50012345,
        currency: 'USD',
        balance: 10000,
        equity: 10250,
        credit: 0,
        margin: 500,
        freeMargin: 9750,
        marginLevel: 2050,
        leverage: 100,
        name: 'Demo Trader',
        server: 'MetaQuotes-Demo',
        company: 'MetaQuotes Ltd.',
        tradeMode: 'DEMO' as const,
        tradeModeCode: 0,
        serverTime: Math.floor(Date.now() / 1000) + 7200,
        serverTimeUtc: Math.floor(Date.now() / 1000),
        utcServerShiftMinutes: 120,
      },
    })),
    disconnect: jest.fn(async () => undefined),
    closeChannelOnly: jest.fn(),
    getAccountSummary: jest.fn(async () => ({
      login: 50012345,
      currency: 'USD',
      balance: 10000,
      equity: 10250,
      credit: 0,
      margin: 500,
      freeMargin: 9750,
      marginLevel: 2050,
      leverage: 100,
      name: 'Demo Trader',
      server: 'MetaQuotes-Demo',
      company: 'MetaQuotes Ltd.',
      tradeMode: 'DEMO' as const,
      tradeModeCode: 0,
      serverTime: Math.floor(Date.now() / 1000) + 7200,
      serverTimeUtc: Math.floor(Date.now() / 1000),
      utcServerShiftMinutes: 120,
    })),
    getSymbolParamsMany: jest.fn(async () => []),
    getSymbolParams: jest.fn(async () => null),
    ensureSymbol: jest.fn(),
    getSymbolTick: jest.fn(),
    priceHistory: jest.fn(async () => []),
    streamTicks: jest.fn(),
    getOpenedOrders: jest.fn(async () => ({
      positions: [
        {
          ticket: '9001',
          symbol: 'XAUUSD',
          type: 0,
          volume: 0.1,
          priceOpen: 3590,
          priceCurrent: 3595,
          stopLoss: 3580,
          takeProfit: 3610,
          swap: -0.5,
          profit: 50,
          commission: -0.7,
          magic: '0',
          comment: 'open test',
          openTime: Math.floor(Date.now() / 1000) + 3600,
          openTimeUtc: Math.floor(Date.now() / 1000) - 3600,
        },
      ],
      orders: [
        {
          ticket: '8001',
          symbol: 'XAUUSD',
          type: 2,
          state: 1,
          volumeInitial: 0.1,
          volumeCurrent: 0.1,
          priceOpen: 3570,
          priceCurrent: 3595,
          stopLoss: 3560,
          takeProfit: 3600,
          magic: '0',
          comment: 'buy limit',
          timeSetup: Math.floor(Date.now() / 1000) + 3600,
          timeSetupUtc: Math.floor(Date.now() / 1000) - 3600,
          timeExpiration: 0,
        },
      ],
    })),
    getPositionsHistory: jest.fn(async () => []),
    getOrderHistory: jest.fn(async () => ({ deals: [] })),
    ...overrides,
  };
}

describe('Phase 6.1 Account Sync, Broker History Import, Analytics & Pagination Coverage', () => {
  const userA = {
    userId: 'user-a-uuid',
    email: 'a@citytrader.local',
    roles: ['USER'],
    permissions: ['accounts:read:own', 'accounts:manage:own', 'journal:read-own', 'journal:write-own'],
    sessionId: 's-a',
    emailVerified: true,
  };
  const userB = {
    userId: 'user-b-uuid',
    email: 'b@citytrader.local',
    roles: ['USER'],
    permissions: ['accounts:read:own', 'accounts:manage:own', 'journal:read-own', 'journal:write-own'],
    sessionId: 's-b',
    emailVerified: true,
  };

  function setup(clientOverrides: Partial<MetaRpcReadOnlyClient> = {}) {
    const cfg = makeMetaRpcConfig();
    const client = makeMockClient(clientOverrides);
    const provider = new MetaRpcTradingAccountProvider(cfg as never, client);
    const acctRepo = new MemoryBrokerAccountRepository();
    const journalRepo = new MemoryJournalRepository();
    const bus = {
      get: jest.fn(async () => null),
      set: jest.fn(async () => undefined),
      del: jest.fn(async () => undefined),
      publish: jest.fn(async () => undefined),
      subscribe: jest.fn(async () => undefined),
      unsubscribe: jest.fn(async () => undefined),
    };
    const audit = { log: jest.fn(async () => undefined) };
    const marketData = { getLatestQuoteSync: jest.fn(() => null) };
    const emergencyStop = {
      getAuthoritativeState: jest.fn(async () => ({
        active: false,
        reason: null,
        triggeredByUserId: null,
        triggeredAt: null,
      })),
    };

    const accounts = new AccountsService(
      cfg as never,
      acctRepo,
      provider,
      { encrypt: jest.fn() } as never,
      marketData as never,
      audit as never,
      bus as never,
      emergencyStop as never,
      client,
    );
    const journal = new JournalService(
      cfg as never,
      journalRepo,
      accounts,
      bus as never,
      audit as never,
      provider,
    );
    const positions = new PositionsService(
      accounts,
      acctRepo,
      provider,
      { getSymbolOrThrow: jest.fn() } as never,
    );
    const analytics = new AnalyticsService(
      cfg as never,
      journal,
      accounts,
      bus as never,
    );
    return { client, provider, accounts, acctRepo, journal, journalRepo, positions, analytics };
  }

  it('syncs METARPC DEMO account with marginLevel, pendingOrderCount, source labels, ownership 404, and rejects LIVE', async () => {
    const { client, accounts } = setup();
    const status = await accounts.getProvidersStatus();
    const metarpcStatus = status.providers.find((p) => p.provider === MarketDataProviderType.METARPC);
    expect(metarpcStatus).toMatchObject({
      configured: true,
      isSimulated: false,
      supportsLiveTrading: false,
    });

    // Reject LIVE account type on read-only METARPC.
    await expect(
      accounts.connect(
        userA as never,
        {
          provider: MarketDataProviderType.METARPC,
          brokerServerCode: 'MetaQuotes-Demo',
          accountLogin: '50012345',
          accountType: AccountType.LIVE,
        },
        'corr-live',
      ),
    ).rejects.toMatchObject({ response: { code: ErrorCode.LIVE_TRADING_BLOCKED } });

    const linked = await accounts.connect(
      userA as never,
      {
        provider: MarketDataProviderType.METARPC,
        brokerServerCode: 'MetaQuotes-Demo',
        accountLogin: '50012345',
        accountType: AccountType.DEMO,
      },
      'corr-1',
    );
    expect(client.connect).not.toHaveBeenCalled();
    expect(client.attachExistingTerminal).toHaveBeenCalledWith('existing-tid');
    expect(linked).toMatchObject({
      provider: MarketDataProviderType.METARPC,
      currency: 'USD',
      isSimulated: false,
      tradingEnabled: false,
      demoSimulatedTrading: false,
      lastBalance: '10000.00',
      lastEquity: '10250.00',
      lastMargin: '500.00',
      lastFreeMargin: '9750.00',
      lastMarginLevel: '2050.00',
      lastPendingOrderCount: 1,
    });
    expect(linked.lastSyncedAt).toBeTruthy();

    // Cross-tenant ownership isolation returns 404 ACCOUNT_NOT_FOUND.
    await expect(accounts.getOwned(linked.id, userB.userId)).rejects.toMatchObject({
      response: { code: ErrorCode.ACCOUNT_NOT_FOUND },
    });
  });

  it('rejects mismatched METARPC login before persisting (zero orphan rows) and blocks mismatch during sync', async () => {
    const { client, accounts, acctRepo } = setup();

    // Pre-create guard: mismatched requested login rejects with 403 and leaves 0 orphan rows.
    await expect(
      accounts.connect(
        userA as never,
        {
          provider: MarketDataProviderType.METARPC,
          brokerServerCode: 'MetaQuotes-Demo',
          accountLogin: '99999999',
          accountType: AccountType.DEMO,
        },
        'corr-mismatch-connect',
      ),
    ).rejects.toMatchObject({ response: { code: ErrorCode.FORBIDDEN } });
    expect(await acctRepo.listByUser(userA.userId)).toHaveLength(0);

    // Sync guard: link authorized account, then simulate upstream returning a different login on sync.
    const linked = await accounts.connect(
      userA as never,
      {
        provider: MarketDataProviderType.METARPC,
        brokerServerCode: 'MetaQuotes-Demo',
        accountLogin: '50012345',
        accountType: AccountType.DEMO,
      },
      'corr-valid-connect',
    );
    (client.getAccountSummary as jest.Mock).mockResolvedValueOnce({
      login: 88888888,
      currency: 'USD',
      balance: 10000,
      equity: 10000,
      credit: 0,
      margin: 0,
      freeMargin: 10000,
      marginLevel: 0,
      leverage: 100,
      name: 'Other Trader',
      server: 'MetaQuotes-Demo',
      company: 'MetaQuotes Ltd.',
      tradeMode: 'DEMO' as const,
      tradeModeCode: 0,
      serverTime: Math.floor(Date.now() / 1000) + 7200,
      serverTimeUtc: Math.floor(Date.now() / 1000),
      utcServerShiftMinutes: 120,
    });
    await expect(
      accounts.syncAccount(userA as never, linked.id, 'corr-mismatch-sync'),
    ).rejects.toMatchObject({ response: { code: ErrorCode.FORBIDDEN } });
  });

  it('reports truthful NOT_VERIFIED upstream read-only warnings on positions & exposure and isolates analytics by account ownership', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { accounts, journal, positions, analytics } = setup({
      getPositionsHistory: jest.fn(async () => [
        {
          ticket: '901',
          symbol: 'XAUUSD',
          type: 0,
          volume: 0.05,
          openTime: nowSec - 120,
          closeTime: nowSec - 60,
          openTimeUtc: nowSec - 120,
          closeTimeUtc: nowSec - 60,
          openPrice: 3587.78,
          closePrice: 3588.69,
          stopLoss: 0,
          takeProfit: 0,
          profit: 4.55,
          commission: 0,
          swap: 0,
          fee: 0,
          magic: '0',
          comment: 'demo trade',
        },
      ]),
    });

    const linked = await accounts.connect(
      userA as never,
      {
        provider: MarketDataProviderType.METARPC,
        brokerServerCode: 'MetaQuotes-Demo',
        accountLogin: '50012345',
        accountType: AccountType.DEMO,
      },
      'corr-pos-acc',
    );
    await journal.importBrokerHistory(userA as never, { brokerAccountId: linked.id }, 'corr-imp-iso');

    const posRes = await positions.getPositions(userA as never, linked.id, 'corr-pos');
    expect(posRes.isSimulated).toBe(false);
    expect(posRes.dataWarning).toContain('MetaRPC');
    expect(posRes.dataWarning).toContain('NOT_VERIFIED');
    expect(posRes.dataWarning).not.toContain('not yet configured');

    const expRes = await positions.getExposure(userA as never, linked.id, 'corr-exp');
    expect(expRes.isSimulated).toBe(false);
    expect(expRes.note).toContain('MetaRPC');
    expect(expRes.note).not.toContain('requires authorized provider connectivity');

    // User A sees only their account's closed trade; User B is blocked with 404.
    const aOv = await analytics.computeForUser({ userId: userA.userId, accountId: linked.id });
    expect(aOv.overview.totalClosedTrades).toBe(1);
    expect(aOv.overview.isSimulated).toBe(false);
    expect(aOv.overview.totalNetProfit).toBe('4.5500');

    await expect(
      analytics.computeForUser({ userId: userB.userId, accountId: linked.id }),
    ).rejects.toMatchObject({ response: { code: ErrorCode.ACCOUNT_NOT_FOUND } });
  });

  it('handles empty broker history honestly (skipping deposit deals) and returns empty analytics', async () => {
    const { journal, journalRepo } = setup({
      getPositionsHistory: jest.fn(async () => []),
      getOrderHistory: jest.fn(async () => ({
        deals: [
          {
            ticket: '100',
            symbol: '',
            type: 2, // BALANCE / deposit
            entry: 0,
            volume: 0,
            price: 0,
            profit: 10000,
            commission: 0,
            swap: 0,
            fee: 0,
            positionId: '0',
            comment: 'Initial deposit',
            time: Math.floor(Date.now() / 1000),
            timeUtc: Math.floor(Date.now() / 1000) - 7200,
          },
        ],
      })),
    });

    const res = await journal.importBrokerHistory(userA as never, {}, 'corr-empty');
    expect(res).toMatchObject({
      status: 'EMPTY_HISTORY',
      provider: MarketDataProviderType.METARPC,
      brokerServer: 'MetaQuotes-Demo',
      totalPositionsFetched: 0,
      importedCount: 0,
      skippedBalanceDeals: 1,
    });

    const stored = await journalRepo.listClosedForAnalytics({ userId: userA.userId });
    expect(stored).toHaveLength(0);

    const emptyAnalytics = calculateClosedTradeAnalytics([], {
      targetCurrency: 'USD',
      usdToUscRate: 100,
      startingBalance: '10000',
    });
    expect(emptyAnalytics.overview.totalClosedTrades).toBe(0);
    expect(emptyAnalytics.overview.completeness).toBe('EMPTY');
    expect(emptyAnalytics.overview.winRatePercent).toBeNull();
    expect(emptyAnalytics.overview.profitFactor).toBeNull();
  });

  it('imports non-empty closed positions (incl. partial closes), skips balance deals, deduplicates repeats, and computes analytics', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { journal, journalRepo } = setup({
      getPositionsHistory: jest.fn(async () => [
        {
          ticket: '501',
          symbol: 'XAUUSD',
          type: 0,
          volume: 0.05, // partial close leg 1
          openTime: nowSec - 7200,
          closeTime: nowSec - 3600,
          openTimeUtc: nowSec - 7200,
          closeTimeUtc: nowSec - 3600,
          openPrice: 3580,
          closePrice: 3600,
          stopLoss: 3570,
          takeProfit: 3610,
          profit: 100,
          commission: -0.7,
          swap: -0.3,
          fee: 0,
          magic: '0',
          comment: 'partial 1',
        },
        {
          ticket: '502',
          symbol: 'EURUSD',
          type: 1,
          volume: 0.1,
          openTime: nowSec - 5400,
          closeTime: nowSec - 1800,
          openTimeUtc: nowSec - 5400,
          closeTimeUtc: nowSec - 1800,
          openPrice: 1.1,
          closePrice: 1.105,
          stopLoss: 1.11,
          takeProfit: 1.09,
          profit: -50,
          commission: -0.7,
          swap: 0,
          fee: 0,
          magic: '0',
          comment: 'loss',
        },
      ]),
      getOrderHistory: jest.fn(async () => ({
        deals: [
          {
            ticket: '1',
            symbol: '',
            type: 2,
            entry: 0,
            volume: 0,
            price: 0,
            profit: 10000,
            commission: 0,
            swap: 0,
            fee: 0,
            positionId: '0',
            comment: 'deposit',
            time: nowSec - 86400,
            timeUtc: nowSec - 86400,
          },
        ],
      })),
    });

    const first = await journal.importBrokerHistory(userA as never, {}, 'corr-imp-1');
    expect(first).toMatchObject({
      status: 'COMPLETED',
      importedCount: 2,
      deduplicatedCount: 0,
      skippedBalanceDeals: 1,
    });

    // Re-running import MUST NOT duplicate trades.
    const second = await journal.importBrokerHistory(userA as never, {}, 'corr-imp-2');
    expect(second).toMatchObject({
      importedCount: 0,
      deduplicatedCount: 2,
    });

    const entries = await journalRepo.listClosedForAnalytics({ userId: userA.userId });
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.source === JournalEntrySource.AUTHORIZED_BROKER_HISTORY)).toBe(true);
    expect(entries.every((e) => e.isSimulated === false)).toBe(true);
    expect(entries.find((e) => e.symbol === 'XAUUSD')?.direction).toBe(JournalTradeDirection.BUY);
    expect(entries.find((e) => e.symbol === 'XAUUSD')?.netProfit).toBe('99.0000');

    const analytics = calculateClosedTradeAnalytics(
      entries.map((e) => ({
        id: e.id,
        symbol: e.symbol,
        direction: e.direction,
        strategyId: e.strategyId,
        source: e.source,
        accountCurrency: e.accountCurrency,
        isSimulated: e.isSimulated,
        closedAt: e.closedAt ?? e.entryDate,
        grossProfit: e.grossProfit,
        commission: e.commission,
        swap: e.swap,
        otherFees: e.otherFees,
        netProfit: e.netProfit,
        initialRiskAmount: e.initialRiskAmount,
      })),
      { targetCurrency: 'USD', usdToUscRate: 100, startingBalance: '10000' },
    );

    expect(analytics.overview.totalClosedTrades).toBe(2);
    expect(analytics.overview.winRatePercent).toBe('50.00');
    expect(analytics.overview.totalNetProfit).toBe('48.3000'); // 99.00 - 50.70
    expect(analytics.overview.profitFactor).not.toBeNull();
    expect(analytics.overview.monetaryExpectancy).toBe('24.1500');
    expect(analytics.overview.maxRealizedPnlDrawdown).toBe('50.7000');
    expect(analytics.symbols).toHaveLength(2);
    expect(analytics.daily.length).toBeGreaterThanOrEqual(1);
    expect(analytics.weekly.length).toBeGreaterThanOrEqual(1);
    expect(analytics.monthly.length).toBeGreaterThanOrEqual(1);
  });

  it('flags truncated history coverage honestly when QuoteHistory/Bars hits MAX_PAGINATION_PAGES', async () => {
    let calls = 0;
    const fetchFn = jest.fn(async (url: string | URL | Request) => {
      const p = new URL(String(url)).pathname;
      if (p === '/ConnectState') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              data: { state: 'Connected', isConnected: true, isAlive: true, apiIsAlive: true, server: 'MetaQuotes-Demo', account: 50012345, sessionChangedDuringCall: false },
            }),
        } as unknown as Response;
      }
      if (p === '/CheckConnect') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({ data: { healthCheck: { isAlive: true, hasAuthorizationError: false, apiIsAlive: true, terminalIsConnectedToMtServer: true } } }),
        } as unknown as Response;
      }
      if (p === '/AccountSummary') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({ data: { accountLogin: 50012345, accountTradeMode: 'MRPC_ACCOUNT_TRADE_MODE_DEMO', accountCurrency: 'USD' } }),
        } as unknown as Response;
      }
      calls += 1;
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: {
              bars: [
                {
                  time: 1798000000 + calls * 60,
                  timeUtc: 1798000000 + calls * 60,
                  open: 3590,
                  high: 3591,
                  low: 3589,
                  close: 3590.5,
                  tickVolume: 10,
                  spread: 15,
                },
              ],
              nextPageToken: `token-${calls}`, // never ends -> triggers MAX_PAGINATION_PAGES
            },
          }),
      } as unknown as Response;
    });

    const adapter = new MetaRpcRestReadOnlyAdapter(makeMetaRpcConfig() as never, { fetchFn });
    await adapter.attachExistingTerminal('existing-tid');
    await adapter.priceHistory('XAUUSD', 'M1', { maxBars: 50 });

    const coverage = adapter.getLastHistoryCoverage();
    expect(coverage).toEqual({
      complete: false,
      truncatedByMaxPages: true,
      pagesFetched: 20,
      maxPages: 20,
    });
  });
});
