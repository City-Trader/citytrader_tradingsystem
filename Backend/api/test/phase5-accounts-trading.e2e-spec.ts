import {
  AccountType,
  ErrorCode,
  MarketDataProviderType,
  RoleName,
  TradeActionItemStatus,
  TradeActionStatus,
  TradeActionType,
  WS_EVENTS,
  WS_NAMESPACES,
} from '@bui-help/shared-types';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import {
  BROKER_ACCOUNT_REPOSITORY,
  BrokerAccountRepository,
} from '../src/accounts/broker-account-repository.interface';
import { AppModule } from '../src/app.module';
import { MockTradingAccountProvider } from '../src/broker/providers/mock-trading-account.provider';
import { EMAIL_PROVIDER } from '../src/email/email-provider.interface';
import { TestEmailProvider } from '../src/email/email-providers';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../src/redis/event-bus.interface';
import {
  TRADE_ACTION_REPOSITORY,
  TradeActionRepository,
} from '../src/trading/trade-action-repository.interface';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../src/users/identity-repository.interface';
import { ConfiguredIoAdapter } from '../src/websocket/configured-io.adapter';

describe('Phase 5: MT5 Accounts, Positions, Bulk TP/SL, Reconciliation & /account WS (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let emailProvider: TestEmailProvider;
  let mockProvider: MockTradingAccountProvider;
  let accountRepo: BrokerAccountRepository;
  let actionRepo: TradeActionRepository;
  let identityRepo: IdentityRepository;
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

  async function login(email: string): Promise<string> {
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
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');

    emailProvider = app.get<TestEmailProvider>(EMAIL_PROVIDER);
    mockProvider = app.get(MockTradingAccountProvider);
    accountRepo = app.get<BrokerAccountRepository>(BROKER_ACCOUNT_REPOSITORY);
    actionRepo = app.get<TradeActionRepository>(TRADE_ACTION_REPOSITORY);
    identityRepo = app.get<IdentityRepository>(IDENTITY_REPOSITORY);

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

  it('supports simulated account lifecycle, weighted avg entry, IDOR isolation, safety gates, bulk TP/SL, idempotency, concurrency, reconciliation & /account WS', async () => {
    const emailA = `phase5-a-${runId}@citytrader.example`;
    const emailB = `phase5-b-${runId}@citytrader.example`;
    const userA = await registerAndVerify(emailA, 'City Trader User A');
    await registerAndVerify(emailB, 'City Trader User B');
    const tokenA = await login(emailA);
    const tokenB = await login(emailB);

    // 1. Provider safety status confirms real/live trading disabled
    const safetyRes = await request(baseUrl)
      .get('/api/v1/trading/safety-status')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(safetyRes.body.data.globalTradingEnabled).toBe(false);
    expect(safetyRes.body.data.liveTradingEnabled).toBe(false);
    expect(safetyRes.body.data.isSimulatedProvider).toBe(true);

    // 2. Unconfigured external providers fail cleanly without invented endpoints
    for (const provider of [
      MarketDataProviderType.LIRUNEX_OFFICIAL,
      MarketDataProviderType.METAAPI,
      MarketDataProviderType.MT5_BRIDGE,
    ]) {
      const unconf = await request(baseUrl)
        .post('/api/v1/accounts/connect')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ accountLogin: '55500111', provider })
        .expect(503);
      expect(unconf.body.error.code).toBe(ErrorCode.PROVIDER_NOT_CONFIGURED);
    }

    // 3. Connect simulated DEMO (USD) account with encrypted optional credentialSecret
    const connRes = await request(baseUrl)
      .post('/api/v1/accounts/connect')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        accountLogin: `DEMO-${runId}`,
        accountLabel: 'City Trader USD Demo',
        accountType: AccountType.DEMO,
        currency: 'USD',
        credentialSecret: 'never-leak-this-secret',
      })
      .expect(201);
    const accountId = connRes.body.data.id as string;
    expect(connRes.body.data.isSimulated).toBe(true);
    expect(connRes.body.data.tradingEnabled).toBe(false);
    expect(connRes.body.data.hasCredentialsStored).toBe(true);
    expect(JSON.stringify(connRes.body)).not.toContain('never-leak-this-secret');
    expect(connRes.body.data.encryptedCredentials).toBeUndefined();

    // 4. Connect simulated CENT_DEMO (USC) account
    const centRes = await request(baseUrl)
      .post('/api/v1/accounts/connect')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        accountLogin: `CENT-${runId}`,
        accountType: AccountType.CENT_DEMO,
        currency: 'USC',
      })
      .expect(201);
    expect(centRes.body.data.isCentAccount).toBe(true);
    expect(centRes.body.data.currency).toBe('USC');

    // 5. Positions & weighted average entry check: (0.10*3625 + 0.20*3640)/0.30 = 3635.00
    const posRes = await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}/positions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(posRes.body.data.isSimulated).toBe(true);
    expect(posRes.body.data.positions).toHaveLength(3);
    expect(posRes.body.data.pendingOrders).toHaveLength(1);
    expect(posRes.body.data.summary.averageBuyEntry).toBe('3635.00000');
    const buyPositions = posRes.body.data.positions.filter(
      (p: { side: string }) => p.side === 'BUY',
    );
    const sellPositions = posRes.body.data.positions.filter(
      (p: { side: string }) => p.side === 'SELL',
    );
    expect(buyPositions).toHaveLength(2);
    expect(sellPositions).toHaveLength(1);

    const histRes = await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}/history`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(histRes.body.data.length).toBeGreaterThanOrEqual(1);
    expect(histRes.body.meta.total).toBeGreaterThanOrEqual(1);

    // 5b. Account exposure endpoint & cross-tenant isolation
    const expRes = await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}/exposure`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(expRes.body.data.totalBuyVolume).toBe('0.30');
    expect(expRes.body.data.totalSellVolume).toBe('0.10');
    expect(expRes.body.data.netVolume).toBe('0.20');
    expect(expRes.body.data.hedgedVolume).toBe('0.10');
    expect(expRes.body.data.netDirection).toBe('LONG');
    expect(expRes.body.data.bySymbol[0].symbol).toBe('XAUUSD');
    await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}/exposure`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    // 5c. Auto Breakeven policy evaluation (read-only; autonomousExecutionEnabled=false)
    const bePolicy = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/breakeven-policy/evaluate`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ triggerMode: 'PROFIT_POINTS', triggerPoints: 200, offsetPoints: 10 })
      .expect(200);
    expect(bePolicy.body.data.autonomousExecutionEnabled).toBe(false);
    expect(bePolicy.body.data.eligibleTickets.length).toBe(2);

    // 6. Strict Tenant Isolation / IDOR checks (User B CANNOT touch User A's account)
    await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/sync`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}/positions`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}/history`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/preview`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ actionType: TradeActionType.CLOSE_ALL, idempotencyKey: 'idor-attempt-1' })
      .expect(404);
    await request(baseUrl)
      .delete(`/api/v1/accounts/${accountId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    // 7. LIVE and CENT_LIVE account linking is now rejected (403 LIVE_TRADING_BLOCKED);
    //    pre-existing LIVE records remain strictly blocked from preview/execute.
    const liveConnectBlocked = await request(baseUrl)
      .post('/api/v1/accounts/connect')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        accountLogin: `LIVE-${runId}`,
        accountType: AccountType.LIVE,
        currency: 'USD',
      })
      .expect(403);
    expect(liveConnectBlocked.body.error.code).toBe(ErrorCode.LIVE_TRADING_BLOCKED);

    const centLiveConnectBlocked = await request(baseUrl)
      .post('/api/v1/accounts/connect')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        accountLogin: `CENTLIVE-${runId}`,
        accountType: AccountType.CENT_LIVE,
        currency: 'USC',
      })
      .expect(403);
    expect(centLiveConnectBlocked.body.error.code).toBe(ErrorCode.LIVE_TRADING_BLOCKED);

    const existingMockServer = await accountRepo.resolveBrokerServer({
      code: 'MOCK-DEMO-01',
      provider: MarketDataProviderType.MOCK,
      environment: 'MOCK',
    });
    const preExistingLive = await accountRepo.create({
      userId: userA.id,
      brokerServerId: existingMockServer.id,
      provider: MarketDataProviderType.MOCK,
      accountLogin: `LEGACY-LIVE-${runId}`,
      accountLabel: 'Pre-existing LIVE fixture',
      accountType: AccountType.LIVE,
      currency: 'USD',
      isCentAccount: false,
      isSimulated: false,
      status: 'CONNECTED' as never,
      credentialRef: null,
      encryptedCredentials: null,
      encryptionKeyVersion: null,
      demoSimulatedTrading: false,
    });
    const liveBlocked = await request(baseUrl)
      .post(`/api/v1/accounts/${preExistingLive.id}/bulk-actions/preview`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        actionType: TradeActionType.CLOSE_ALL,
        idempotencyKey: `live-block-${runId}`,
      })
      .expect(403);
    expect(liveBlocked.body.error.code).toBe(ErrorCode.LIVE_TRADING_BLOCKED);

    // 8. Private /account WebSocket security & live updates
    await expect(
      new Promise<void>((resolve, reject) => {
        const unauth = trackSocket(
          io(`${baseUrl}${WS_NAMESPACES.ACCOUNT}`, {
            transports: ['websocket'],
            reconnection: false,
          }),
        );
        unauth.on('connect', () => reject(new Error('Unauth socket should not connect')));
        unauth.on('connect_error', () => resolve());
      }),
    ).resolves.toBeUndefined();

    const sockB = trackSocket(
      io(`${baseUrl}${WS_NAMESPACES.ACCOUNT}`, {
        transports: ['websocket'],
        auth: { token: tokenB },
        reconnection: false,
      }),
    );
    await new Promise<void>((resolve, reject) => {
      sockB.on('connect', () => resolve());
      sockB.on('connect_error', reject);
    });
    const subBAck = await sockB.emitWithAck(WS_EVENTS.ACCOUNT_SUBSCRIBE, { accountId });
    expect(subBAck.ok).toBe(false);
    expect(subBAck.error.code).toBe(ErrorCode.ACCOUNT_NOT_FOUND);

    const sockA = trackSocket(
      io(`${baseUrl}${WS_NAMESPACES.ACCOUNT}`, {
        transports: ['websocket'],
        auth: { token: tokenA },
        reconnection: false,
      }),
    );
    await new Promise<void>((resolve, reject) => {
      sockA.on('connect', () => resolve());
      sockA.on('connect_error', reject);
    });
    const subAAck = await sockA.emitWithAck(WS_EVENTS.ACCOUNT_SUBSCRIBE, { accountId });
    expect(subAAck.ok).toBe(true);
    expect(subAAck.isSimulated).toBe(true);
    expect(subAAck.positions.positions).toHaveLength(3);

    const wsEventPromise = new Promise<{ type: string; tradeAction?: { status: string } }>(
      (resolve) => {
        sockA.once(WS_EVENTS.ACCOUNT_TRADE_ACTION_UPDATED, (evt) => resolve(evt));
      },
    );

    // 9. Bulk preview with invalid stopsLevel skips items cleanly
    const badPrev = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/preview`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        actionType: TradeActionType.SET_ALL_BUY_TPSL,
        idempotencyKey: `bad-sl-${runId}`,
        stopLoss: Number(posRes.body.data.positions[0].currentPrice) + 50,
      })
      .expect(201);
    expect(badPrev.body.data.summary.eligibleCount).toBe(0);
    expect(badPrev.body.data.summary.skippedCount).toBe(2);
    expect(badPrev.body.data.items[0].status).toBe(TradeActionItemStatus.SKIPPED);

    // Cancel unused preview
    const cancelled = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/${badPrev.body.data.id}/cancel`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(cancelled.body.data.status).toBe(TradeActionStatus.CANCELLED);

    // 10. Valid SET_ALL_BUY_TPSL preview -> explicit confirm -> idempotent & concurrent safe
    const validPrev = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/preview`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        actionType: TradeActionType.SET_ALL_BUY_TPSL,
        idempotencyKey: `buy-tpsl-${runId}`,
        stopLoss: 3600.0,
        takeProfit: 3690.0,
      })
      .expect(201);
    expect(validPrev.body.data.status).toBe(TradeActionStatus.PREVIEWED);
    expect(validPrev.body.data.summary.eligibleCount).toBe(2);

    const receivedWs = await wsEventPromise;
    expect(receivedWs.type).toBe(WS_EVENTS.ACCOUNT_TRADE_ACTION_UPDATED);

    // confirm=false rejected
    await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/confirm`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        previewId: validPrev.body.data.previewId,
        idempotencyKey: `confirm-false-${runId}`,
        confirm: false,
      })
      .expect(400);

    // Concurrent confirmations: only one executes; both return COMPLETED
    const [conf1, conf2] = await Promise.all([
      request(baseUrl)
        .post(`/api/v1/accounts/${accountId}/bulk-actions/confirm`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          previewId: validPrev.body.data.previewId,
          idempotencyKey: `confirm-buy-${runId}`,
          confirm: true,
        })
        .expect(200),
      request(baseUrl)
        .post(`/api/v1/accounts/${accountId}/bulk-actions/confirm`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          previewId: validPrev.body.data.previewId,
          idempotencyKey: `confirm-buy-${runId}`,
          confirm: true,
        })
        .expect(200),
    ]);
    const statuses = [conf1.body.data.status, conf2.body.data.status];
    expect(conf1.body.data.id).toBe(conf2.body.data.id);
    expect(statuses.every((s) => s === TradeActionStatus.COMPLETED || s === TradeActionStatus.EXECUTING)).toBe(true);
    const winner = [conf1.body.data, conf2.body.data].find(
      (d) => d.status === TradeActionStatus.COMPLETED,
    );
    expect(winner).toBeDefined();
    expect(winner.summary.succeededCount).toBe(2);

    // Verify positions actually reflect new SL/TP
    const afterModify = await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}/positions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    for (const p of afterModify.body.data.positions.filter((x: { side: string }) => x.side === 'BUY')) {
      expect(p.stopLoss).toBe('3600.00');
      expect(p.takeProfit).toBe('3690.00');
    }

    // 11. Ambiguous broker response -> NEEDS_RECONCILIATION -> reconcile (NO blind retry!)
    const accRecord = await accountRepo.findByIdForUser(accountId, userA.id);
    const sellTicket = sellPositions[0].positionTicket as string;
    mockProvider.setNextAmbiguousMode(accRecord!.credentialRef!, sellTicket, 'APPLY_THEN_TIMEOUT');

    const ambPrev = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/preview`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        actionType: TradeActionType.MODIFY_SELECTED,
        idempotencyKey: `amb-${runId}`,
        modifications: [{ positionTicket: sellTicket, stopLoss: 3680.0, takeProfit: 3600.0 }],
      })
      .expect(201);

    const ambConfirm = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/confirm`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        previewId: ambPrev.body.data.previewId,
        idempotencyKey: `amb-conf-${runId}`,
        confirm: true,
      })
      .expect(200);
    expect(ambConfirm.body.data.status).toBe(TradeActionStatus.NEEDS_RECONCILIATION);
    expect(ambConfirm.body.data.items[0].status).toBe(TradeActionItemStatus.UNKNOWN_RECONCILE);

    const reconciled = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/${ambConfirm.body.data.id}/reconcile`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(reconciled.body.data.status).toBe(TradeActionStatus.COMPLETED);
    expect(reconciled.body.data.items[0].status).toBe(TradeActionItemStatus.SUCCEEDED);

    // 12. AUTO_BREAKEVEN_TP1 previews breakeven SL on profitable BUY/SELL and skips losing BUY
    const bePrev = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/preview`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        actionType: TradeActionType.AUTO_BREAKEVEN_TP1,
        idempotencyKey: `be-${runId}`,
        breakevenOffsetPoints: 10,
      })
      .expect(201);
    expect(bePrev.body.data.summary.eligibleCount).toBe(2);
    expect(bePrev.body.data.summary.skippedCount).toBe(1);

    // 13. CLOSE_PROFIT_ONLY closes profitable positions and updates history
    const closePrev = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/preview`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        actionType: TradeActionType.CLOSE_PROFIT_ONLY,
        idempotencyKey: `close-prof-${runId}`,
      })
      .expect(201);
    const closeConfirm = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/confirm`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        previewId: closePrev.body.data.previewId,
        idempotencyKey: `close-prof-conf-${runId}`,
        confirm: true,
      })
      .expect(200);
    expect(closeConfirm.body.data.status).toBe(TradeActionStatus.COMPLETED);

    const afterClose = await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}/positions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(afterClose.body.data.positions.length).toBe(1);

    // 14. Partial Close (CLOSE_SELECTED) + invalid lot step skip + CLOSE_ALL
    const remainingTicket = afterClose.body.data.positions[0].positionTicket as string;
    const badPartial = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/preview`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        actionType: TradeActionType.CLOSE_SELECTED,
        idempotencyKey: `partial-bad-${runId}`,
        modifications: [{ positionTicket: remainingTicket, volume: 0.015 }],
      })
      .expect(201);
    expect(badPartial.body.data.summary.skippedCount).toBe(1);
    expect(badPartial.body.data.items[0].errorCode).toBe(ErrorCode.INVALID_VOLUME);

    const partialPrev = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/preview`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        actionType: TradeActionType.CLOSE_SELECTED,
        idempotencyKey: `partial-ok-${runId}`,
        modifications: [{ positionTicket: remainingTicket, volume: 0.05 }],
      })
      .expect(201);
    const partialConf = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/confirm`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        previewId: partialPrev.body.data.previewId,
        idempotencyKey: `partial-ok-conf-${runId}`,
        confirm: true,
      })
      .expect(200);
    expect(partialConf.body.data.status).toBe(TradeActionStatus.COMPLETED);

    const afterPartial = await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}/positions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(afterPartial.body.data.positions[0].volume).toBe('0.15');

    const closeAllPrev = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/preview`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        actionType: TradeActionType.CLOSE_ALL,
        idempotencyKey: `close-all-${runId}`,
      })
      .expect(201);
    const closeAllConf = await request(baseUrl)
      .post(`/api/v1/accounts/${accountId}/bulk-actions/confirm`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        previewId: closeAllPrev.body.data.previewId,
        idempotencyKey: `close-all-conf-${runId}`,
        confirm: true,
      })
      .expect(200);
    expect(closeAllConf.body.data.status).toBe(TradeActionStatus.COMPLETED);

    const afterAll = await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}/positions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(afterAll.body.data.positions).toHaveLength(0);

    // 15. Emergency execution disable kill-switch (RBAC enforced + blocks even MOCK preview)
    await request(baseUrl)
      .post('/api/v1/admin/trading/emergency-disable')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ reason: 'Unauthorized user attempt' })
      .expect(403);

    const adminEmail = `phase5-admin-${runId}@citytrader.example`;
    const adminUser = await registerAndVerify(adminEmail, 'City Trader SuperAdmin');
    await identityRepo.assignRole(adminUser.id, RoleName.SUPER_ADMIN);
    const adminToken = await login(adminEmail);

    await request(baseUrl)
      .post('/api/v1/admin/trading/emergency-disable')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'E2E emergency halt drill' })
      .expect(200);

    const haltedStatus = await request(baseUrl)
      .get('/api/v1/trading/safety-status')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(haltedStatus.body.data.emergencyStopActive).toBe(true);

    const haltedProvidersStatus = await request(baseUrl)
      .get('/api/v1/accounts/providers/status')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(haltedProvidersStatus.body.data.emergencyStopActive).toBe(true);
    expect(haltedProvidersStatus.body.data.emergencyStopReason).toBe('E2E emergency halt drill');

    // Account linking must also be blocked while emergency stop is active (no orphan records).
    const beforeHaltedConnect = await accountRepo.listByUser(userA.id);
    const haltedConnect = await request(baseUrl)
      .post('/api/v1/accounts/connect')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        accountLogin: `HALTED-${runId}`,
        accountType: AccountType.DEMO,
        currency: 'USD',
      })
      .expect(503);
    expect(haltedConnect.body.error.code).toBe(ErrorCode.TRADING_DISABLED);
    expect((await accountRepo.listByUser(userA.id)).length).toBe(beforeHaltedConnect.length);

    // Preview on cent demo account must fail immediately while emergency stop is active
    const centId = centRes.body.data.id as string;
    const haltedPreview = await request(baseUrl)
      .post(`/api/v1/accounts/${centId}/bulk-actions/preview`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ actionType: TradeActionType.CLOSE_ALL, idempotencyKey: `halted-${runId}` })
      .expect(503);
    expect(haltedPreview.body.error.code).toBe(ErrorCode.TRADING_DISABLED);

    await request(baseUrl)
      .post('/api/v1/admin/trading/emergency-clear')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Drill complete — live trading remains disabled' })
      .expect(200);

    const clearedStatus = await request(baseUrl)
      .get('/api/v1/trading/safety-status')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(clearedStatus.body.data.emergencyStopActive).toBe(false);
    expect(clearedStatus.body.data.liveTradingEnabled).toBe(false);

    // 16. Verify stored preview exists and check session revocation disconnects /account WS
    const storedAction = await actionRepo.findByIdForUser(
      closeAllConf.body.data.id,
      accountId,
      userA.id,
    );
    expect(storedAction?.status).toBe(TradeActionStatus.COMPLETED);

    const disconnectPromise = new Promise<void>((resolve) => {
      sockA.once('disconnect', () => resolve());
    });
    await request(baseUrl)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    await expect(disconnectPromise).resolves.toBeUndefined();

    // Sign back in to disconnect account cleanly (soft-delete -> 404)
    const freshTokenA = await login(emailA);
    await request(baseUrl)
      .delete(`/api/v1/accounts/${accountId}`)
      .set('Authorization', `Bearer ${freshTokenA}`)
      .expect(200);
    await request(baseUrl)
      .get(`/api/v1/accounts/${accountId}`)
      .set('Authorization', `Bearer ${freshTokenA}`)
      .expect(404);
  });
});
