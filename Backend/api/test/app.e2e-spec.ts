import {
  ConnectionState,
  ErrorCode,
  MarketCandleEvent,
  MarketDataProviderType,
  MarketHeartbeatAck,
  MarketQuoteEvent,
  MarketStatusEvent,
  MarketSubscribeAck,
  MarketSyncAck,
  Timeframe,
  WS_EVENTS,
  WS_NAMESPACES,
} from '@bui-help/shared-types';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AppConfigService } from '../src/config/app-config.service';
import { EMAIL_PROVIDER } from '../src/email/email-provider.interface';
import { TestEmailProvider } from '../src/email/email-providers';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../src/redis/event-bus.interface';
import { ConfiguredIoAdapter } from '../src/websocket/configured-io.adapter';

const TEST_JWT_SECRET =
  process.env.JWT_ACCESS_SECRET || 'test-e2e-jwt-access-secret-minimum-32-chars-long';

describe('Bui & Help API & WebSocket MVP (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let emailProvider: TestEmailProvider;
  const openSockets: Socket[] = [];

  function trackSocket(socket: Socket): Socket {
    openSockets.push(socket);
    return socket;
  }

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useWebSocketAdapter(new ConfiguredIoAdapter(app));
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    emailProvider = app.get<TestEmailProvider>(EMAIL_PROVIDER);

    const bus = app.get<CacheAndEventBus>(CACHE_EVENT_BUS);
    if (process.env.NODE_ENV === 'test' && bus.mode === 'redis') {
      const client = bus.getCommandClient();
      if (client) {
        const prefix = app.get(AppConfigService).redisKeyPrefix;
        const [throttleKeys, candleKeys] = await Promise.all([
          client.keys('throttle:*'),
          client.keys(`${prefix}candles:final:*`),
        ]);
        const allKeys = [...throttleKeys, ...candleKeys];
        if (allKeys.length > 0) {
          await client.del(...allKeys);
        }
      }
    }
  });

  afterEach(() => {
    while (openSockets.length > 0) {
      openSockets.pop()?.disconnect();
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves /health, /ready, and Prometheus /metrics with request correlation ID', async () => {
    const health = await request(baseUrl)
      .get('/api/v1/health')
      .set('x-request-id', 'trace-123')
      .expect(200);

    expect(health.headers['x-request-id']).toBe('trace-123');
    expect(health.body.success).toBe(true);
    expect(health.body.requestId).toBe('trace-123');
    expect(health.body.data.drivers.marketProvider).toBe(MarketDataProviderType.MOCK);
    expect(health.body.data.tradingSafety.liveTradingEnabled).toBe(false);

    const expectedDbMode = process.env.MARKET_STORE_DRIVER === 'prisma' ? 'prisma' : 'memory';
    const expectedCacheMode = process.env.CACHE_DRIVER === 'redis' ? 'redis' : 'memory';

    const ready = await request(baseUrl).get('/api/v1/ready').expect(200);
    expect(ready.body.data.status).toBe('ready');
    expect(ready.body.data.dependencies.database.mode).toBe(expectedDbMode);
    expect(ready.body.data.dependencies.cache.mode).toBe(expectedCacheMode);

    const metrics = await request(baseUrl).get('/api/v1/metrics').expect(200);
    expect(metrics.text).toContain('buihelp_market_feed_connected 1');
    expect(metrics.text).toContain('buihelp_http_requests_total');
  });

  it('returns symbols, historical candles (oldest-first, cached), quotes, and honest MOCK status', async () => {
    const symbols = await request(baseUrl).get('/api/v1/symbols').expect(200);
    expect(symbols.body.success).toBe(true);
    expect(symbols.body.meta.isSimulated).toBe(true);
    expect(symbols.body.data[0].canonicalSymbol).toBe('XAUUSD');
    expect(symbols.body.data[0].isMockSpec).toBe(true);

    const missing = await request(baseUrl).get('/api/v1/symbols/NOTREAL').expect(404);
    expect(missing.body.success).toBe(false);
    expect(missing.body.error.code).toBe(ErrorCode.INVALID_SYMBOL);

    // Test cold -> warm cache transition on M15 (KeyLevelsService continuously warms M5 on live ticks).
    const firstCandles = await request(baseUrl)
      .get('/api/v1/candles?symbol=XAUUSD&tf=M15&limit=500')
      .expect(200);
    expect(firstCandles.body.data).toHaveLength(500);
    expect(firstCandles.body.meta.source).toBe(MarketDataProviderType.MOCK);
    expect(firstCandles.body.meta.isSimulated).toBe(true);
    expect(firstCandles.body.meta.connectionState).toBe(ConnectionState.MOCK);
    expect(firstCandles.body.meta.cacheHit).toBe(false);

    const rows = firstCandles.body.data as Array<{ time: number }>;
    for (let i = 1; i < rows.length; i += 1) {
      expect(rows[i].time).toBeGreaterThan(rows[i - 1].time);
    }

    const secondCandles = await request(baseUrl)
      .get('/api/v1/candles?symbol=XAUUSD&tf=M15&limit=500')
      .expect(200);
    expect(secondCandles.body.meta.cacheHit).toBe(true);

    // Also verify M5 historical candles endpoint remains healthy & sorted oldest-first.
    const m5Candles = await request(baseUrl)
      .get('/api/v1/candles?symbol=XAUUSD&tf=M5&limit=500')
      .expect(200);
    expect(m5Candles.body.data).toHaveLength(500);

    await request(baseUrl).get('/api/v1/candles?symbol=XAUUSD&tf=M2').expect(400);

    const quote = await request(baseUrl).get('/api/v1/quotes?symbol=XAUUSD').expect(200);
    expect(quote.body.data.symbol).toBe('XAUUSD');
    expect(quote.body.data.source).toBe(MarketDataProviderType.MOCK);
    expect(quote.body.data.ask).toBeGreaterThanOrEqual(quote.body.data.bid);
    expect(typeof quote.body.data.time_msc).toBe('number');

    const status = await request(baseUrl).get('/api/v1/market/status').expect(200);
    expect(status.body.data.connectionState).toBe(ConnectionState.MOCK);
    expect(status.body.data.isSimulated).toBe(true);
    expect(status.body.data.capabilities.liveTrading).toBe(false);
    expect(status.body.data.dataWarning).toContain('SIMULATED');
  });

  it('streams live MOCK quote/candle updates, enforces limits, and supports sync recovery on /market', async () => {
    const socket = trackSocket(
      io(`${baseUrl}${WS_NAMESPACES.MARKET}`, {
        transports: ['websocket'],
        reconnection: false,
      }),
    );

    const statusEvent = await new Promise<MarketStatusEvent>((resolve, reject) => {
      socket.once(WS_EVENTS.MARKET_STATUS, resolve);
      socket.once('connect_error', reject);
    });
    expect(statusEvent.connectionState).toBe(ConnectionState.MOCK);
    expect(statusEvent.isSimulated).toBe(true);

    const subAck = await new Promise<MarketSubscribeAck>((resolve) => {
      socket.emit(
        WS_EVENTS.MARKET_SUBSCRIBE,
        { symbol: 'XAUUSD', timeframe: Timeframe.M5 },
        resolve,
      );
    });
    expect(subAck.ok).toBe(true);
    if (!subAck.ok) {
      throw new Error('Subscribe failed');
    }
    const startSeq = subAck.latestSequence;

    const liveQuote = await new Promise<MarketQuoteEvent>((resolve) => {
      socket.once(WS_EVENTS.MARKET_QUOTE, resolve);
    });
    expect(liveQuote.symbol).toBe('XAUUSD');
    expect(liveQuote.source).toBe(MarketDataProviderType.MOCK);

    const liveCandle = await new Promise<MarketCandleEvent>((resolve) => {
      socket.once(WS_EVENTS.MARKET_CANDLE, resolve);
    });
    expect(liveCandle.symbol).toBe('XAUUSD');
    expect(liveCandle.timeframe).toBe(Timeframe.M5);
    expect(liveCandle.sequence).toBeGreaterThan(startSeq);

    const hb = await new Promise<MarketHeartbeatAck>((resolve) => {
      socket.emit(WS_EVENTS.MARKET_HEARTBEAT, { clientTimeMsc: Date.now() }, resolve);
    });
    expect(hb.ok).toBe(true);
    expect(hb.activeSubscriptions).toBe(1);

    const syncAck = await new Promise<MarketSyncAck>((resolve) => {
      socket.emit(
        WS_EVENTS.MARKET_SYNC,
        { symbol: 'XAUUSD', timeframe: Timeframe.M5, sinceSequence: startSeq },
        resolve,
      );
    });
    expect(syncAck.ok).toBe(true);
    if (syncAck.ok) {
      expect(syncAck.snapshotRequired).toBe(false);
      expect(syncAck.events.length).toBeGreaterThanOrEqual(1);
    }

    // Subscription limit is set to 2 in this E2E suite
    const sub2 = await new Promise<MarketSubscribeAck>((resolve) => {
      socket.emit(WS_EVENTS.MARKET_SUBSCRIBE, { symbol: 'XAUUSD', timeframe: Timeframe.M1 }, resolve);
    });
    expect(sub2.ok).toBe(true);

    const sub3 = await new Promise<MarketSubscribeAck>((resolve) => {
      socket.emit(WS_EVENTS.MARKET_SUBSCRIBE, { symbol: 'XAUUSD', timeframe: Timeframe.H1 }, resolve);
    });
    expect(sub3.ok).toBe(false);
    if (!sub3.ok) {
      expect(sub3.error.code).toBe(ErrorCode.SUBSCRIPTION_LIMIT_EXCEEDED);
    }
  });

  it('rejects invalid JWT on /market and enforces JWT auth on private namespaces', async () => {
    const badMarket = trackSocket(
      io(`${baseUrl}${WS_NAMESPACES.MARKET}`, {
        transports: ['websocket'],
        auth: { token: 'invalid-jwt-value' },
        reconnection: false,
      }),
    );
    const badMarketErr = await new Promise<Error & { data?: { code?: string } }>((resolve) => {
      badMarket.once('connect_error', resolve);
    });
    expect(badMarketErr.data?.code).toBe(ErrorCode.UNAUTHORIZED);

    const unauthPrivate = trackSocket(
      io(`${baseUrl}${WS_NAMESPACES.ACCOUNT}`, {
        transports: ['websocket'],
        reconnection: false,
      }),
    );
    const unauthErr = await new Promise<Error & { data?: { code?: string } }>((resolve) => {
      unauthPrivate.once('connect_error', resolve);
    });
    expect(unauthErr.data?.code).toBe(ErrorCode.UNAUTHORIZED);

    // Register & login a real user with an active session for private namespace check.
    const email = `ws-e2e-${Date.now()}@example.com`;
    const password = 'StrongWsPassword123!';
    await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ fullName: 'WS Tester', email, password })
      .expect(201);
    const verifyMsg = emailProvider.getLatestFor(email, 'EMAIL_VERIFICATION');
    expect(verifyMsg?.testToken).toBeTruthy();
    await request(baseUrl)
      .post('/api/v1/auth/email/verify')
      .send({ token: verifyMsg!.testToken })
      .expect(200);
    const loginRes = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const validToken = loginRes.body.data.accessToken as string;

    // Also verify expired/forged JWT is rejected cleanly.
    const forgedToken = jwt.sign(
      { sub: 'forged', sid: 'forged-sid', jti: '1', tv: 0, roles: ['USER'] },
      TEST_JWT_SECRET,
      { expiresIn: -10, issuer: 'bui-help-trading-api', audience: 'bui-help-trading-web' },
    );
    const expiredSocket = trackSocket(
      io(`${baseUrl}${WS_NAMESPACES.ACCOUNT}`, {
        transports: ['websocket'],
        auth: { token: forgedToken },
        reconnection: false,
      }),
    );
    const expiredErr = await new Promise<Error & { data?: { code?: string } }>((resolve) => {
      expiredSocket.once('connect_error', resolve);
    });
    expect(expiredErr.data?.code).toBe(ErrorCode.UNAUTHORIZED);

    const authPrivate = trackSocket(
      io(`${baseUrl}${WS_NAMESPACES.ACCOUNT}`, {
        transports: ['websocket'],
        auth: { token: validToken },
        reconnection: false,
      }),
    );
    const nsStatus = await new Promise<{ namespace: string; active: boolean }>(
      (resolve, reject) => {
        authPrivate.once(WS_EVENTS.NAMESPACE_STATUS, resolve);
        authPrivate.once('connect_error', reject);
      },
    );
    expect(nsStatus.namespace).toBe(WS_NAMESPACES.ACCOUNT);
    expect(nsStatus.active).toBe(false);
  });
});
