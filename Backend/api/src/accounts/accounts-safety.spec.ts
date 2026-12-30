import {
  AccountType,
  ErrorCode,
  MarketDataProviderType,
  RoleName,
} from '@bui-help/shared-types';
import { Test } from '@nestjs/testing';
import { AccountsService } from './accounts.service';
import {
  BrokerServerConflictError,
} from './broker-account-repository.interface';
import { MemoryBrokerAccountRepository } from './memory-broker-account.repository';
import { PrismaBrokerAccountRepository } from './prisma-broker-account.repository';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';
import { MetaRpcReadOnlyClient } from '../broker/metarpc/metarpc-client.interface';
import { MetaRpcTradingAccountProvider } from '../broker/providers/metarpc-trading-account.provider';
import { MockTradingAccountProvider } from '../broker/providers/mock-trading-account.provider';
import { EmergencyStopService } from '../trading/emergency-stop.service';
import { TradeSafetyService } from '../trading/trade-safety.service';

const userA: AuthenticatedPrincipal = {
  userId: 'user-a-id',
  sessionId: 'sess-a',
  tokenVersion: 0,
  email: 'a@example.test',
  emailVerified: true,
  roles: [RoleName.USER],
  permissions: ['accounts:read:own', 'accounts:manage:own'],
  ibStatus: 'NONE',
};

const userB: AuthenticatedPrincipal = {
  userId: 'user-b-id',
  sessionId: 'sess-b',
  tokenVersion: 0,
  email: 'b@example.test',
  emailVerified: true,
  roles: [RoleName.USER],
  permissions: ['accounts:read:own', 'accounts:manage:own'],
  ibStatus: 'NONE',
};

function makeConfig(overrides: Record<string, unknown> = {}) {
  const nodeEnv = String(overrides.nodeEnv ?? 'test');
  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    isDeployed: nodeEnv === 'production' || nodeEnv === 'staging',
    globalTradingEnabled: false,
    liveTradingEnabled: false,
    demoSimulatedTradingEnabled: false,
    marketBrokerServer: 'MOCK-MARKET-SERVER',
    metarpcEnabled: true,
    metarpcConfigured: true,
    metarpcDemoOnly: true,
    metarpcReadOnly: true,
    metarpcServer: 'Authorized-MetaRPC-Demo',
    metarpcLogin: '500999888',
    metarpcTerminalId: 'tid-test-only',
    metarpcHistoryMaxLookbackDays: 90,
    ...overrides,
  } as AppConfigService;
}

function makeMetaRpcClient(overrides: Partial<MetaRpcReadOnlyClient> = {}): MetaRpcReadOnlyClient {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    adapterKind: 'OFFICIAL_REST_API',
    connect: jest.fn(async () => true),
    attachExistingTerminal: jest.fn(async () => ({}) as never),
    disconnect: jest.fn(async () => undefined),
    closeChannelOnly: jest.fn(),
    getAccountSummary: jest.fn(async () => ({
      login: 500999888,
      currency: 'USD',
      balance: 5000,
      equity: 5000,
      credit: 0,
      margin: 0,
      freeMargin: 5000,
      marginLevel: 0,
      leverage: 100,
      name: 'Demo',
      server: 'Authorized-MetaRPC-Demo',
      company: 'Broker Ltd.',
      tradeMode: 'DEMO' as const,
      tradeModeCode: 0,
      serverTime: nowSec,
      serverTimeUtc: nowSec,
      utcServerShiftMinutes: 0,
    })),
    getSymbolParamsMany: jest.fn(async () => []),
    getSymbolParams: jest.fn(async () => null),
    ensureSymbol: jest.fn(),
    getSymbolTick: jest.fn(),
    priceHistory: jest.fn(async () => []),
    streamTicks: jest.fn(),
    getOpenedOrders: jest.fn(async () => ({ positions: [], orders: [] })),
    getPositionsHistory: jest.fn(async () => []),
    getOrderHistory: jest.fn(async () => ({ deals: [] })),
    ...overrides,
  };
}

function setupService(params: {
  configOverrides?: Record<string, unknown>;
  useMetaRpc?: boolean;
  metaRpcClient?: MetaRpcReadOnlyClient;
  emergencyFn?: jest.Mock;
} = {}) {
  const cfg = makeConfig(params.configOverrides);
  const repo = new MemoryBrokerAccountRepository();
  const client = params.metaRpcClient ?? makeMetaRpcClient();
  const provider = params.useMetaRpc
    ? new MetaRpcTradingAccountProvider(cfg, client)
    : new MockTradingAccountProvider();
  const vault = { encrypt: jest.fn((v: string) => ({ ciphertext: `enc:${v.length}`, keyVersion: 1 })) };
  const marketData = { getLatestQuoteSync: jest.fn(() => null) };
  const audit = { log: jest.fn(async () => undefined) };
  const bus = { publish: jest.fn(async () => undefined) };
  const emergencyFn =
    params.emergencyFn ??
    jest.fn(async () => ({
      active: false,
      reason: null,
      triggeredByUserId: null,
      triggeredAt: null,
    }));
  const emergencyStop = { getAuthoritativeState: emergencyFn } as unknown as EmergencyStopService;

  const service = new AccountsService(
    cfg,
    repo,
    provider,
    vault as never,
    marketData as never,
    audit as never,
    bus as never,
    emergencyStop,
    params.useMetaRpc ? client : undefined,
  );
  return { service, repo, audit, vault, emergencyFn, client };
}

describe('Accounts Backend Safety Hardening', () => {
  it('1-4. reports active/inactive emergency stop and fails closed on DB errors or invalid states', async () => {
    const active = setupService({
      emergencyFn: jest.fn(async () => ({
        active: true,
        reason: 'Operator halt',
        triggeredByUserId: 'admin',
        triggeredAt: new Date().toISOString(),
      })),
    });
    expect(await active.service.getProvidersStatus()).toMatchObject({
      emergencyStopActive: true,
      emergencyStopReason: 'Operator halt',
    });

    const inactive = setupService();
    expect(await inactive.service.getProvidersStatus()).toMatchObject({
      emergencyStopActive: false,
      emergencyStopReason: null,
    });

    const dbFail = setupService({
      emergencyFn: jest.fn(async () => {
        throw new Error('PG password=secret connection failed');
      }),
    });
    const failStatus = await dbFail.service.getProvidersStatus();
    expect(failStatus.emergencyStopActive).toBe(true);
    expect(failStatus.emergencyStopReason).not.toContain('password');
    expect(failStatus.emergencyStopReason).not.toContain('PG');

    const malformed = setupService({
      emergencyFn: jest.fn(async () => ({ active: 'false' })),
    });
    const badStatus = await malformed.service.getProvidersStatus();
    expect(badStatus.emergencyStopActive).toBe(true);
    expect(badStatus.emergencyStopReason).toContain('failing closed');
  });

  it('5 & 21. blocks connect when emergency stop activates mid-flight with zero orphan servers/accounts/credentials', async () => {
    const emergencyFn = jest
      .fn()
      .mockResolvedValueOnce({ active: false, reason: null, triggeredByUserId: null, triggeredAt: null })
      .mockResolvedValueOnce({ active: true, reason: 'Mid-flight halt', triggeredByUserId: 'admin', triggeredAt: new Date().toISOString() });

    const { service, repo, vault } = setupService({ emergencyFn });
    const resolveSpy = jest.spyOn(repo, 'resolveBrokerServer');
    const createSpy = jest.spyOn(repo, 'create');

    await expect(
      service.connect(
        userA,
        {
          provider: MarketDataProviderType.MOCK,
          accountLogin: '500111222',
          accountType: AccountType.DEMO,
          credentialSecret: 'do-not-encrypt-on-halt',
        },
        'corr-midflight',
      ),
    ).rejects.toMatchObject({ response: { code: ErrorCode.TRADING_DISABLED } });

    expect(resolveSpy).not.toHaveBeenCalled();
    expect(createSpy).not.toHaveBeenCalled();
    expect(vault.encrypt).not.toHaveBeenCalled();
    expect(await repo.listByUser(userA.userId)).toHaveLength(0);
  });

  it('6-10. enforces MOCK restrictions in production/staging, allows dev/test MOCK, rejects unknown/mismatched providers', async () => {
    for (const env of ['production', 'staging', 'canary']) {
      const { service, repo } = setupService({ configOverrides: { nodeEnv: env } });
      await expect(
        service.connect(
          userA,
          { provider: MarketDataProviderType.MOCK, accountLogin: '500111222', accountType: AccountType.DEMO },
          `corr-mock-${env}`,
        ),
      ).rejects.toMatchObject({ response: { code: ErrorCode.PROVIDER_NOT_CONFIGURED } });
      expect(await repo.listByUser(userA.userId)).toHaveLength(0);
    }

    for (const env of ['development', 'test']) {
      const { service } = setupService({ configOverrides: { nodeEnv: env } });
      const created = await service.connect(
        userA,
        { provider: MarketDataProviderType.MOCK, accountLogin: `500-${env}`, accountType: AccountType.DEMO, currency: 'USD' },
        `corr-ok-${env}`,
      );
      expect(created.isSimulated).toBe(true);
      expect(created.currency).toBe('USD');
    }

    const unknownProv = setupService();
    await expect(
      unknownProv.service.connect(
        userA,
        { provider: 'UNKNOWN_PROVIDER' as MarketDataProviderType, accountLogin: '500111222' },
        'corr-unk',
      ),
    ).rejects.toMatchObject({ response: { code: ErrorCode.PROVIDER_NOT_CONFIGURED } });

    const mismatchProv = setupService({ useMetaRpc: true });
    await expect(
      mismatchProv.service.connect(
        userA,
        { provider: MarketDataProviderType.MOCK, accountLogin: '500111222' },
        'corr-mismatch-prov',
      ),
    ).rejects.toMatchObject({ response: { code: ErrorCode.PROVIDER_NOT_CONFIGURED } });
  });

  it('11-17, 22 & 25. handles authorized MetaRPC DEMO/CENT_DEMO, server fallback, rejects wrong login/server/client secrets, strips secrets', async () => {
    // 11 & 15: Valid MetaRPC DEMO with missing/whitespace server uses metarpcServer (NOT marketBrokerServer!)
    const demoSetup = setupService({ useMetaRpc: true });
    const demo = await demoSetup.service.connect(
      userA,
      {
        provider: MarketDataProviderType.METARPC,
        brokerServerCode: '   ',
        accountLogin: '500999888',
        accountType: AccountType.DEMO,
        currency: 'USD',
      },
      'corr-mrpc-demo',
    );
    expect(demo.brokerServerCode).toBe('AUTHORIZED-METARPC-DEMO');
    expect(demo.brokerServerCode).not.toBe('MOCK-MARKET-SERVER');
    expect(demo.isSimulated).toBe(false);
    expect(demo.tradingEnabled).toBe(false);
    expect((demo as unknown as Record<string, unknown>).credentialRef).toBeUndefined();
    expect((demo as unknown as Record<string, unknown>).encryptedCredentials).toBeUndefined();
    expect(JSON.stringify(demo)).not.toContain('metarpc://');
    expect(JSON.stringify(demo)).not.toContain('enc:');
    const serverRecord = await demoSetup.repo.resolveBrokerServer({
      code: 'AUTHORIZED-METARPC-DEMO',
      provider: MarketDataProviderType.METARPC,
      environment: 'DEMO',
    });
    expect(serverRecord.provider).toBe(MarketDataProviderType.METARPC);
    expect(serverRecord.environment).toBe('DEMO');

    // 12: Valid MetaRPC CENT_DEMO with USC currency
    const centClient = makeMetaRpcClient({
      getAccountSummary: jest.fn(async () => ({
        login: 500999888,
        currency: 'USC',
        balance: 100000,
        equity: 100000,
        credit: 0,
        margin: 0,
        freeMargin: 100000,
        marginLevel: 0,
        leverage: 100,
        name: 'Cent Demo',
        server: 'Authorized-MetaRPC-Demo',
        company: 'Broker Ltd.',
        tradeMode: 'DEMO' as const,
        tradeModeCode: 0,
        serverTime: Math.floor(Date.now() / 1000),
        serverTimeUtc: Math.floor(Date.now() / 1000),
        utcServerShiftMinutes: 0,
      })),
    });
    const centSetup = setupService({ useMetaRpc: true, metaRpcClient: centClient });
    const cent = await centSetup.service.connect(
      userA,
      {
        provider: MarketDataProviderType.METARPC,
        accountLogin: '500999888',
        accountType: AccountType.CENT_DEMO,
        currency: 'USC',
      },
      'corr-mrpc-cent',
    );
    expect(cent.isCentAccount).toBe(true);
    expect(cent.currency).toBe('USC');

    // 13, 14, 16, 17: Wrong login, wrong server, client credentialSecret, client externalSecretRef rejected
    const guardSetup = setupService({ useMetaRpc: true });
    await expect(
      guardSetup.service.connect(
        userA,
        { provider: MarketDataProviderType.METARPC, accountLogin: '500000001' },
        'corr-bad-login',
      ),
    ).rejects.toMatchObject({ response: { code: ErrorCode.FORBIDDEN } });

    await expect(
      guardSetup.service.connect(
        userA,
        {
          provider: MarketDataProviderType.METARPC,
          brokerServerCode: 'WRONG-SERVER',
          accountLogin: '500999888',
        },
        'corr-bad-server',
      ),
    ).rejects.toMatchObject({ response: { code: ErrorCode.FORBIDDEN } });

    await expect(
      guardSetup.service.connect(
        userA,
        {
          provider: MarketDataProviderType.METARPC,
          accountLogin: '500999888',
          credentialSecret: 'super-secret-password',
        },
        'corr-bad-secret',
      ),
    ).rejects.toMatchObject({ response: { code: ErrorCode.VALIDATION_ERROR } });

    await expect(
      guardSetup.service.connect(
        userA,
        {
          provider: MarketDataProviderType.METARPC,
          accountLogin: '500999888',
          externalSecretRef: 'vault://evil',
        },
        'corr-bad-ref',
      ),
    ).rejects.toMatchObject({ response: { code: ErrorCode.VALIDATION_ERROR } });

    expect(JSON.stringify(guardSetup.audit.log.mock.calls)).not.toContain('super-secret-password');
    expect(JSON.stringify(guardSetup.audit.log.mock.calls)).not.toContain('vault://evil');
    expect(await guardSetup.repo.listByUser(userA.userId)).toHaveLength(0);
  });

  it('18-20 & 22b. rejects LIVE/CENT_LIVE, cross-user access, duplicates, and conflicting broker servers (Memory + Prisma)', async () => {
    const { service, repo } = setupService();
    for (const accountType of [AccountType.LIVE, AccountType.CENT_LIVE]) {
      await expect(
        service.connect(userA, { provider: MarketDataProviderType.MOCK, accountLogin: `500-${accountType}`, accountType }, 'corr-live'),
      ).rejects.toMatchObject({ response: { code: ErrorCode.LIVE_TRADING_BLOCKED } });
    }

    const linked = await service.connect(
      userA,
      { provider: MarketDataProviderType.MOCK, accountLogin: '500777888', accountType: AccountType.DEMO },
      'corr-ok',
    );
    await expect(
      service.connect(
        userA,
        { provider: MarketDataProviderType.MOCK, accountLogin: '500777888', accountType: AccountType.DEMO },
        'corr-dup',
      ),
    ).rejects.toMatchObject({ response: { code: ErrorCode.ACCOUNT_ALREADY_LINKED } });
    await expect(service.getOwned(linked.id, userB.userId)).rejects.toMatchObject({
      response: { code: ErrorCode.ACCOUNT_NOT_FOUND },
    });

    // Memory conflict check: cannot reuse MOCK server as METARPC/DEMO
    await expect(
      repo.resolveBrokerServer({
        code: 'MOCK-MARKET-SERVER',
        provider: MarketDataProviderType.METARPC,
        environment: 'DEMO',
      }),
    ).rejects.toBeInstanceOf(BrokerServerConflictError);

    // Prisma conflict check: never overwrites or reuses conflicting row
    const prismaMock = {
      brokerServer: {
        findUnique: jest.fn(async () => ({
          id: 'srv-1',
          code: 'SHARED-CODE',
          name: 'Existing Mock',
          provider: MarketDataProviderType.MOCK,
          environment: 'MOCK',
        })),
        create: jest.fn(),
      },
    } as unknown as PrismaService;
    const prismaRepo = new PrismaBrokerAccountRepository(prismaMock);
    await expect(
      prismaRepo.resolveBrokerServer({
        code: 'shared-code',
        provider: MarketDataProviderType.METARPC,
        environment: 'DEMO',
      }),
    ).rejects.toBeInstanceOf(BrokerServerConflictError);
    expect((prismaMock.brokerServer.create as jest.Mock)).not.toHaveBeenCalled();
  });

  it('23-24. wires a single EmergencyStopService instance across AccountsModule and TradingModule without circular dependencies', async () => {
    process.env.NODE_ENV = 'test';
    process.env.MARKET_STORE_DRIVER = 'memory';
    process.env.CACHE_DRIVER = 'memory';
    process.env.MARKET_DATA_PROVIDER = 'MOCK';
    process.env.MARKET_WS_PUBLIC_MOCK = 'true';
    process.env.MARKET_ACCESS_POLICY = 'PUBLIC_MOCK';
    process.env.EMAIL_PROVIDER = 'TEST';
    process.env.LOG_LEVEL = 'silent';
    process.env.JWT_ACCESS_SECRET = 'test-di-jwt-access-secret-minimum-32-chars-long';
    process.env.JWT_REFRESH_SECRET = 'test-di-jwt-refresh-secret-distinct-32-chars-long';
    process.env.TELEGRAM_WEBHOOK_SECRET = 'test-di-telegram-webhook-secret-2026';

    const { AppModule } = await import('../app.module');
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    await mod.init();
    try {
      const stopDirect = mod.get(EmergencyStopService);
      const accountsSvc = mod.get(AccountsService);
      const tradeSafety = mod.get(TradeSafetyService);
      const audit = mod.get(AuditService);

      // Single singleton instance shared across AccountsModule and TradingModule.
      expect((accountsSvc as unknown as { emergencyStop: EmergencyStopService }).emergencyStop).toBe(stopDirect);
      expect((tradeSafety as unknown as { emergencyStop: EmergencyStopService }).emergencyStop).toBe(stopDirect);
      expect(audit).toBeDefined();

      // Activating emergency stop propagates immediately to AccountsService.getProvidersStatus().
      await stopDirect.disable(
        { ...userA, roles: [RoleName.SUPER_ADMIN], permissions: ['trading:admin'] },
        'DI singleton verification',
        'corr-di',
      );
      expect(await accountsSvc.getProvidersStatus()).toMatchObject({
        emergencyStopActive: true,
        emergencyStopReason: 'DI singleton verification',
      });
    } finally {
      await mod.close();
    }
  });
});
