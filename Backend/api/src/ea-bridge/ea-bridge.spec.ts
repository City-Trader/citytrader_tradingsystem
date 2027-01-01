import {
  AccountConnectionMethod,
  AccountType,
  EaExecutionStatus,
  MarketDataProviderType,
  Mt5AccountMode,
  PositionSide,
  RoleName,
} from '@bui-help/shared-types';
import { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MemoryBrokerAccountRepository } from '../accounts/memory-broker-account.repository';
import { AccountsService } from '../accounts/accounts.service';
import { AuditService } from '../audit/audit.service';
import { MemoryAuditRepository } from '../audit/memory-audit.repository';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { TradingConnectorRegistry } from '../broker/trading-connector.registry';
import { CredentialVaultService } from '../broker/services/credential-vault.service';
import { AppConfigService } from '../config/app-config.service';
import { MemoryBusService } from '../redis/memory-bus.service';
import { EmergencyStopService } from '../trading/emergency-stop.service';
import { EaAuthGuard } from './ea-auth.guard';
import { EaBridgeConnector } from './ea-bridge.connector';
import { EaBridgeService } from './ea-bridge.service';
import { buildEaCanonicalString, computeEaSignature } from './ea-crypto.util';
import { EaValidationService } from './ea-validation.service';
import { MemoryEaBridgeRepository } from './memory-ea-bridge.repository';

function makeSpec(brokerSymbol = 'XAUUSDm') {
  return {
    canonicalSymbol: 'XAUUSD' as const,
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

function makeHarness(overrides: Record<string, unknown> = {}) {
  const configService = new ConfigService({
    NODE_ENV: 'test',
    MARKET_STORE_DRIVER: 'memory',
    CACHE_DRIVER: 'memory',
    GLOBAL_TRADING_ENABLED: false,
    LIVE_TRADING_ENABLED: false,
    EA_CONNECTOR_ENABLED: true,
    EA_DEMO_ONLY: true,
    EA_DEMO_TRADING_ENABLED: true,
    EA_REQUIRE_HTTPS: false,
    EA_HEARTBEAT_STALE_MS: 45000,
    EA_TIMESTAMP_SKEW_SEC: 60,
    XAUUSD_TRADING_ENABLED: true,
    TRADING_REQUIRE_STOP_LOSS: true,
    TRADING_DEFAULT_LOT: 0.01,
    TRADING_MAX_LOT_DEFAULT: 0.1,
    TRADING_MAX_POSITIONS_DEFAULT: 3,
    TRADING_MAX_PENDING_ORDERS_DEFAULT: 3,
    CREDENTIAL_ENCRYPTION_KEY: 'test-only-encryption-key-with-at-least-32-chars',
    ...overrides,
  });
  const config = new AppConfigService(configService);
  const eaRepo = new MemoryEaBridgeRepository();
  const accountRepo = new MemoryBrokerAccountRepository();
  const auditRepo = new MemoryAuditRepository();
  const audit = new AuditService(auditRepo);
  const bus = new MemoryBusService();
  const vault = new CredentialVaultService(config);
  const validator = new EaValidationService();
  const emergencyStop = new EmergencyStopService(config, {} as never, bus, audit);
  const accounts = {
    getOwnedRecordOrThrow: (id: string, userId: string) =>
      accountRepo.findByIdForUser(id, userId).then((a) => {
        if (!a) throw new Error('ACCOUNT_NOT_FOUND');
        return a;
      }),
    getOwned: async (id: string, userId: string) => {
      const a = await accountRepo.findByIdForUser(id, userId);
      if (!a) throw new Error('ACCOUNT_NOT_FOUND');
      return a;
    },
    publishEvent: jest.fn().mockResolvedValue(undefined),
    toDto: (a: unknown) => a,
  } as unknown as AccountsService;

  const service = new EaBridgeService(
    config,
    eaRepo,
    accountRepo,
    accounts,
    vault,
    validator,
    emergencyStop,
    audit,
  );
  const registry = new TradingConnectorRegistry();
  const connector = new EaBridgeConnector(registry, service, accounts, eaRepo, accountRepo);
  connector.onModuleInit();
  const guard = new EaAuthGuard(config, eaRepo, vault);

  const adminUser: AuthenticatedPrincipal = {
    userId: 'user-admin-1',
    sessionId: 'sess-1',
    tokenVersion: 0,
    email: 'admin@citytrader.local',
    emailVerified: true,
    roles: [RoleName.ADMIN],
    permissions: [
      'accounts:read:own',
      'ea:connect:own',
      'ea:disconnect:own',
      'trading:execute:ea-demo',
      'trading:risk:manage:own',
      'trading:admin',
    ],
    ibStatus: 'NONE',
  };

  const standardUser: AuthenticatedPrincipal = {
    ...adminUser,
    userId: 'user-std-1',
    roles: [RoleName.USER],
    permissions: ['accounts:read:own', 'ea:connect:own', 'ea:disconnect:own', 'trading:risk:manage:own'],
  };

  return { config, eaRepo, accountRepo, emergencyStop, service, registry, guard, adminUser, standardUser, vault };
}

function mockHttpContext(params: {
  method: string;
  url: string;
  rawBody: string;
  headers: Record<string, string>;
}): ExecutionContext {
  const req = {
    method: params.method,
    originalUrl: params.url,
    url: params.url,
    rawBody: params.rawBody,
    headers: params.headers,
    protocol: 'https',
    ip: '127.0.0.1',
    socket: { encrypted: true },
  };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('Phase 1 XAUUSD DEMO-only MT5 EA Bridge', () => {
  it('enrolls verified DEMO account with broker symbol mapping and rejects REAL/CONTEST/UNKNOWN & non-XAUUSD', async () => {
    const h = makeHarness();
    expect(h.registry.has(AccountConnectionMethod.EA_BRIDGE)).toBe(true);

    const enr = await h.service.createEnrollment(
      h.adminUser,
      { label: 'Demo EA', expectedBrokerSymbol: 'XAUUSDm' },
      'corr-1',
    );
    expect(enr.demoOnly).toBe(true);
    expect(enr.canonicalSymbol).toBe('XAUUSD');

    // REAL rejected
    await expect(
      h.service.completeEnrollment(
        {
          enrollmentToken: enr.enrollmentToken,
          accountLogin: '999000111',
          brokerServer: 'Broker-Live',
          mt5TradeMode: 'REAL',
          accountType: AccountType.LIVE,
          currency: 'USD',
          symbolSpec: makeSpec('XAUUSDm'),
        },
        'corr-real',
        '127.0.0.1',
      ),
    ).rejects.toThrow(/LIVE|REAL/i);

    // CONTEST rejected
    await expect(
      h.service.completeEnrollment(
        {
          enrollmentToken: enr.enrollmentToken,
          accountLogin: '999000111',
          brokerServer: 'Broker-Contest',
          mt5TradeMode: 'CONTEST',
          currency: 'USD',
          symbolSpec: makeSpec('XAUUSDm'),
        },
        'corr-contest',
        '127.0.0.1',
      ),
    ).rejects.toThrow(/CONTEST/i);

    // Non-XAUUSD rejected
    await expect(
      h.service.completeEnrollment(
        {
          enrollmentToken: enr.enrollmentToken,
          accountLogin: '500111222',
          brokerServer: 'MetaQuotes-Demo',
          mt5TradeMode: 'DEMO',
          currency: 'USD',
          symbolSpec: { ...makeSpec('EURUSD'), canonicalSymbol: 'EURUSD' as 'XAUUSD' },
        },
        'corr-fx',
        '127.0.0.1',
      ),
    ).rejects.toThrow(/XAUUSD/i);

    // Valid DEMO completes and consumes enrollment token (cannot be reused!)
    const issued = await h.service.completeEnrollment(
      {
        enrollmentToken: enr.enrollmentToken,
        accountLogin: '500111222',
        brokerServer: 'MetaQuotes-Demo',
        mt5TradeMode: 'DEMO',
        currency: 'USD',
        leverage: 100,
        symbolSpec: makeSpec('XAUUSDm'),
      },
      'corr-ok',
      '127.0.0.1',
    );
    expect(issued.brokerSymbol).toBe('XAUUSDm');
    expect(issued.accountType).toBe('DEMO');
    expect(issued.demoExecutionAuthorized).toBe(false);

    // Reuse rejected
    await expect(
      h.service.completeEnrollment(
        {
          enrollmentToken: enr.enrollmentToken,
          accountLogin: '500111222',
          brokerServer: 'MetaQuotes-Demo',
          mt5TradeMode: 'DEMO',
          currency: 'USD',
          symbolSpec: makeSpec('XAUUSDm'),
        },
        'corr-reuse',
        '127.0.0.1',
      ),
    ).rejects.toThrow(/used|invalid/i);
  });

  it('enforces HMAC-SHA256, timestamp skew, nonce replay prevention, and token revocation in EaAuthGuard', async () => {
    const h = makeHarness();
    const enr = await h.service.createEnrollment(h.adminUser, { expectedBrokerSymbol: 'XAUUSD' }, 'c1');
    const issued = await h.service.completeEnrollment(
      {
        enrollmentToken: enr.enrollmentToken,
        accountLogin: '500222333',
        brokerServer: 'MetaQuotes-Demo',
        mt5TradeMode: 'DEMO',
        currency: 'USD',
        symbolSpec: makeSpec('XAUUSD'),
      },
      'c2',
      '127.0.0.1',
    );

    const url = '/api/v1/ea-bridge/heartbeat';
    const rawBody = JSON.stringify({ accountLogin: '500222333', brokerServer: 'MetaQuotes-Demo', mt5TradeMode: 'DEMO' });
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = 'nonce-unique-123456';
    const sig = computeEaSignature(
      issued.signingSecret,
      buildEaCanonicalString({ timestamp: ts, nonce, method: 'POST', path: url, rawBody }),
    );

    // Valid passes
    await expect(
      h.guard.canActivate(
        mockHttpContext({
          method: 'POST',
          url,
          rawBody,
          headers: {
            'x-ea-token': issued.eaToken,
            'x-ea-timestamp': ts,
            'x-ea-nonce': nonce,
            'x-ea-signature': sig,
          },
        }),
      ),
    ).resolves.toBe(true);

    // Replay rejected
    await expect(
      h.guard.canActivate(
        mockHttpContext({
          method: 'POST',
          url,
          rawBody,
          headers: {
            'x-ea-token': issued.eaToken,
            'x-ea-timestamp': ts,
            'x-ea-nonce': nonce,
            'x-ea-signature': sig,
          },
        }),
      ),
    ).rejects.toThrow(/Replayed/i);

    // Tampered signature rejected
    await expect(
      h.guard.canActivate(
        mockHttpContext({
          method: 'POST',
          url,
          rawBody,
          headers: {
            'x-ea-token': issued.eaToken,
            'x-ea-timestamp': ts,
            'x-ea-nonce': 'nonce-fresh-999999',
            'x-ea-signature': '0'.repeat(64),
          },
        }),
      ),
    ).rejects.toThrow(/signature/i);

    // GET /api/v1/ea-bridge/commands/poll?limit=1 requires FIPS 180-4 empty-body SHA-256
    // (e3b0c442...) in the canonical string; missing body hash must fail with 401.
    const pollUrl = '/api/v1/ea-bridge/commands/poll?limit=1';
    const pollNonceValid = 'nonce-poll-empty-sha256-ok';
    const emptySha256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const pollSigValid = computeEaSignature(
      issued.signingSecret,
      `${ts}:${pollNonceValid}:GET:${pollUrl}:${emptySha256}`,
    );
    await expect(
      h.guard.canActivate(
        mockHttpContext({
          method: 'GET',
          url: pollUrl,
          rawBody: undefined as unknown as string,
          headers: {
            'x-ea-token': issued.eaToken,
            'x-ea-timestamp': ts,
            'x-ea-nonce': pollNonceValid,
            'x-ea-signature': pollSigValid,
          },
        }),
      ),
    ).resolves.toBe(true);

    const pollNonceBad = 'nonce-poll-missing-bodyhash';
    const pollSigBad = computeEaSignature(
      issued.signingSecret,
      `${ts}:${pollNonceBad}:GET:${pollUrl}:`,
    );
    await expect(
      h.guard.canActivate(
        mockHttpContext({
          method: 'GET',
          url: pollUrl,
          rawBody: undefined as unknown as string,
          headers: {
            'x-ea-token': issued.eaToken,
            'x-ea-timestamp': ts,
            'x-ea-nonce': pollNonceBad,
            'x-ea-signature': pollSigBad,
          },
        }),
      ),
    ).rejects.toThrow(/Invalid EA HMAC-SHA256 signature/i);

    // Revoke token -> rejected
    await h.service.revokeEaCredentials(h.adminUser, issued.accountId, 'c3');
    const nonce2 = 'nonce-after-revoke-1';
    const sig2 = computeEaSignature(
      issued.signingSecret,
      buildEaCanonicalString({ timestamp: ts, nonce: nonce2, method: 'POST', path: url, rawBody }),
    );
    await expect(
      h.guard.canActivate(
        mockHttpContext({
          method: 'POST',
          url,
          rawBody,
          headers: {
            'x-ea-token': issued.eaToken,
            'x-ea-timestamp': ts,
            'x-ea-nonce': nonce2,
            'x-ea-signature': sig2,
          },
        }),
      ),
    ).rejects.toThrow(/revoked/i);
  });

  it('executes DEMO-only lifecycle with idempotency, risk checks, lock safety, non-blind reconciliation, and live blocked', async () => {
    const h = makeHarness();
    const enr = await h.service.createEnrollment(h.adminUser, { expectedBrokerSymbol: 'XAUUSDm' }, 'c1');
    const issued = await h.service.completeEnrollment(
      {
        enrollmentToken: enr.enrollmentToken,
        accountLogin: '500333444',
        brokerServer: 'MetaQuotes-Demo',
        mt5TradeMode: 'DEMO',
        currency: 'USD',
        leverage: 100,
        symbolSpec: makeSpec('XAUUSDm'),
      },
      'c2',
      '127.0.0.1',
    );

    // Standard USER cannot execute without trading:execute:ea-demo permission
    await expect(
      h.service.queueMarketOrder(
        h.standardUser,
        {
          userId: h.standardUser.userId,
          accountId: issued.accountId,
          side: PositionSide.BUY,
          volume: '0.01',
          stopLoss: '2640.00',
          idempotencyKey: '00000000-0000-4000-8000-000000000001',
          correlationId: 'c-std',
        },
        true,
      ),
    ).rejects.toThrow(/trading:execute:ea-demo/i);

    // Requires explicit per-account demo authorization
    await expect(
      h.service.queueMarketOrder(
        h.adminUser,
        {
          userId: h.adminUser.userId,
          accountId: issued.accountId,
          side: PositionSide.BUY,
          volume: '0.01',
          stopLoss: '2640.00',
          idempotencyKey: '00000000-0000-4000-8000-000000000002',
          correlationId: 'c-unauth',
        },
        true,
      ),
    ).rejects.toThrow(/not yet authorized/i);

    await h.service.setDemoExecutionAuthorization(h.adminUser, issued.accountId, true, 'Demo QA', 'c-auth');

    // Missing Stop Loss blocked by default Demo risk policy
    await expect(
      h.service.queueMarketOrder(
        h.adminUser,
        {
          userId: h.adminUser.userId,
          accountId: issued.accountId,
          side: PositionSide.BUY,
          volume: '0.01',
          idempotencyKey: '00000000-0000-4000-8000-000000000003',
          correlationId: 'c-nosl',
        },
        true,
      ),
    ).rejects.toThrow(/Stop Loss is required/i);

    // Oversized volume blocked (>0.10 lot)
    await expect(
      h.service.queueMarketOrder(
        h.adminUser,
        {
          userId: h.adminUser.userId,
          accountId: issued.accountId,
          side: PositionSide.BUY,
          volume: '0.50',
          stopLoss: '2640.00',
          idempotencyKey: '00000000-0000-4000-8000-000000000004',
          correlationId: 'c-big',
        },
        true,
      ),
    ).rejects.toThrow(/maximum allowed volume/i);

    // Valid Demo Market BUY queued while GLOBAL_TRADING_ENABLED=false & LIVE_TRADING_ENABLED=false
    const idemKey = '00000000-0000-4000-8000-000000000010';
    const order = await h.service.queueMarketOrder(
      h.adminUser,
      {
        userId: h.adminUser.userId,
        accountId: issued.accountId,
        side: PositionSide.BUY,
        volume: '0.01',
        stopLoss: '2640.00',
        takeProfit: '2670.00',
        idempotencyKey: idemKey,
        correlationId: 'c-buy',
      },
      true,
    );
    expect(order.status).toBe(EaExecutionStatus.QUEUED);
    expect(order.isDemo).toBe(true);
    expect(order.brokerSymbol).toBe('XAUUSDm');

    // Idempotency returns original request without duplicating
    const dup = await h.service.queueMarketOrder(
      h.adminUser,
      {
        userId: h.adminUser.userId,
        accountId: issued.accountId,
        side: PositionSide.BUY,
        volume: '0.01',
        stopLoss: '2640.00',
        idempotencyKey: idemKey,
        correlationId: 'c-buy-dup',
      },
      true,
    );
    expect(dup.id).toBe(order.id);

    // Poll -> Ack (must NOT mark FILLED!) -> Bogus FILLED without ticket -> downgraded to UNKNOWN -> Reconcile
    const polled = await h.service.pollCommands({
      tokenId: issued.eaTokenId,
      accountId: issued.accountId,
      userId: h.adminUser.userId,
      scopes: ['ea:commands'],
    });
    expect(polled).toHaveLength(1);

    const acked = await h.service.acknowledgeCommand(
      { tokenId: issued.eaTokenId, accountId: issued.accountId, userId: h.adminUser.userId, scopes: ['ea:commands'] },
      polled[0].commandId,
      {},
    );
    expect(acked.status).toBe(EaExecutionStatus.ACKNOWLEDGED);

    const downgraded = await h.service.reportCommandResult(
      { tokenId: issued.eaTokenId, accountId: issued.accountId, userId: h.adminUser.userId, scopes: ['ea:commands'] },
      polled[0].commandId,
      { status: 'FILLED', brokerRetcode: 10009, brokerMessage: 'Missing tickets test' },
      'c-res',
    );
    expect(downgraded.status).toBe(EaExecutionStatus.UNKNOWN);

    // Sync matching position -> reconcile promotes UNKNOWN -> FILLED
    await h.service.handleSync(
      { tokenId: issued.eaTokenId, accountId: issued.accountId, userId: h.adminUser.userId, scopes: ['ea:sync'] },
      {
        accountLogin: '500333444',
        brokerServer: 'MetaQuotes-Demo',
        mt5TradeMode: 'DEMO',
        currency: 'USD',
        leverage: 100,
        balance: '10000.00',
        equity: '10002.00',
        margin: '26.50',
        freeMargin: '9975.50',
        positions: [
          {
            positionTicket: '777888999',
            symbol: 'XAUUSDm',
            side: PositionSide.BUY,
            volume: '0.01',
            openPrice: '2650.30',
            currentPrice: '2652.30',
            stopLoss: '2640.00',
            takeProfit: '2670.00',
            swap: '0.00',
            commission: '0.00',
            profit: '2.00',
            comment: `CT:${polled[0].commandId.slice(0, 12)}`,
            openedAtUtc: new Date().toISOString(),
          },
        ],
        pendingOrders: [],
      },
      'c-sync',
    );

    const reconciled = await h.service.reconcileExecution(h.adminUser, issued.accountId, order.id, 'c-rec');
    expect(reconciled.status).toBe(EaExecutionStatus.FILLED);
    expect(reconciled.positionTicket).toBe('777888999');

    // Emergency Stop halts new commands immediately
    await h.emergencyStop.disable(h.adminUser, 'QA halt', 'c-halt');
    await expect(
      h.service.queueMarketOrder(
        h.adminUser,
        {
          userId: h.adminUser.userId,
          accountId: issued.accountId,
          side: PositionSide.SELL,
          volume: '0.01',
          stopLoss: '2660.00',
          idempotencyKey: '00000000-0000-4000-8000-000000000099',
          correlationId: 'c-blocked',
        },
        true,
      ),
    ).rejects.toThrow(/Emergency stop/i);

    expect(Mt5AccountMode.DEMO).toBe('DEMO');
    expect(MarketDataProviderType.EA_BRIDGE).toBe('EA_BRIDGE');
  });

  it('prevents duplicate/concurrent command delivery, handles expired commands, lost responses, account switch, and blocks connector RBAC bypass', async () => {
    const h = makeHarness();
    const enr = await h.service.createEnrollment(h.adminUser, { expectedBrokerSymbol: 'XAUUSDm' }, 'c-rec-1');
    const issued = await h.service.completeEnrollment(
      {
        enrollmentToken: enr.enrollmentToken,
        accountLogin: '500444555',
        brokerServer: 'MetaQuotes-Demo',
        mt5TradeMode: 'DEMO',
        currency: 'USD',
        leverage: 100,
        symbolSpec: makeSpec('XAUUSDm'),
      },
      'c-rec-2',
      '127.0.0.1',
    );
    await h.service.setDemoExecutionAuthorization(h.adminUser, issued.accountId, true, 'Recovery QA', 'c-rec-auth');

    const eaCtx = {
      tokenId: issued.eaTokenId,
      accountId: issued.accountId,
      userId: h.adminUser.userId,
      scopes: ['ea:commands', 'ea:heartbeat', 'ea:sync'],
    };

    // 1. EaBridgeConnector must NOT silently mint 'trading:execute:ea-demo'
    const connector = h.registry.resolve({
      connectionMethod: AccountConnectionMethod.EA_BRIDGE,
    });
    await expect(
      connector.executeMarketOrder({
        userId: h.adminUser.userId,
        accountId: issued.accountId,
        side: PositionSide.BUY,
        volume: '0.01',
        stopLoss: '2640.00',
        idempotencyKey: '00000000-0000-4000-8000-000000000101',
        correlationId: 'c-bypass',
      }),
    ).rejects.toThrow(/trading:execute:ea-demo/i);

    // 2. Concurrent connector poll race: exactly ONE instance claims the command
    const req1 = await h.service.queueMarketOrder(
      h.adminUser,
      {
        userId: h.adminUser.userId,
        accountId: issued.accountId,
        side: PositionSide.BUY,
        volume: '0.01',
        stopLoss: '2640.00',
        idempotencyKey: '00000000-0000-4000-8000-000000000102',
        correlationId: 'c-race',
      },
      true,
    );
    const [pollA, pollB] = await Promise.all([
      h.service.pollCommands(eaCtx, 5),
      h.service.pollCommands(eaCtx, 5),
    ]);
    expect(pollA.length + pollB.length).toBe(1);

    // 3. Lost network response / restart after OrderSend before ack:
    //    Re-poll MUST return [] (never auto-resend uncertain order!)
    const pollC = await h.service.pollCommands(eaCtx, 5);
    expect(pollC).toHaveLength(0);
    // Unresolved execution stays UNKNOWN upon reconciliation without matching broker position
    const recStillUnknown = await h.service.reconcileExecution(
      h.adminUser,
      issued.accountId,
      req1.id,
      'c-still-unk',
    );
    expect(recStillUnknown.status).toBe(EaExecutionStatus.UNKNOWN);

    // 4. Expired command must never be returned by poll or accepted by ack
    const expiredReq = await h.eaRepo.createExecutionRequest({
      eaCommandId: '00000000-0000-4000-8000-000000000199',
      userId: h.adminUser.userId,
      brokerAccountId: issued.accountId,
      idempotencyKey: '00000000-0000-4000-8000-000000000103',
      commandType: 'OPEN_MARKET' as never,
      canonicalSymbol: 'XAUUSD',
      brokerSymbol: 'XAUUSDm',
      side: PositionSide.BUY,
      orderType: null,
      volume: '0.01',
      remainingVolume: '0.01',
      requestedPrice: null,
      stopLoss: '2640.00',
      takeProfit: null,
      deviationPoints: 30,
      positionTicket: null,
      orderTicket: null,
      status: EaExecutionStatus.QUEUED,
      isDemo: true,
      verifiedDemoAt: new Date(),
      expiresAt: new Date(Date.now() - 5000),
      correlationId: 'c-exp',
    });
    expect(await h.service.pollCommands(eaCtx, 5)).toHaveLength(0);
    await expect(h.service.acknowledgeCommand(eaCtx, expiredReq.eaCommandId, {})).rejects.toThrow(/expired/i);
    const afterExp = await h.eaRepo.findExecutionByCommandId(expiredReq.eaCommandId, issued.accountId);
    expect(afterExp?.status).toBe(EaExecutionStatus.UNKNOWN);

    // 5. Terminal account switch (login or server changed) rejected
    await expect(
      h.service.handleHeartbeat(
        eaCtx,
        { accountLogin: '999999999', brokerServer: 'MetaQuotes-Demo', mt5TradeMode: 'DEMO' },
        'c-switch-login',
      ),
    ).rejects.toThrow(/login does not match/i);
    await expect(
      h.service.handleHeartbeat(
        eaCtx,
        { accountLogin: '500444555', brokerServer: 'Other-Server', mt5TradeMode: 'DEMO' },
        'c-switch-srv',
      ),
    ).rejects.toThrow(/server does not match/i);
  });
});
