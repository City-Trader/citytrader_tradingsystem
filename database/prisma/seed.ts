import {
  BrokerEnvironment,
  EntitlementTier,
  MarketDataProviderType,
  PriceBasis,
  PrismaClient,
  RoleName,
  SymbolCategory,
} from '@prisma/client';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  // 1. Seed RBAC Roles (idempotent)
  const roles: Array<{ name: RoleName; description: string }> = [
    { name: RoleName.USER, description: 'Registered City Trader member (no IB verification required).' },
    {
      name: RoleName.VIP_MEMBER,
      description: 'Independent City Trader VIP member (premium signals & VIP Telegram; does NOT grant trading permission).',
    },
    {
      name: RoleName.IB_VERIFIED_MEMBER,
      description: 'Deprecated legacy role preserved for historical IB records only (not auto-promoted to VIP_MEMBER).',
    },
    { name: RoleName.ADMIN, description: 'Operations administrator (membership review, monitoring).' },
    {
      name: RoleName.SUPER_ADMIN,
      description: 'Platform super administrator (roles, kill-switches, settings).',
    },
  ];
  for (const role of roles) {
    await prisma.role.upsert({
      where: { name: role.name },
      update: { description: role.description },
      create: role,
    });
  }

  // 2. Seed MOCK Broker Server (explicitly labeled simulated environment)
  const mockServer = await prisma.brokerServer.upsert({
    where: { code: 'MOCK-DEMO-01' },
    update: {},
    create: {
      code: 'MOCK-DEMO-01',
      name: 'Mock Development Feed Server (SIMULATED)',
      brokerName: 'MOCK',
      environment: BrokerEnvironment.MOCK,
      provider: MarketDataProviderType.MOCK,
      timezone: 'Etc/GMT-2',
      sessionConfigJson: {
        timezone: 'Etc/GMT-2',
        dailyRolloverHour: 0,
        weeklyCloseDayUtc: 5,
        weeklyCloseHourUtc: 22,
        weeklyOpenDayUtc: 0,
        weeklyOpenHourUtc: 22,
        dailyBreakStartHourUtc: 22,
        dailyBreakEndHourUtc: 23,
        description: 'Default mock XAUUSD trading session (configurable per broker server).',
      },
      capabilitiesJson: {
        realtimeTicks: true,
        historicalCandles: true,
        symbolSpecs: true,
        tradingSessions: true,
        ibApiVerification: false,
        liveTrading: false,
      },
      isActive: true,
    },
  });

  // 3. Seed XAUUSD Mock Symbol Specification (clearly marked isMockSpec: true)
  await prisma.symbol.upsert({
    where: {
      provider_brokerServerId_canonicalSymbol: {
        provider: MarketDataProviderType.MOCK,
        brokerServerId: mockServer.id,
        canonicalSymbol: 'XAUUSD',
      },
    },
    update: {},
    create: {
      brokerServerId: mockServer.id,
      provider: MarketDataProviderType.MOCK,
      canonicalSymbol: 'XAUUSD',
      brokerSymbol: 'XAUUSD',
      description: 'Gold vs US Dollar (Simulated Mock Specification)',
      category: SymbolCategory.METALS,
      baseCurrency: 'XAU',
      quoteCurrency: 'USD',
      digits: 2,
      point: '0.01',
      tickSize: '0.01',
      tickValue: '1.00',
      contractSize: '100',
      minLot: '0.01',
      maxLot: '100',
      lotStep: '0.01',
      stopsLevelPoints: 30,
      freezeLevelPoints: 10,
      defaultSpreadPoints: '30',
      commissionPerLot: '7.00',
      priceBasis: PriceBasis.BID,
      tradingSessionsJson: mockServer.sessionConfigJson as object,
      isMockSpec: true,
      isEnabled: true,
      minEntitlementTier: EntitlementTier.PUBLIC_MOCK,
    },
  });

  // 4. Seed inactive strategy placeholder (real Buy/Sell rules require owner approval)
  await prisma.signalStrategyVersion.upsert({
    where: { code_version: { code: 'OWNER_STRATEGY_PLACEHOLDER', version: '0.1.0' } },
    update: {},
    create: {
      code: 'OWNER_STRATEGY_PLACEHOLDER',
      version: '0.1.0',
      name: 'Placeholder Strategy (Awaiting Owner Rules)',
      description:
        'Inactive placeholder. Do not activate until the project owner supplies and approves exact strategy rules.',
      configJson: { status: 'AWAITING_OWNER_STRATEGY_RULES' },
      requiresOwnerRules: true,
      isActive: false,
    },
  });

  // 5. Seed safe SystemSetting defaults (trading strictly disabled)
  const settings: Array<{ key: string; valueJson: object; description: string; isPublic: boolean }> =
    [
      {
        key: 'trading.global_enabled',
        valueJson: { enabled: false },
        description: 'Emergency global trading switch (false = all executions blocked).',
        isPublic: false,
      },
      {
        key: 'trading.live_enabled',
        valueJson: { enabled: false },
        description: 'Live real-money trading gate (strictly false until production approval).',
        isPublic: false,
      },
      {
        key: 'market.active_provider',
        valueJson: { provider: 'MOCK', isSimulated: true },
        description: 'Currently configured market data provider.',
        isPublic: true,
      },
      {
        key: 'market.retention_days',
        valueJson: { M1: 90, M5: 365, M15: 365, M30: 365, H1: 1095, H4: 1095, D1: 3650 },
        description: 'Candle persistence retention policy in days.',
        isPublic: false,
      },
    ];

  for (const setting of settings) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: setting,
    });
  }

  console.warn('[seed] Safe development seed completed (roles, MOCK-DEMO-01, XAUUSD mock spec, safe settings).');
}

main()
  .catch((err) => {
    console.error('[seed] Failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
