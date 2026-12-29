import { ErrorCode, MarketDataProviderType, Timeframe } from '@bui-help/shared-types';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { AppConfigService } from '../../config/app-config.service';
import {
  MT5BridgeMarketDataProvider,
  signBridgeRequest,
} from './mt5-bridge-market-data.provider';

describe('MT5BridgeMarketDataProvider', () => {
  const secret = 'test-mt5-bridge-secret-at-least-32-chars!!';
  let server: Server;
  let bridgeUrl: string;
  let bridgeConnected = true;
  let lastVerifiedHeader = false;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const reqUrl = req.url ?? '/';
      if (reqUrl === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            connected: bridgeConnected,
            read_only: true,
            mt5_package_available: true,
            broker_server: 'LIRUNEX-DEMO-TEST',
            terminal_connected: bridgeConnected,
          }),
        );
        return;
      }

      const ts = String(req.headers['x-bridge-timestamp'] ?? '');
      const nonce = String(req.headers['x-bridge-nonce'] ?? '');
      const sig = String(req.headers['x-bridge-signature'] ?? '');
      const expected = signBridgeRequest(secret, req.method ?? 'GET', reqUrl, ts, nonce);
      if (!ts || !nonce || sig !== expected) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_hmac' }));
        return;
      }
      lastVerifiedHeader = true;

      if (reqUrl === '/symbols') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            symbols: [
              {
                canonicalSymbol: 'XAUUSD',
                brokerSymbol: 'XAUUSD.m',
                brokerServer: 'LIRUNEX-DEMO-TEST',
                provider: 'MT5_BRIDGE',
                description: 'Gold vs USD',
                category: 'METALS',
                baseCurrency: 'XAU',
                quoteCurrency: 'USD',
                digits: 2,
                point: '0.01',
                tickSize: '0.01',
                tickValue: '1.00',
                contractSize: '100',
                minLot: '0.01',
                maxLot: '50',
                lotStep: '0.01',
                stopsLevelPoints: 20,
                freezeLevelPoints: 5,
                defaultSpreadPoints: '25',
                commissionPerLot: '0',
                priceBasis: 'BID',
                isMockSpec: false,
                isEnabled: true,
                minEntitlementTier: 'AUTHENTICATED',
                tradingSessions: {
                  timezone: 'Etc/GMT-2',
                  dailyRolloverHour: 0,
                  weeklyCloseDayUtc: 5,
                  weeklyCloseHourUtc: 22,
                  weeklyOpenDayUtc: 0,
                  weeklyOpenHourUtc: 22,
                  dailyBreakStartHourUtc: 22,
                  dailyBreakEndHourUtc: 23,
                },
              },
            ],
          }),
        );
        return;
      }

      if (reqUrl.startsWith('/quotes/XAUUSD')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            quote: {
              symbol: 'XAUUSD',
              brokerSymbol: 'XAUUSD.m',
              bid: 3641.25,
              ask: 3641.5,
              last: 3641.25,
              spread: 0.25,
              time_msc: 1798520000123,
            },
          }),
        );
        return;
      }

      if (reqUrl.startsWith('/candles/XAUUSD')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candles: [
              {
                time: 1798519800,
                open: 3640.0,
                high: 3642.0,
                low: 3639.5,
                close: 3641.25,
                volume: 412,
                isClosed: true,
              },
            ],
          }),
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    bridgeUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('throws PROVIDER_NOT_CONFIGURED when bridge URL/secret are missing', async () => {
    const provider = new MT5BridgeMarketDataProvider({
      marketBrokerServer: 'LIRUNEX-DEMO',
      mt5BridgeConfigured: false,
      mt5BridgeUrl: '',
      mt5BridgeHmacSecret: '',
      mt5BridgeTimeoutMs: 2000,
      mt5BridgeReconnectMaxMs: 5000,
    } as AppConfigService);

    await expect(provider.connect()).rejects.toMatchObject({
      code: ErrorCode.PROVIDER_NOT_CONFIGURED,
    });
    expect(provider.isSimulated).toBe(false);
    expect(provider.getHealth().connected).toBe(false);
  });

  it('connects read-only with HMAC-signed HTTP calls and preserves real non-simulated metadata', async () => {
    bridgeConnected = true;
    const provider = new MT5BridgeMarketDataProvider({
      marketBrokerServer: 'LIRUNEX-DEMO',
      mt5BridgeConfigured: true,
      mt5BridgeUrl: bridgeUrl,
      mt5BridgeHmacSecret: secret,
      mt5BridgeTimeoutMs: 3000,
      mt5BridgeReconnectMaxMs: 30000,
    } as AppConfigService);

    await provider.connect();
    expect(provider.isSimulated).toBe(false);
    expect(provider.providerType).toBe(MarketDataProviderType.MT5_BRIDGE);
    expect(provider.brokerServer).toBe('LIRUNEX-DEMO-TEST');
    expect(provider.getHealth().connected).toBe(true);

    const symbols = await provider.getSymbols();
    expect(lastVerifiedHeader).toBe(true);
    expect(symbols[0].brokerSymbol).toBe('XAUUSD.m');
    expect(symbols[0].isMockSpec).toBe(false);

    const quote = await provider.getLatestQuote('XAUUSD');
    expect(quote?.bid).toBe(3641.25);
    expect(quote?.ask).toBe(3641.5);
    expect(quote?.source).toBe(MarketDataProviderType.MT5_BRIDGE);

    const candles = await provider.getHistoricalCandles('XAUUSD', Timeframe.M5, 10);
    expect(candles).toHaveLength(1);
    expect(candles[0].close).toBe(3641.25);

    await provider.disconnect();
    expect(provider.getHealth().connected).toBe(false);
  });

  it('reports disconnected truthfully (never falls back to MOCK) when MT5 terminal is offline', async () => {
    bridgeConnected = false;
    const provider = new MT5BridgeMarketDataProvider({
      marketBrokerServer: 'LIRUNEX-DEMO',
      mt5BridgeConfigured: true,
      mt5BridgeUrl: bridgeUrl,
      mt5BridgeHmacSecret: secret,
      mt5BridgeTimeoutMs: 2000,
      mt5BridgeReconnectMaxMs: 60000,
    } as AppConfigService);

    await expect(provider.connect()).rejects.toMatchObject({
      code: ErrorCode.BROKER_UNAVAILABLE,
    });
    expect(provider.isSimulated).toBe(false);
    expect(provider.getHealth().connected).toBe(false);
    await provider.disconnect();
  });
});
