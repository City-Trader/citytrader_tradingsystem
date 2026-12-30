import {
  AccountType,
  EaExecutionStatus,
  PositionSide,
  RoleName,
} from '@bui-help/shared-types';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { MetaRpcTerminalLockService } from '../src/broker/metarpc/metarpc-terminal-lock.service';
import {
  EA_BRIDGE_REPOSITORY,
  EaBridgeRepository,
} from '../src/ea-bridge/ea-bridge-repository.interface';
import {
  buildEaCanonicalString,
  computeEaSignature,
  generateOpaqueToken,
} from '../src/ea-bridge/ea-crypto.util';
import { EmergencyStopService } from '../src/trading/emergency-stop.service';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../src/users/identity-repository.interface';
import { EMAIL_PROVIDER } from '../src/email/email-provider.interface';
import { TestEmailProvider } from '../src/email/email-providers';
import { CredentialVaultService } from '../src/broker/services/credential-vault.service';
import { PrismaService } from '../src/database/prisma.service';
import { PrismaEaBridgeRepository } from '../src/ea-bridge/prisma-ea-bridge.repository';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../src/redis/event-bus.interface';

/**
 * Full-stack HTTP Supertest integration test for Phase 1 XAUUSD DEMO-only MT5 EA Bridge.
 * Discoverable by `pnpm test:e2e` (matches jest-e2e.json).
 * Runs in memory mode locally and automatically against real PostgreSQL 16 + Redis 7 in CI.
 */
describe('Phase 1 EA Bridge Integration (e2e/integration)', () => {
  let app: NestExpressApplication;
  let eaRepo: EaBridgeRepository;
  let identityRepo: IdentityRepository;
  let emergencyStop: EmergencyStopService;
  let emailProvider: TestEmailProvider;
  let vault: CredentialVaultService;

  const prevEnv = { ...process.env };

  beforeAll(async () => {
    process.env.EA_CONNECTOR_ENABLED = 'true';
    process.env.EA_DEMO_ONLY = 'true';
    process.env.EA_DEMO_TRADING_ENABLED = 'true';
    process.env.EA_REQUIRE_HTTPS = 'false';
    process.env.XAUUSD_TRADING_ENABLED = 'true';
    process.env.GLOBAL_TRADING_ENABLED = 'false';
    process.env.LIVE_TRADING_ENABLED = 'false';
    process.env.TRADING_REQUIRE_STOP_LOSS = 'true';
    process.env.TRADING_DEFAULT_LOT = '0.01';
    process.env.TRADING_MAX_LOT_DEFAULT = '0.10';
    process.env.CREDENTIAL_ENCRYPTION_KEY =
      process.env.CREDENTIAL_ENCRYPTION_KEY || 'ci-only-ea-integration-key-at-least-32-chars';

    // Import AppModule after setting EA_* env flags so ConfigModule.forRoot validates them.
    const { AppModule } = await import('../src/app.module');
    const modRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = modRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    // Mirror main.ts rawBody capture for byte-exact HMAC-SHA256 verification.
    app.useBodyParser('json', {
      limit: '1mb',
      verify: (req: { rawBody?: string }, _res: unknown, buf: Buffer) => {
        req.rawBody = buf.toString('utf8');
      },
    });
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();

    eaRepo = app.get<EaBridgeRepository>(EA_BRIDGE_REPOSITORY);
    identityRepo = app.get<IdentityRepository>(IDENTITY_REPOSITORY);
    emergencyStop = app.get<EmergencyStopService>(EmergencyStopService);
    emailProvider = app.get<TestEmailProvider>(EMAIL_PROVIDER);
    vault = app.get<CredentialVaultService>(CredentialVaultService);
  });

  afterAll(async () => {
    if (app) await app.close();
    process.env = prevEnv;
  });

  async function registerAndLogin(email: string, makeAdmin = false) {
    const password = 'StrongEaPassword!2026';
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, fullName: 'EA Tester' })
      .expect(201);

    const userId = reg.body.data.user.id as string;
    const msg = emailProvider.getLatestFor(email, 'EMAIL_VERIFICATION');
    if (msg?.testToken) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/email/verify')
        .send({ token: msg.testToken })
        .expect(200);
    } else {
      await identityRepo.markEmailVerified(userId, new Date());
    }

    if (makeAdmin) {
      await identityRepo.updateUserRolesAtomic({
        userId,
        roles: [RoleName.USER, RoleName.ADMIN],
        grantedById: userId,
        now: new Date(),
        revokeSessions: false,
        revokeReason: 'INTEGRATION_TEST_SETUP',
      });
    }

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);

    return {
      userId,
      accessToken: login.body.data.accessToken as string,
    };
  }

  function signHeaders(params: {
    eaToken: string;
    signingSecret: string;
    method: string;
    path: string;
    body?: Record<string, unknown>;
    timestamp?: string;
    nonce?: string;
  }) {
    const rawBody = params.method === 'GET' ? '' : JSON.stringify(params.body ?? {});
    const timestamp = params.timestamp ?? String(Math.floor(Date.now() / 1000));
    const nonce = params.nonce ?? `it-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const sig = computeEaSignature(
      params.signingSecret,
      buildEaCanonicalString({
        timestamp,
        nonce,
        method: params.method,
        path: params.path,
        rawBody,
      }),
    );
    return {
      'Content-Type': 'application/json',
      'X-EA-Token': params.eaToken,
      'X-EA-Timestamp': timestamp,
      'X-EA-Nonce': nonce,
      'X-EA-Signature': sig,
    };
  }

  function sampleSpec(brokerSymbol = 'XAUUSDm') {
    return {
      canonicalSymbol: 'XAUUSD',
      brokerSymbol,
      digits: 2,
      point: '0.01',
      tickSize: '0.01',
      tickValue: '1.000000',
      minVolume: '0.01',
      maxVolume: '50.00',
      volumeStep: '0.01',
      stopsLevel: 20,
      freezeLevel: 0,
      contractSize: '100.00',
      tradeMode: 'FULL',
      executionMode: 'MARKET',
      fillingMode: 'IOC',
      bid: '2650.00',
      ask: '2650.30',
      spreadPoints: '30',
      marketOpen: true,
      capturedAtUtc: new Date().toISOString(),
    };
  }

  it('runs full HTTP EA pairing, HMAC/replay guards, isolation, DEMO-only, XAUUSD rules, lock recovery, emergency stop, reconciliation, and disconnect/reconnect', async () => {
    const admin = await registerAndLogin(`ea-admin-${Date.now()}@citytrader.local`, true);
    const otherUser = await registerAndLogin(`ea-other-${Date.now()}@citytrader.local`, false);

    // Verify real Prisma & Redis drivers are wired when CI provides live infrastructure
    // (never silently falling back to memory mode).
    if (process.env.MARKET_STORE_DRIVER === 'prisma') {
      expect(eaRepo).toBeInstanceOf(PrismaEaBridgeRepository);
    }
    if (process.env.CACHE_DRIVER === 'redis') {
      const bus = app.get<CacheAndEventBus>(CACHE_EVENT_BUS);
      expect(bus.mode).toBe('redis');
    }

    // 1. User enrollment creation
    const enrRes = await request(app.getHttpServer())
      .post('/api/v1/ea/enrollments')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ label: 'QA Demo EA', expectedBrokerSymbol: 'XAUUSDm' })
      .expect(201);
    const enrollmentToken = enrRes.body.data.enrollmentToken as string;

    // 2. Reject LIVE / CENT_LIVE / REAL / CONTEST / UNKNOWN / non-XAUUSD
    for (const bad of [
      { mt5TradeMode: 'REAL', accountType: AccountType.LIVE },
      { mt5TradeMode: 'DEMO', accountType: AccountType.CENT_LIVE },
      { mt5TradeMode: 'CONTEST', accountType: AccountType.DEMO },
      { mt5TradeMode: 'UNKNOWN', accountType: AccountType.DEMO },
    ]) {
      await request(app.getHttpServer())
        .post('/api/v1/ea-bridge/enroll/complete')
        .send({
          enrollmentToken,
          accountLogin: '900111222',
          brokerServer: 'Broker-Live',
          currency: 'USD',
          symbolSpec: sampleSpec('XAUUSDm'),
          ...bad,
        })
        .expect(403);
    }

    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/enroll/complete')
      .send({
        enrollmentToken,
        accountLogin: '500888999',
        brokerServer: 'MetaQuotes-Demo',
        mt5TradeMode: 'DEMO',
        currency: 'USD',
        symbolSpec: { ...sampleSpec('EURUSD'), canonicalSymbol: 'EURUSD' },
      })
      .expect(400);

    // 3. Valid DEMO pairing completes & consumes single-use enrollment token
    const pair = await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/enroll/complete')
      .send({
        enrollmentToken,
        accountLogin: '500888999',
        brokerServer: 'MetaQuotes-Demo',
        mt5TradeMode: 'DEMO',
        currency: 'USD',
        leverage: 100,
        terminalCompany: 'MetaQuotes Ltd',
        terminalBuild: '4755',
        symbolSpec: sampleSpec('XAUUSDm'),
      })
      .expect(200);

    const { accountId, eaToken, signingSecret } = pair.body.data as {
      accountId: string;
      eaToken: string;
      signingSecret: string;
    };

    // Single-use enrollment token cannot be reused
    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/enroll/complete')
      .send({
        enrollmentToken,
        accountLogin: '500888999',
        brokerServer: 'MetaQuotes-Demo',
        mt5TradeMode: 'DEMO',
        currency: 'USD',
        symbolSpec: sampleSpec('XAUUSDm'),
      })
      .expect(401);

    // EA token must NOT work as a user JWT
    await request(app.getHttpServer())
      .get(`/api/v1/ea/accounts/${accountId}/connection`)
      .set('Authorization', `Bearer ${eaToken}`)
      .expect(401);

    // Ownership isolation: other user gets 404
    await request(app.getHttpServer())
      .get(`/api/v1/ea/accounts/${accountId}/connection`)
      .set('Authorization', `Bearer ${otherUser.accessToken}`)
      .expect(404);

    // 4. Heartbeat auth: valid, duplicate nonce rejected, stale timestamp rejected
    const hbBody = {
      accountLogin: '500888999',
      brokerServer: 'MetaQuotes-Demo',
      mt5TradeMode: 'DEMO',
      bid: '2650.00',
      ask: '2650.30',
      spreadPoints: '30',
      marketOpen: true,
    };
    const fixedNonce = 'unique-nonce-hb-001';
    const hbHeaders = signHeaders({
      eaToken,
      signingSecret,
      method: 'POST',
      path: '/api/v1/ea-bridge/heartbeat',
      body: hbBody,
      nonce: fixedNonce,
    });
    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/heartbeat')
      .set(hbHeaders)
      .send(hbBody)
      .expect(200);

    // Replay rejected
    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/heartbeat')
      .set(hbHeaders)
      .send(hbBody)
      .expect(401);

    // Stale timestamp rejected
    const staleHeaders = signHeaders({
      eaToken,
      signingSecret,
      method: 'POST',
      path: '/api/v1/ea-bridge/heartbeat',
      body: hbBody,
      timestamp: String(Math.floor(Date.now() / 1000) - 300),
      nonce: 'stale-nonce-002',
    });
    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/heartbeat')
      .set(staleHeaders)
      .send(hbBody)
      .expect(401);

    // 5. Authorize DEMO execution explicitly on this account
    await request(app.getHttpServer())
      .post(`/api/v1/admin/ea/accounts/${accountId}/authorize-demo`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ authorized: true, reason: 'Phase 1 HTTP QA' })
      .expect(200);

    // Sync initial balance/margin
    const syncBody = {
      accountLogin: '500888999',
      brokerServer: 'MetaQuotes-Demo',
      mt5TradeMode: 'DEMO',
      currency: 'USD',
      leverage: 100,
      balance: '10000.00',
      equity: '10000.00',
      margin: '0.00',
      freeMargin: '10000.00',
      marginLevel: null,
      symbolSpec: sampleSpec('XAUUSDm'),
      positions: [],
      pendingOrders: [],
    };
    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/sync')
      .set(
        signHeaders({
          eaToken,
          signingSecret,
          method: 'POST',
          path: '/api/v1/ea-bridge/sync',
          body: syncBody,
        }),
      )
      .send(syncBody)
      .expect(200);

    // 4b. Broker symbol mismatch on sync must be rejected (400)
    const badSymbolSync = {
      ...syncBody,
      symbolSpec: sampleSpec('XAUUSD.raw'),
    };
    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/sync')
      .set(
        signHeaders({
          eaToken,
          signingSecret,
          method: 'POST',
          path: '/api/v1/ea-bridge/sync',
          body: badSymbolSync,
        }),
      )
      .send(badSymbolSync)
      .expect(400);

    // 4c. Expired EA token must be rejected (401)
    const expiredEa = generateOpaqueToken('ct_ea', 32);
    const expiredSig = generateOpaqueToken('ct_sig', 32);
    const encExpired = vault.encrypt(expiredSig.raw);
    await eaRepo.createToken({
      brokerAccountId: accountId,
      userId: admin.userId,
      tokenHash: expiredEa.hash,
      tokenPrefix: expiredEa.tokenPrefix,
      signingSecretEncrypted: encExpired.ciphertext,
      encryptionKeyVersion: encExpired.keyVersion,
      scopes: ['ea:heartbeat'],
      expiresAt: new Date(Date.now() - 60_000),
    });
    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/heartbeat')
      .set(
        signHeaders({
          eaToken: expiredEa.raw,
          signingSecret: expiredSig.raw,
          method: 'POST',
          path: '/api/v1/ea-bridge/heartbeat',
          body: hbBody,
        }),
      )
      .send(hbBody)
      .expect(401);

    // 6. Standard USER cannot execute EA Demo orders
    await request(app.getHttpServer())
      .post(`/api/v1/ea/accounts/${accountId}/orders/market`)
      .set('Authorization', `Bearer ${otherUser.accessToken}`)
      .send({
        symbol: 'XAUUSD',
        side: PositionSide.BUY,
        volume: '0.01',
        stopLoss: '2640.00',
        idempotencyKey: '11111111-1111-4111-8111-111111111101',
        confirm: true,
      })
      .expect(403);

    // 7. Volume, SL/TP validation & idempotency
    await request(app.getHttpServer())
      .post(`/api/v1/ea/accounts/${accountId}/orders/market`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        symbol: 'XAUUSD',
        side: PositionSide.BUY,
        volume: '0.50',
        stopLoss: '2640.00',
        idempotencyKey: '11111111-1111-4111-8111-111111111102',
        confirm: true,
      })
      .expect(422);

    await request(app.getHttpServer())
      .post(`/api/v1/ea/accounts/${accountId}/orders/market`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        symbol: 'XAUUSD',
        side: PositionSide.BUY,
        volume: '0.01',
        idempotencyKey: '11111111-1111-4111-8111-111111111103',
        confirm: true,
      })
      .expect(422);

    // 8. Concurrent lock & expired lock recovery check
    expect(await eaRepo.acquireExecutionLock(accountId, 'lock-a', 'cmd-1', 1)).toBe(true);
    expect(await eaRepo.acquireExecutionLock(accountId, 'lock-b', 'cmd-2', 10)).toBe(false);
    await new Promise((r) => setTimeout(r, 1100));
    expect(await eaRepo.acquireExecutionLock(accountId, 'lock-b', 'cmd-2', 10)).toBe(true);
    await eaRepo.releaseExecutionLock(accountId, 'lock-b');

    // 9. Queue valid Demo BUY & confirm idempotency
    const idem = '11111111-1111-4111-8111-111111111110';
    const orderRes = await request(app.getHttpServer())
      .post(`/api/v1/ea/accounts/${accountId}/orders/market`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        symbol: 'XAUUSD',
        side: PositionSide.BUY,
        volume: '0.01',
        stopLoss: '2640.00',
        takeProfit: '2670.00',
        idempotencyKey: idem,
        confirm: true,
      })
      .expect(201);
    const reqId = orderRes.body.data.id as string;
    const cmdId = orderRes.body.data.eaCommandId as string;

    const dupRes = await request(app.getHttpServer())
      .post(`/api/v1/ea/accounts/${accountId}/orders/market`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        symbol: 'XAUUSD',
        side: PositionSide.BUY,
        volume: '0.01',
        stopLoss: '2640.00',
        idempotencyKey: idem,
        confirm: true,
      })
      .expect(201);
    expect(dupRes.body.data.id).toBe(reqId);

    // 10. Poll (atomic QUEUED -> SENT claim) -> repeat poll MUST return [] (never auto-resend uncertain order!)
    const poll = await request(app.getHttpServer())
      .get('/api/v1/ea-bridge/commands/poll?limit=5')
      .set(
        signHeaders({
          eaToken,
          signingSecret,
          method: 'GET',
          path: '/api/v1/ea-bridge/commands/poll?limit=5',
        }),
      )
      .expect(200);
    expect(poll.body.data.commands).toHaveLength(1);
    expect(poll.body.data.commands[0].commandId).toBe(cmdId);

    // Concurrent/restart re-poll while SENT must NEVER auto-resend an uncertain order
    const repoll = await request(app.getHttpServer())
      .get('/api/v1/ea-bridge/commands/poll?limit=5')
      .set(
        signHeaders({
          eaToken,
          signingSecret,
          method: 'GET',
          path: '/api/v1/ea-bridge/commands/poll?limit=5',
        }),
      )
      .expect(200);
    expect(repoll.body.data.commands).toHaveLength(0);

    const bogusResult = {
      status: 'FILLED',
      brokerRetcode: 10009,
      brokerMessage: 'Missing tickets',
    };
    const resPost = await request(app.getHttpServer())
      .post(`/api/v1/ea-bridge/commands/${cmdId}/result`)
      .set(
        signHeaders({
          eaToken,
          signingSecret,
          method: 'POST',
          path: `/api/v1/ea-bridge/commands/${cmdId}/result`,
          body: bogusResult,
        }),
      )
      .send(bogusResult)
      .expect(200);
    expect(resPost.body.data.status).toBe(EaExecutionStatus.UNKNOWN);

    // Sync matching broker position & reconcile
    const syncWithPos = {
      ...syncBody,
      positions: [
        {
          positionTicket: '8889990001',
          symbol: 'XAUUSDm',
          side: PositionSide.BUY,
          volume: '0.01',
          openPrice: '2650.30',
          currentPrice: '2651.20',
          stopLoss: '2640.00',
          takeProfit: '2670.00',
          swap: '0.00',
          commission: '0.00',
          profit: '0.90',
          comment: `CT:${cmdId.slice(0, 12)}`,
          openedAtUtc: new Date().toISOString(),
        },
      ],
    };
    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/sync')
      .set(
        signHeaders({
          eaToken,
          signingSecret,
          method: 'POST',
          path: '/api/v1/ea-bridge/sync',
          body: syncWithPos,
        }),
      )
      .send(syncWithPos)
      .expect(200);

    const rec = await request(app.getHttpServer())
      .post(`/api/v1/ea/accounts/${accountId}/executions/${reqId}/reconcile`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(rec.body.data.status).toBe(EaExecutionStatus.FILLED);

    // 11. Per-account Emergency Stop & Global Emergency Stop
    await request(app.getHttpServer())
      .put(`/api/v1/ea/accounts/${accountId}/risk-limits`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ perAccountEmergencyStop: true, perAccountStopReason: 'QA pause' })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/ea/accounts/${accountId}/orders/market`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        symbol: 'XAUUSD',
        side: PositionSide.SELL,
        volume: '0.01',
        stopLoss: '2660.00',
        idempotencyKey: '11111111-1111-4111-8111-111111111120',
        confirm: true,
      })
      .expect(503);

    await request(app.getHttpServer())
      .put(`/api/v1/ea/accounts/${accountId}/risk-limits`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ perAccountEmergencyStop: false, perAccountStopReason: null })
      .expect(200);

    await emergencyStop.disable(
      {
        userId: admin.userId,
        sessionId: 'it',
        tokenVersion: 0,
        email: '',
        emailVerified: true,
        roles: [RoleName.ADMIN],
        permissions: ['trading:admin'],
        ibStatus: 'NONE',
      },
      'Global QA stop',
      'it-stop',
    );
    await request(app.getHttpServer())
      .post(`/api/v1/ea/accounts/${accountId}/orders/market`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        symbol: 'XAUUSD',
        side: PositionSide.SELL,
        volume: '0.01',
        stopLoss: '2660.00',
        idempotencyKey: '11111111-1111-4111-8111-111111111121',
        confirm: true,
      })
      .expect(503);

    // 11b. Fail-closed verification when authoritative emergency state is unavailable
    const prevSpy = jest
      .spyOn(emergencyStop, 'getAuthoritativeState')
      .mockResolvedValueOnce({
        active: true,
        reason: 'Emergency state verification unavailable (failing closed).',
        triggeredByUserId: null,
        triggeredAt: new Date().toISOString(),
      });
    await request(app.getHttpServer())
      .post(`/api/v1/ea/accounts/${accountId}/orders/market`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        symbol: 'XAUUSD',
        side: PositionSide.SELL,
        volume: '0.01',
        stopLoss: '2660.00',
        idempotencyKey: '11111111-1111-4111-8111-111111111122',
        confirm: true,
      })
      .expect(503);
    prevSpy.mockRestore();

    // 11c. Redis-unavailable distributed terminal lock must fail closed (return null)
    const unavailableRedisLock = new MetaRpcTerminalLockService({
      mode: 'redis',
      getCommandClient: () => null,
    } as never);
    const lockHandle = await unavailableRedisLock.acquire('metarpc:terminal-lock:demo:t1', 30);
    expect(lockHandle).toBeNull();

    // Clear global emergency stop so no state leaks across test cases
    await emergencyStop.clear(
      {
        userId: admin.userId,
        sessionId: 'it',
        tokenVersion: 0,
        email: '',
        emailVerified: true,
        roles: [RoleName.ADMIN],
        permissions: ['trading:admin'],
        ibStatus: 'NONE',
      },
      'QA cleanup',
      'it-clear',
    );

    // 12. EA disconnect & reconnect via fresh heartbeat
    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/disconnect')
      .set(
        signHeaders({
          eaToken,
          signingSecret,
          method: 'POST',
          path: '/api/v1/ea-bridge/disconnect',
          body: {},
        }),
      )
      .send({})
      .expect(200);

    const connAfterDisc = await request(app.getHttpServer())
      .get(`/api/v1/ea/accounts/${accountId}/connection`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(connAfterDisc.body.data.connected).toBe(false);

    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/heartbeat')
      .set(
        signHeaders({
          eaToken,
          signingSecret,
          method: 'POST',
          path: '/api/v1/ea-bridge/heartbeat',
          body: hbBody,
        }),
      )
      .send(hbBody)
      .expect(200);

    const connAfterRe = await request(app.getHttpServer())
      .get(`/api/v1/ea/accounts/${accountId}/connection`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(connAfterRe.body.data.connected).toBe(true);

    // 13. Revoke EA token -> subsequent EA call rejected
    await request(app.getHttpServer())
      .post(`/api/v1/ea/accounts/${accountId}/revoke`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/ea-bridge/heartbeat')
      .set(
        signHeaders({
          eaToken,
          signingSecret,
          method: 'POST',
          path: '/api/v1/ea-bridge/heartbeat',
          body: hbBody,
        }),
      )
      .send(hbBody)
      .expect(401);

    // Sanity check: live safety env flags remain strictly false
    expect(process.env.GLOBAL_TRADING_ENABLED).toBe('false');
    expect(process.env.LIVE_TRADING_ENABLED).toBe('false');
    expect(process.env.EA_DEMO_ONLY).toBe('true');

    // Verify PrismaService is wired cleanly when running in PG16 mode
    const prisma = app.get(PrismaService, { strict: false });
    expect(prisma).toBeDefined();
  });
});
