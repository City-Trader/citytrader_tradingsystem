import { readFileSync } from 'fs';
import { join } from 'path';
import { ErrorCode } from '@bui-help/shared-types';
import { AppConfigService } from '../../config/app-config.service';
import {
  MetaRpcRestReadOnlyAdapter,
  MetaRpcWsCtor,
  evaluateMetaRpcReadOnlyStatus,
  mapMrpcTradeMode,
} from './metarpc-rest-readonly.adapter';

function makeConfig(overrides: Partial<Record<string, unknown>> = {}): AppConfigService {
  const base: Record<string, unknown> = {
    metarpcEnabled: true,
    metarpcAllowTerminalCreation: false,
    metarpcDemoOnly: true,
    metarpcReadOnly: true,
    mrpcApiKey: 'test-mrpc-api-key-secret-value',
    metarpcHost: 'mt5.mrpc.pro',
    metarpcPort: 443,
    metarpcTerminalId: '11111111-2222-5333-8444-555555555555',
    metarpcTerminalExpirationMin: 60,
    metarpcDeleteOnDisconnect: false,
    metarpcServer: 'Lirunex-Demo',
    metarpcLogin: '50012345',
    metarpcInvestorPassword: 'investor-only-password-9999',
    metarpcCallTimeoutMs: 5000,
    ...overrides,
  };
  return base as unknown as AppConfigService;
}

function jsonRes(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

describe('MetaRpcRestReadOnlyAdapter (Option B official REST/WS client)', () => {
  it('refuses empty MRPC_API_KEY before any network call (prevents 6h trial terminal)', async () => {
    const fetchFn = jest.fn();
    const adapter = new MetaRpcRestReadOnlyAdapter(makeConfig({ mrpcApiKey: '' }), { fetchFn });

    await expect(
      adapter.connect({
        user: 50012345,
        investorPassword: 'pw',
        server: 'Lirunex-Demo',
        host: 'mt5.mrpc.pro',
        port: 443,
        timeoutSeconds: 10,
        name: 'test',
        terminalId: '11111111-2222-5333-8444-555555555555',
        expirationMinutes: 60,
        readOnly: true,
      }),
    ).rejects.toMatchObject({ response: { code: ErrorCode.PROVIDER_NOT_CONFIGURED } });

    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('uses POST /ConnectEx with JSON body, APIKey header, readOnly=true, and finite expiration', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      const u = String(url);
      if (u.endsWith('/ConnectEx')) {
        return jsonRes({ data: { terminalInstanceGuid: 'guid-abc-123', terminalType: 'MT5' } });
      }
      if (u.endsWith('/CheckConnect')) {
        return jsonRes({
          data: {
            healthCheck: {
              isAlive: true,
              hasAuthorizationError: false,
              terminalIsConnectedToMtServer: true,
            },
          },
        });
      }
      if (u.startsWith('https://mt5.mrpc.pro/Disconnect')) {
        return jsonRes({ data: { uniqueIdentifier: 'guid-abc-123', fullLifeTimeSeconds: 120 } });
      }
      return jsonRes({ data: {} });
    });

    const adapter = new MetaRpcRestReadOnlyAdapter(makeConfig(), { fetchFn });
    expect(adapter.adapterKind).toBe('OFFICIAL_REST_API');

    const ok = await adapter.connect({
      user: 50012345,
      investorPassword: 'investor-only-password-9999',
      server: 'Lirunex-Demo',
      host: 'mt5.mrpc.pro',
      port: 443,
      timeoutSeconds: 10,
      name: 'city-trader-poc',
      terminalId: '11111111-2222-5333-8444-555555555555',
      expirationMinutes: 60,
      readOnly: true,
    });
    expect(ok).toBe(true);

    // Credentials MUST NOT appear in URL query string.
    expect(calls[0].url).toBe('https://mt5.mrpc.pro/ConnectEx');
    expect(calls[0].url).not.toContain('investor-only-password');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).APIKey).toBe(
      'test-mrpc-api-key-secret-value',
    );
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({
      user: 50012345,
      mtClusterName: 'Lirunex-Demo',
      expiration: 60,
      readOnly: true,
    });

    const health = await adapter.checkConnect();
    expect(health).toEqual({
      isAlive: true,
      hasAuthorizationError: false,
      apiIsAlive: false,
      terminalConnected: true,
    });

    await adapter.disconnect(true);
    expect(calls[2].url).toContain('/Disconnect?delete=true');
  });

  it('rejects non-finite expiration and maps AccountTradeMode conservatively (fail-closed)', async () => {
    expect(mapMrpcTradeMode('ACCOUNT_TRADE_MODE_DEMO')).toEqual({ mode: 'DEMO', code: 0 });
    expect(mapMrpcTradeMode('DEMO')).toEqual({ mode: 'DEMO', code: 0 });
    expect(mapMrpcTradeMode('ACCOUNT_TRADE_MODE_CONTEST')).toEqual({ mode: 'CONTEST', code: 1 });
    expect(mapMrpcTradeMode('ACCOUNT_TRADE_MODE_REAL')).toEqual({ mode: 'REAL', code: 2 });
    expect(mapMrpcTradeMode('SOMETHING_UNEXPECTED')).toEqual({ mode: 'UNKNOWN', code: -1 });

    const adapter = new MetaRpcRestReadOnlyAdapter(makeConfig(), { fetchFn: jest.fn() });
    await expect(
      adapter.connect({
        user: 50012345,
        investorPassword: 'pw',
        server: 'Lirunex-Demo',
        host: 'mt5.mrpc.pro',
        port: 443,
        timeoutSeconds: 10,
        name: 'bad',
        terminalId: 'guid',
        expirationMinutes: 0,
        readOnly: true,
      }),
    ).rejects.toMatchObject({ response: { code: ErrorCode.VALIDATION_ERROR } });
  });

  it('maps AccountSummary, SymbolParamsMany, paged QuoteHistory/Bars, OpenedOrders, PositionsHistory, and DealsHistory', async () => {
    let barsCalls = 0;
    const fetchFn = jest.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith('/ConnectEx')) {
        return jsonRes({ data: { terminalInstanceGuid: 'guid-1' } });
      }
      if (u.endsWith('/AccountSummary')) {
        return jsonRes({
          data: {
            accountLogin: 50012345,
            accountCurrency: 'USD',
            accountBalance: 10000,
            accountEquity: 10050,
            accountCredit: 0,
            accountMargin: 200,
            accountMarginFree: 9850,
            accountMarginLevel: 5025,
            accountLeverage: 500,
            accountUserName: 'Demo',
            accountCompanyName: 'Broker',
            accountTradeMode: 'DEMO',
            serverTime: '2026-12-29T12:00:00Z',
            serverTimeUtc: '2026-12-29T10:00:00Z',
            utcTimezoneServerTimeShiftMinutes: 120,
          },
        });
      }
      if (u.includes('/SymbolParamsMany')) {
        return jsonRes({
          data: {
            symbolInfos: [
              {
                name: 'XAUUSDm',
                digits: 2,
                point: 0.01,
                bid: 3650.1,
                ask: 3650.35,
                spread: 25,
                tradeContractSize: 100,
                tradeTickSize: 0.01,
                tradeTickValue: 1,
                volumeMin: 0.01,
                volumeMax: 100,
                volumeStep: 0.01,
                tradeStopsLevel: 10,
                tradeFreezeLevel: 5,
                currencyBase: 'XAU',
                currencyProfit: 'USD',
                exist: true,
              },
            ],
          },
        });
      }
      if (u.includes('/QuoteHistory/Bars')) {
        barsCalls += 1;
        expect(u).toContain('timeframe=5'); // QH_PERIOD_M5
        if (barsCalls === 1) {
          return jsonRes({
            data: {
              bars: [
                {
                  time: 1767000000,
                  timeUtc: 1767000000,
                  open: 3648,
                  high: 3652,
                  low: 3647,
                  close: 3650,
                  tickVolume: 100,
                  spread: 25,
                  realVolume: 0,
                },
              ],
              nextPageToken: 'page-2',
            },
          });
        }
        return jsonRes({
          data: {
            bars: [
              {
                time: 1767000300,
                timeUtc: 1767000300,
                open: 3650,
                high: 3655,
                low: 3649,
                close: 3654,
                tickVolume: 110,
                spread: 25,
                realVolume: 0,
              },
            ],
            nextPageToken: '',
          },
        });
      }
      if (u.includes('/OpenedOrders')) {
        return jsonRes({
          data: {
            positionInfos: [
              {
                ticket: '90071992547409931',
                symbol: 'XAUUSDm',
                type: 'BMT5_POSITION_TYPE_BUY',
                volume: 0.1,
                priceOpen: 3640,
                priceCurrent: 3650,
                stopLoss: 3630,
                takeProfit: 3670,
                swap: -0.5,
                profit: 100,
                positionCommission: -0.7,
                magicNumber: 0,
                openTime: '2026-12-29T10:00:00Z',
                openTimeUtc: '2026-12-29T08:00:00Z',
              },
            ],
            openedOrders: [],
          },
        });
      }
      if (u.includes('/PositionsHistory')) {
        expect(u).toContain('positionOpenTimeFromUtc=');
        return jsonRes({
          data: {
            historyPositions: [
              {
                positionTicket: '777',
                symbol: 'XAUUSDm',
                orderType: 'BMT5_POSITION_TYPE_SELL',
                volume: 0.2,
                openTimeUtc: '2026-12-28T08:00:00Z',
                closeTimeUtc: '2026-12-29T08:00:00Z',
                openPrice: 3660,
                closePrice: 3650,
                profit: 200,
                commission: -1.4,
                swap: 0,
                fee: 0,
              },
            ],
          },
        });
      }
      if (u.includes('/DealsHistory')) {
        return jsonRes({
          data: {
            deals: [
              {
                ticket: '1',
                symbol: '',
                type: 'BMT5_DEAL_TYPE_BALANCE',
                entryType: 'BMT5_DEAL_ENTRY_IN',
                profit: 5000,
                timeUtc: '2026-12-01T00:00:00Z',
              },
              {
                ticket: '2',
                symbol: 'XAUUSDm',
                type: 'BMT5_DEAL_TYPE_BUY',
                entryType: 'BMT5_DEAL_ENTRY_IN',
                volume: 0.05,
                price: 3587.78,
                profit: 0,
                timeUtc: '2026-12-29T13:57:17Z',
              },
              {
                ticket: '3',
                symbol: 'XAUUSDm',
                type: 'BMT5_DEAL_TYPE_SELL',
                entryType: 'BMT5_DEAL_ENTRY_OUT',
                volume: 0.05,
                price: 3588.69,
                profit: 4.55,
                timeUtc: '2026-12-29T13:58:41Z',
              },
            ],
          },
        });
      }
      return jsonRes({ data: {} });
    });

    const adapter = new MetaRpcRestReadOnlyAdapter(makeConfig(), { fetchFn });
    await adapter.connect({
      user: 50012345,
      investorPassword: 'pw',
      server: 'Lirunex-Demo',
      host: 'mt5.mrpc.pro',
      port: 443,
      timeoutSeconds: 10,
      name: 'test',
      terminalId: 'guid-1',
      expirationMinutes: 60,
      readOnly: true,
    });

    const acct = await adapter.getAccountSummary();
    expect(acct.tradeMode).toBe('DEMO');
    expect(acct.utcServerShiftMinutes).toBe(120);

    const sym = await adapter.getSymbolParams('XAUUSDm');
    expect(sym).toMatchObject({ name: 'XAUUSDm', contractSize: 100, tickValue: 1, stopsLevel: 10 });

    const bars = await adapter.priceHistory('XAUUSDm', 'M5', { maxBars: 100 });
    expect(bars).toHaveLength(2);
    expect(barsCalls).toBe(2);

    const opened = await adapter.getOpenedOrders();
    expect(opened.positions[0].ticket).toBe('90071992547409931');
    expect(opened.positions[0].commission).toBe(-0.7);

    const posHist = await adapter.getPositionsHistory(
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-30T00:00:00Z'),
    );
    expect(posHist[0]).toMatchObject({ ticket: '777', type: 1, profit: 200 });

    const dealHist = await adapter.getOrderHistory(
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-30T00:00:00Z'),
    );
    expect(dealHist.deals[0].type).toBe(2); // balance deal flagged for downstream exclusion
    expect(dealHist.deals[0].entry).toBe(0);
    expect(dealHist.deals[1]).toMatchObject({ ticket: '2', type: 0, entry: 0 });
    expect(dealHist.deals[2]).toMatchObject({ ticket: '3', type: 1, entry: 1 });
  });

  it('streams ticks over wss:// /OnSymbolTick, scrubs apikey from errors, and closes on unsubscribe', async () => {
    let createdUrl = '';
    let closed = false;
    const fakeSock = {
      readyState: 1,
      onopen: null as (() => void) | null,
      onmessage: null as ((e: { data: unknown }) => void) | null,
      onerror: null as (() => void) | null,
      onclose: null as (() => void) | null,
      close() {
        closed = true;
      },
    };

    const FakeWs = function (url: string) {
      createdUrl = url;
      return fakeSock;
    } as unknown as MetaRpcWsCtor;

    const fetchFn = jest.fn(async () =>
      jsonRes({ data: { terminalInstanceGuid: 'guid-ws-1' } }),
    );
    const adapter = new MetaRpcRestReadOnlyAdapter(makeConfig(), { fetchFn, wsCtor: FakeWs });
    await adapter.connect({
      user: 50012345,
      investorPassword: 'pw',
      server: 'Lirunex-Demo',
      host: 'mt5.mrpc.pro',
      port: 443,
      timeoutSeconds: 10,
      name: 'ws-test',
      terminalId: 'guid-ws-1',
      expirationMinutes: 60,
      readOnly: true,
    });

    const ticks: unknown[] = [];
    const errors: string[] = [];
    const sub = adapter.streamTicks(
      ['XAUUSDm'],
      (q) => ticks.push(q),
      (e) => errors.push(e.message),
    );

    expect(createdUrl).toContain('wss://mt5.mrpc.pro/OnSymbolTick?');
    expect(createdUrl).toContain('id=guid-ws-1');
    expect(createdUrl).toContain('symbolNames=XAUUSDm');

    fakeSock.onmessage?.({
      data: JSON.stringify({
        data: {
          symbolTick: {
            symbol: 'XAUUSDm',
            bid: 3650.2,
            ask: 3650.45,
            timeMsc: 1767000000100,
            timeMscUtc: 1767000000200,
          },
        },
      }),
    });
    expect(ticks).toHaveLength(1);
    expect(ticks[0]).toMatchObject({ symbol: 'XAUUSDm', bid: 3650.2, time: 1767000000200 });

    fakeSock.onmessage?.({
      data: JSON.stringify({
        error: { errorMessage: 'Rejected key test-mrpc-api-key-secret-value' },
      }),
    });
    expect(errors[0]).not.toContain('test-mrpc-api-key-secret-value');

    sub.unsubscribe();
    expect(closed).toBe(true);
  });

  it('parses observed live CheckConnect, ConnectState, MRPC_ACCOUNT_TRADE_MODE_DEMO, and attaches without ConnectEx', async () => {
    expect(mapMrpcTradeMode('MRPC_ACCOUNT_TRADE_MODE_DEMO')).toEqual({ mode: 'DEMO', code: 0 });
    expect(mapMrpcTradeMode('MRPC_ACCOUNT_TRADE_MODE_CONTEST')).toEqual({
      mode: 'CONTEST',
      code: 1,
    });
    expect(mapMrpcTradeMode('MRPC_ACCOUNT_TRADE_MODE_REAL')).toEqual({ mode: 'REAL', code: 2 });
    expect(mapMrpcTradeMode('MRPC_ACCOUNT_TRADE_MODE_UNKNOWN_XYZ')).toEqual({
      mode: 'UNKNOWN',
      code: -1,
    });

    const calledPaths: string[] = [];
    const fetchFn = jest.fn(async (url: string | URL | Request) => {
      const path = new URL(String(url)).pathname;
      calledPaths.push(path);
      if (path === '/ConnectState') {
        return jsonRes({
          data: {
            state: 'Connected',
            isConnected: true,
            isAlive: true,
            apiIsAlive: true,
            server: 'MetaQuotes-Demo',
            account: 50012345,
            sessionChangedDuringCall: false,
            commandQueues: 2,
            commandQueuesRunning: 2,
            connectionSession: 1,
            connectedSince: '2026-12-29T07:56:12.976579Z',
            timestamp: '2026-12-29T11:21:52.477222300Z',
          },
        });
      }
      if (path === '/CheckConnect') {
        return jsonRes({
          data: {
            healthCheck: {
              isAlive: true,
              hasAuthorizationError: false,
              apiIsAlive: true,
              terminalIsConnectedToMtServer: true,
            },
          },
        });
      }
      if (path === '/AccountSummary') {
        return jsonRes({
          data: {
            accountLogin: 50012345,
            accountCurrency: 'USD',
            accountCompanyName: 'MetaQuotes Ltd.',
            accountMarginMode: 'MRPC_ACCOUNT_MARGIN_MODE_RETAIL_HEDGING',
            accountLeverage: 100,
            accountTradeMode: 'MRPC_ACCOUNT_TRADE_MODE_DEMO',
            accountTradeAllowed: true,
            accountTradeExpert: true,
            terminalConnected: true,
            terminalTradeAllowed: true,
            serverTime: '2026-12-29T13:21:54Z',
            serverTimeUtc: '2026-12-29T11:21:54Z',
            utcTimezoneServerTimeShiftMinutes: 120,
            serverUtcOffsetSeconds: 7200,
          },
        });
      }
      throw new Error(`Unexpected path called: ${path}`);
    });

    const adapter = new MetaRpcRestReadOnlyAdapter(
      makeConfig({ metarpcServer: 'Placeholder-Server' }),
      { fetchFn },
    );
    const attached = await adapter.attachExistingTerminal('existing-terminal-id-token');

    expect(calledPaths).toEqual(['/ConnectState', '/CheckConnect', '/AccountSummary']);
    expect(calledPaths).not.toContain('/ConnectEx');
    expect(calledPaths).not.toContain('/Disconnect');
    expect(attached.health).toEqual({
      isAlive: true,
      hasAuthorizationError: false,
      apiIsAlive: true,
      terminalConnected: true,
    });
    expect(attached.connectState).toMatchObject({
      state: 'Connected',
      isConnected: true,
      apiIsAlive: true,
      server: 'MetaQuotes-Demo',
      sessionChangedDuringCall: false,
    });
    expect(attached.account).toMatchObject({
      server: 'MetaQuotes-Demo',
      tradeMode: 'DEMO',
      tradeModeCode: 0,
      accountTradeAllowed: true,
      accountTradeExpert: true,
      terminalConnected: true,
      terminalTradeAllowed: true,
      marginMode: 'MRPC_ACCOUNT_MARGIN_MODE_RETAIL_HEDGING',
    });
    expect(attached.account.isInvestor).toBeUndefined();

    const roCheck = evaluateMetaRpcReadOnlyStatus(attached.account);
    expect(roCheck.accountReadOnlyConfirmed).toBe(false);
    expect(roCheck.terminalReadOnlyConfirmed).toBe(false);
    expect(roCheck.overallConfirmed).toBe(false);
    expect(roCheck.missingOrViolatedChecks.length).toBeGreaterThanOrEqual(3);

    const verifiedRo = evaluateMetaRpcReadOnlyStatus({
      ...attached.account,
      isInvestor: true,
      accountTradeAllowed: false,
      accountTradeExpert: false,
      terminalTradeAllowed: false,
    });
    expect(verifiedRo).toEqual({
      accountReadOnlyConfirmed: true,
      terminalReadOnlyConfirmed: true,
      overallConfirmed: true,
      missingOrViolatedChecks: [],
    });
  });

  it('follows QuoteHistory/Bars pagination past maxBars so newest forming H4/D1 bars are never truncated', async () => {
    const pages: string[] = [];
    const fetchFn = jest.fn(async (url: string | URL | Request) => {
      const u = new URL(String(url));
      if (u.pathname === '/ConnectState') {
        return jsonRes({
          data: { state: 'Connected', isConnected: true, isAlive: true, apiIsAlive: true, server: 'MetaQuotes-Demo', account: 50012345, sessionChangedDuringCall: false },
        });
      }
      if (u.pathname === '/CheckConnect') {
        return jsonRes({ data: { healthCheck: { isAlive: true, hasAuthorizationError: false, apiIsAlive: true, terminalIsConnectedToMtServer: true } } });
      }
      if (u.pathname === '/AccountSummary') {
        return jsonRes({ data: { accountLogin: 50012345, accountTradeMode: 'MRPC_ACCOUNT_TRADE_MODE_DEMO', accountCurrency: 'USD' } });
      }
      if (u.pathname === '/QuoteHistory/Bars') {
        const token = u.searchParams.get('pageToken') ?? 'first';
        pages.push(token);
        if (token === 'first') {
          return jsonRes({
            data: {
              bars: [
                { time: 1798000000, timeUtc: 1798000000, open: 3500, high: 3510, low: 3490, close: 3505, tickVolume: 10, spread: 15 },
                { time: 1798014400, timeUtc: 1798014400, open: 3505, high: 3520, low: 3500, close: 3515, tickVolume: 12, spread: 15 },
              ],
              nextPageToken: 'page-2',
            },
          });
        }
        return jsonRes({
          data: {
            bars: [
              { time: 1798538400, timeUtc: 1798538400, open: 3611.21, high: 3611.85, low: 3584.24, close: 3591.39, tickVolume: 24384, spread: 15 },
            ],
            nextPageToken: '',
          },
        });
      }
      if (u.pathname === '/SymbolInfoSessionQuote') {
        return jsonRes({ data: { from: '1970-01-01T00:00:00Z', to: '1970-01-01T23:00:00Z' } });
      }
      throw new Error(`Unexpected path: ${u.pathname}`);
    });

    const adapter = new MetaRpcRestReadOnlyAdapter(makeConfig(), { fetchFn });
    await adapter.attachExistingTerminal('existing-tid');
    const tail = await adapter.priceHistory('XAUUSD', 'H4', { maxBars: 2 });
    expect(pages).toEqual(['first', 'page-2']);
    expect(tail).toHaveLength(2);
    expect(tail[1].open).toBe(3611.21); // newest forming H4 bar preserved!

    const session = await adapter.getSymbolSessionQuote('XAUUSD', 1, 0);
    expect(session).toEqual({ from: '1970-01-01T00:00:00Z', to: '1970-01-01T23:00:00Z' });
  });

  it('never references trading mutation or demo-signup endpoints in adapter source', () => {
    const src = readFileSync(join(__dirname, 'metarpc-rest-readonly.adapter.ts'), 'utf8');
    for (const forbidden of [
      '/OrderSend',
      '/OrderModify',
      '/OrderClose',
      '/OrderCheck',
      '/OrderSendWithoutChecks',
      '/DemoAccount/Open',
    ]) {
      expect(src).not.toContain(`'${forbidden}`);
      expect(src).not.toContain(`\`${forbidden}`);
    }
  });
});
