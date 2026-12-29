import {
  ConnectionState,
  ErrorCode,
  MarketDataProviderType,
  PriceBasis,
  RiskCalculationMode,
  RiskCalculationStatus,
  RoleName,
  SignalStatus,
  Timeframe,
  WS_EVENTS,
  WS_NAMESPACES,
} from '@bui-help/shared-types';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { EMAIL_PROVIDER } from '../src/email/email-provider.interface';
import { TestEmailProvider } from '../src/email/email-providers';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../src/redis/event-bus.interface';
import { SignalLifecycleService } from '../src/signals/signal-lifecycle.service';
import { StrategyExecutorService } from '../src/signals/strategy-executor.service';
import {
  DETERMINISTIC_TEST_STRATEGY_CODE,
  DETERMINISTIC_TEST_STRATEGY_VERSION,
} from '../src/strategies/providers/deterministic-fixture.strategy';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../src/users/identity-repository.interface';
import { ConfiguredIoAdapter } from '../src/websocket/configured-io.adapter';

describe('Phase 4: Key Levels, Indicators, Strategies, Signals, Risk & /signals WS (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let emailProvider: TestEmailProvider;
  let identityRepo: IdentityRepository;
  let executor: StrategyExecutorService;
  let lifecycle: SignalLifecycleService;
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const strongPass = 'StrongPass!2026';
  const openSockets: Socket[] = [];

  function trackSocket(socket: Socket): Socket {
    openSockets.push(socket);
    return socket;
  }

  async function registerAndVerify(email: string, fullName: string) {
    const reg = await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ fullName, email, password: strongPass })
      .expect(201);
    const msg = emailProvider.getLatestFor(email, 'EMAIL_VERIFICATION');
    expect(msg?.testToken).toBeTruthy();
    await request(baseUrl)
      .post('/api/v1/auth/email/verify')
      .send({ token: msg!.testToken })
      .expect(200);
    return reg.body.data.user as { id: string; email: string };
  }

  async function login(email: string) {
    const res = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email, password: strongPass })
      .expect(200);
    return res.body.data.accessToken as string;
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
    identityRepo = app.get<IdentityRepository>(IDENTITY_REPOSITORY);
    executor = app.get<StrategyExecutorService>(StrategyExecutorService);
    lifecycle = app.get<SignalLifecycleService>(SignalLifecycleService);

    const bus = app.get<CacheAndEventBus>(CACHE_EVENT_BUS);
    if (process.env.NODE_ENV === 'test' && bus.mode === 'redis') {
      const client = bus.getCommandClient();
      if (client) {
        const keys = await client.keys('throttle:*');
        if (keys.length > 0) {
          await client.del(...keys);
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

  it('serves key levels, indicators, risk calculator (USD/USC/average entry), strategy approvals, signal lifecycle, and /signals WS', async () => {
    const regularUser = await registerAndVerify(`p4-user-${runId}@example.com`, 'Regular User');
    const memberUser = await registerAndVerify(`p4-member-${runId}@example.com`, 'IB Member');
    const adminUser = await registerAndVerify(`p4-admin-${runId}@example.com`, 'Super Admin');

    await identityRepo.assignRole(adminUser.id, RoleName.SUPER_ADMIN);
    await identityRepo.assignRole(memberUser.id, RoleName.IB_VERIFIED_MEMBER);

    // Give member a real VERIFIED IB record so /signals WS entitlement passes.
    const userToken = await login(regularUser.email);
    const adminToken = await login(adminUser.email);
    const mt5Id = `99${Date.now().toString().slice(-7)}`;
    const memberTokenInit = await login(memberUser.email);
    const subRes = await request(baseUrl)
      .post('/api/v1/ib/verify')
      .set('Authorization', `Bearer ${memberTokenInit}`)
      .send({ mt5AccountId: mt5Id, brokerServer: 'MOCK-DEMO-01', email: memberUser.email })
      .expect(201);
    await request(baseUrl)
      .post(`/api/v1/admin/ib-verifications/${subRes.body.data.id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ evidenceReference: 'PHASE4-E2E-REF', notes: 'Approved for Phase 4 E2E' })
      .expect(200);
    const memberToken = await login(memberUser.email);

    // 1. Key Levels & Indicators (clearly labeled MOCK / simulated)
    const klRes = await request(baseUrl)
      .get('/api/v1/key-levels/XAUUSD')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(200);
    expect(klRes.body.data.symbol).toBe('XAUUSD');
    expect(klRes.body.data.source).toBe(MarketDataProviderType.MOCK);
    expect(klRes.body.data.isSimulated).toBe(true);

    const indRes = await request(baseUrl)
      .get('/api/v1/indicators/XAUUSD?timeframe=M5&smaPeriod=10&emaPeriod=10&atrPeriod=14&rsiPeriod=14')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(200);
    expect(indRes.body.data.symbol).toBe('XAUUSD');
    expect(indRes.body.data.isSimulated).toBe(true);
    expect(indRes.body.data.indicators.length).toBeGreaterThanOrEqual(4);

    // 2. Risk Calculator: symbol spec, USD, confirmed USC, unconfirmed USC rejection, average entry
    const specRes = await request(baseUrl)
      .get('/api/v1/risk/symbol-specs/XAUUSD')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(200);
    expect(specRes.body.data.isMockSpec).toBe(true);

    // Unconfirmed currency rejected
    await request(baseUrl)
      .post('/api/v1/risk/estimate')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        symbol: 'XAUUSD',
        direction: 'BUY',
        mode: RiskCalculationMode.RISK_PERCENTAGE,
        entryPrice: '3640.00',
        stopLossPrice: '3635.00',
        accountEquity: '20000.00',
        accountCurrency: 'USC',
        accountCurrencyConfirmed: false,
        riskPercentage: '0.50',
      })
      .expect(400);

    // User-supplied broker spec override MUST be rejected (forbidNonWhitelisted)
    await request(baseUrl)
      .post('/api/v1/risk/estimate')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        symbol: 'XAUUSD',
        direction: 'BUY',
        mode: RiskCalculationMode.RISK_PERCENTAGE,
        entryPrice: '3640.00',
        stopLossPrice: '3635.00',
        accountEquity: '1000.00',
        accountCurrency: 'USD',
        accountCurrencyConfirmed: true,
        riskPercentage: '1.00',
        tickValue: '999.00',
      })
      .expect(400);

    // Below-min lot NOT rounded up on USC account
    const uscRes = await request(baseUrl)
      .post('/api/v1/risk/estimate')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        symbol: 'XAUUSD',
        direction: 'BUY',
        mode: RiskCalculationMode.RISK_PERCENTAGE,
        entryPrice: '3640.00',
        stopLossPrice: '3635.00',
        tp1Price: '3647.50',
        accountEquity: '20000.00',
        accountCurrency: 'USC',
        accountCurrencyConfirmed: true,
        riskPercentage: '0.50',
      })
      .expect(200);
    expect(uscRes.body.data.calculationStatus).toBe(RiskCalculationStatus.BELOW_MIN_LOT);
    expect(uscRes.body.data.normalizedLotSize).toBe('0.00');
    expect(uscRes.body.data.isSimulated).toBe(true);

    // Average entry strictly separates BUY and SELL
    const avgRes = await request(baseUrl)
      .post('/api/v1/risk/average-entry')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        positions: [
          { symbol: 'XAUUSD', direction: 'BUY', volume: '0.10', entryPrice: '3630.00', contractSize: '100' },
          { symbol: 'XAUUSD', direction: 'BUY', volume: '0.30', entryPrice: '3650.00', contractSize: '100' },
          { symbol: 'XAUUSD', direction: 'SELL', volume: '0.20', entryPrice: '3660.00', contractSize: '100' },
        ],
      })
      .expect(200);
    expect(avgRes.body.data.groups).toHaveLength(2);
    expect(avgRes.body.data.isSimulated).toBe(true);

    // 3. Unauthorized regular user blocked from /signals REST & /signals WS
    await request(baseUrl)
      .get('/api/v1/signals')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);

    const deniedSocket = trackSocket(
      io(`${baseUrl}${WS_NAMESPACES.SIGNALS}`, {
        transports: ['websocket'],
        auth: { token: userToken },
        reconnection: false,
      }),
    );
    const deniedErr = await new Promise<Error & { data?: { code?: string } }>((resolve) => {
      deniedSocket.once('connect_error', resolve);
    });
    expect(deniedErr.data?.code).toBe(ErrorCode.IB_VERIFICATION_REQUIRED);

    // 4. Strategy RBAC & approval controls
    await request(baseUrl)
      .get('/api/v1/admin/strategies')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(403);

    const draftRes = await request(baseUrl)
      .post('/api/v1/admin/strategies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `unapproved-${runId.slice(-6)}`,
        version: '1.0.0',
        name: 'Unapproved Draft Strategy',
        symbols: ['XAUUSD'],
        timeframes: [Timeframe.M5],
        requiresOwnerRules: true,
        isTestFixture: false,
      })
      .expect(201);
    // Cannot activate unapproved DRAFT strategy
    await request(baseUrl)
      .post(`/api/v1/admin/strategies/${draftRes.body.data.id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(422);

    // Create & activate deterministic test fixture strategy (non-prod only)
    const fixtureRes = await request(baseUrl)
      .post('/api/v1/admin/strategies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: DETERMINISTIC_TEST_STRATEGY_CODE,
        version: DETERMINISTIC_TEST_STRATEGY_VERSION,
        name: 'Deterministic Test Fixture (NOT OWNER STRATEGY)',
        symbols: ['XAUUSD'],
        timeframes: [Timeframe.M5],
        simulationOnly: true,
        requiresOwnerRules: false,
        isTestFixture: true,
      })
      .expect(201);
    await request(baseUrl)
      .post(`/api/v1/admin/strategies/${fixtureRes.body.data.id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // 5. Connect entitled IB member to /signals WS BEFORE evaluating candle
    const sigSocket = trackSocket(
      io(`${baseUrl}${WS_NAMESPACES.SIGNALS}`, {
        transports: ['websocket'],
        auth: { token: memberToken },
        reconnection: false,
      }),
    );
    const nsStatus = await new Promise<{ namespace: string; active: boolean }>((resolve, reject) => {
      sigSocket.once(WS_EVENTS.NAMESPACE_STATUS, resolve);
      sigSocket.once('connect_error', reject);
    });
    expect(nsStatus.namespace).toBe(WS_NAMESPACES.SIGNALS);
    expect(nsStatus.active).toBe(true);

    const subAck = await new Promise<{ ok: boolean; isSimulated: boolean }>((resolve) => {
      sigSocket.emit(WS_EVENTS.SIGNALS_SUBSCRIBE, { symbol: 'XAUUSD', timeframe: Timeframe.M5 }, resolve);
    });
    expect(subAck.ok).toBe(true);
    expect(subAck.isSimulated).toBe(true);

    const createdEvtPromise = new Promise<{
      type: string;
      sequence: number;
      isSimulated: boolean;
      signal: { id: string; status: SignalStatus };
    }>((resolve) => {
      sigSocket.once(WS_EVENTS.SIGNALS_CREATED, resolve);
    });

    // Evaluate a confirmed closed candle -> emits simulated signal via transactional outbox
    const candleTime = Math.floor(Date.now() / 300000) * 300 - 300;
    const mockClosedEvt = {
      symbol: 'XAUUSD',
      timeframe: Timeframe.M5,
      sequence: 9001,
      isClosed: true,
      source: MarketDataProviderType.MOCK,
      marketStatus: 'OPEN' as const,
      connectionState: ConnectionState.MOCK,
      isSimulated: true,
      priceBasis: PriceBasis.BID,
      candle: { time: candleTime, open: 3635, high: 3640, low: 3634, close: 3638, volume: 100, isClosed: true },
    };
    // Stale/Disconnected events MUST NOT produce any signal
    const staleRes = await executor.evaluateCandleEvent({
      ...mockClosedEvt,
      connectionState: ConnectionState.STALE,
    } as never);
    expect(staleRes).toHaveLength(0);

    // Simultaneous concurrent evaluation MUST create strictly 1 signal (DB dedupeKey safety)
    const concurrentCreated = await Promise.all([
      executor.evaluateCandleEvent(mockClosedEvt as never),
      executor.evaluateCandleEvent(mockClosedEvt as never),
    ]);
    const totalCreated = concurrentCreated.flat();
    expect(totalCreated).toHaveLength(1);
    const sigId = totalCreated[0].id;
    expect(totalCreated[0].isSimulated).toBe(true);

    // Duplicate evaluation MUST NOT create a second signal
    const dupSignals = await executor.evaluateCandleEvent(mockClosedEvt as never);
    expect(dupSignals).toHaveLength(0);

    const wsCreated = await createdEvtPromise;
    expect(wsCreated.type).toBe('signals:created');
    expect(wsCreated.isSimulated).toBe(true);
    expect(wsCreated.signal.id).toBe(sigId);

    // 6. Simultaneous concurrent lifecycle triggers -> strictly 1 wins, 1 conflicts (409)
    const race = await Promise.allSettled([
      lifecycle.transition({
        signalId: sigId,
        toStatus: SignalStatus.ACTIVE,
        triggerPrice: '3638.00',
        sourceTimestamp: new Date(),
        sourceEventId: `e2e-act-${runId}`,
        reason: 'E2E_ENTRY_TRIGGERED',
      }),
      lifecycle.transition({
        signalId: sigId,
        toStatus: SignalStatus.EXPIRED,
        triggerPrice: '3638.00',
        sourceTimestamp: new Date(),
        sourceEventId: `e2e-exp-${runId}`,
        reason: 'E2E_EXPIRE_RACE',
      }),
    ]);
    const fulfilled = race.filter((r) => r.status === 'fulfilled');
    const rejected = race.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // Determine whichever branch won; ensure we also cover PENDING->ACTIVE->TP1_HIT->TP2_HIT cleanly
    const currentAfterRace = await request(baseUrl)
      .get(`/api/v1/signals/${sigId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    if (currentAfterRace.body.data.status === SignalStatus.EXPIRED) {
      // Terminal state EXPIRED rejects further transitions
      await expect(
        lifecycle.transition({
          signalId: sigId,
          toStatus: SignalStatus.ACTIVE,
          triggerPrice: '3638.00',
          sourceTimestamp: new Date(),
          sourceEventId: `e2e-after-exp-${runId}`,
          reason: 'ILLEGAL',
        }),
      ).rejects.toThrow();
    } else {
      await lifecycle.transition({
        signalId: sigId,
        toStatus: SignalStatus.TP1_HIT,
        triggerPrice: '3641.00',
        sourceTimestamp: new Date(),
        sourceEventId: `e2e-tp1-${runId}`,
        reason: 'E2E_TP1',
      });
      await lifecycle.transition({
        signalId: sigId,
        toStatus: SignalStatus.TP2_HIT,
        triggerPrice: '3642.00',
        sourceTimestamp: new Date(),
        sourceEventId: `e2e-tp2-${runId}`,
        reason: 'E2E_TP2',
      });
      await expect(
        lifecycle.transition({
          signalId: sigId,
          toStatus: SignalStatus.SL_HIT,
          triggerPrice: '3636.00',
          sourceTimestamp: new Date(),
          sourceEventId: `e2e-sl-${runId}`,
          reason: 'ILLEGAL',
        }),
      ).rejects.toThrow();
    }

    // REST history & immutable lifecycle events
    const histRes = await request(baseUrl)
      .get('/api/v1/signals/history?symbol=XAUUSD')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(histRes.body.data.some((s: { id: string }) => s.id === sigId)).toBe(true);

    const eventsRes = await request(baseUrl)
      .get(`/api/v1/signals/${sigId}/events`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(eventsRes.body.data[0].toStatus).toBe(SignalStatus.PENDING);
    expect(eventsRes.body.data.length).toBeGreaterThanOrEqual(2);

    // Disable fixture strategy cleanly
    await request(baseUrl)
      .post(`/api/v1/admin/strategies/${fixtureRes.body.data.id}/disable`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // 7. Reconnect replay sync check & immediate disconnect on IB membership revocation
    const syncAck = await new Promise<{ ok: boolean; events: Array<{ signal: { id: string } }> }>(
      (resolve) => {
        sigSocket.emit(
          WS_EVENTS.SIGNALS_SYNC,
          { symbol: 'XAUUSD', timeframe: Timeframe.M5, sinceSequence: 0 },
          resolve,
        );
      },
    );
    expect(syncAck.ok).toBe(true);
    expect(syncAck.events.some((e) => e.signal.id === sigId)).toBe(true);

    const revokedErrPromise = new Promise<{ code: string }>((resolve) => {
      sigSocket.once(WS_EVENTS.SIGNALS_ERROR, resolve);
    });
    await request(baseUrl)
      .post(`/api/v1/admin/ib-verifications/${subRes.body.data.id}/revoke`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Phase 4 E2E revocation check' })
      .expect(200);
    const revokedErr = await revokedErrPromise;
    expect(revokedErr.code).toBe(ErrorCode.IB_VERIFICATION_REQUIRED);

    // 8. Verify tradeExecution entitlement stays false & safety flags untouched
    const meRes = await request(baseUrl)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(meRes.body.data.entitlements.tradeExecution).toBe(false);
    expect(meRes.body.data.entitlements.customSignals).toBe(false);
  });
});
