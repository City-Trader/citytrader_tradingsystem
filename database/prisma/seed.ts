import {
  AccountType,
  BrokerAccountStatus,
  BrokerEnvironment,
  EconomicImpact,
  EconomicEventStatus,
  EntitlementTier,
  IBVerificationMethod,
  IBVerificationStatus,
  JournalEntrySource,
  JournalEntryStatus,
  JournalTradeDirection,
  MarketDataProviderType,
  MembershipStatus,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationStatus,
  NotificationType,
  PositionSide,
  PriceBasis,
  PrismaClient,
  RoleName,
  SymbolCategory,
  TelegramSyncStatus,
  UserStatus,
} from '@prisma/client';
import { createRequire } from 'module';
import * as path from 'path';
import { validateDevSeedConfig } from './dev-seed-guard';

const prisma = new PrismaClient();

async function hashDevPasswordArgon2id(plain: string): Promise<string> {
  // Reuse the already-installed @node-rs/argon2 binary from Backend/api without adding extra deps.
  const apiRequire = createRequire(path.resolve(__dirname, '../../Backend/api/package.json'));
  const argon2 = apiRequire('@node-rs/argon2') as {
    Algorithm: { Argon2id: number };
    hash: (
      password: string,
      opts: { algorithm: number; memoryCost: number; timeCost: number; parallelism: number },
    ) => Promise<string>;
  };
  return argon2.hash(plain, {
    algorithm: argon2.Algorithm.Argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}

async function seedOptInDevAccounts(mockServerId: string, password: string): Promise<void> {
  const passwordHash = await hashDevPasswordArgon2id(password);
  const roles = await prisma.role.findMany();
  const roleIdByName = new Map(roles.map((r) => [r.name, r.id]));
  const now = new Date();
  const daysFromNow = (days: number) => new Date(now.getTime() + days * 86_400_000);

  const ensureUser = async (input: {
    email: string;
    displayName: string;
    verified: boolean;
    roleNames: RoleName[];
  }) => {
    // Never overwrite existing user credentials or status on re-run.
    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    const user =
      existing ??
      (await prisma.user.create({
        data: {
          email: input.email,
          passwordHash,
          displayName: input.displayName,
          status: UserStatus.ACTIVE,
          emailVerifiedAt: input.verified ? now : null,
          timezone: 'UTC',
          preferredLocale: 'en',
        },
      }));

    if (!existing) {
      for (const rn of input.roleNames) {
        const rid = roleIdByName.get(rn);
        if (!rid) continue;
        await prisma.userRole.upsert({
          where: { userId_roleId: { userId: user.id, roleId: rid } },
          update: {},
          create: { userId: user.id, roleId: rid },
        });
      }
    }
    return user;
  };

  // 1. Standard verified USER (intentionally keeps empty journal history for empty-state testing)
  const devUser = await ensureUser({
    email: 'dev.user@citytrader.local',
    displayName: 'Dev Verified User (MOCK)',
    verified: true,
    roleNames: [RoleName.USER],
  });

  // 2. Unverified USER
  await ensureUser({
    email: 'dev.unverified@citytrader.local',
    displayName: 'Dev Unverified User (MOCK)',
    verified: false,
    roleNames: [RoleName.USER],
  });

  // 3. Active VIP_MEMBER (independent of IB verification)
  const devVip = await ensureUser({
    email: 'dev.vip@citytrader.local',
    displayName: 'Dev Active VIP (MOCK)',
    verified: true,
    roleNames: [RoleName.USER, RoleName.VIP_MEMBER],
  });

  await prisma.membership.upsert({
    where: { userId: devVip.id },
    update: {},
    create: {
      userId: devVip.id,
      status: MembershipStatus.ACTIVE,
      source: 'ADMIN_GRANT',
      telegramSyncStatus: TelegramSyncStatus.NOT_LINKED,
      reason: 'Synthetic development fixture (active VIP).',
      startsAt: daysFromNow(-7),
      expiresAt: daysFromNow(90),
    },
  });

  // 4. Expired VIP user (standard USER role + EXPIRED membership)
  const devVipExpired = await ensureUser({
    email: 'dev.vip-expired@citytrader.local',
    displayName: 'Dev Expired VIP (MOCK)',
    verified: true,
    roleNames: [RoleName.USER],
  });

  await prisma.membership.upsert({
    where: { userId: devVipExpired.id },
    update: {},
    create: {
      userId: devVipExpired.id,
      status: MembershipStatus.EXPIRED,
      source: 'ADMIN_GRANT',
      telegramSyncStatus: TelegramSyncStatus.NOT_LINKED,
      reason: 'Synthetic development fixture (expired VIP).',
      startsAt: daysFromNow(-60),
      expiresAt: daysFromNow(-7),
    },
  });

  // 5. ADMIN (no users:manage / roles:manage privileges)
  await ensureUser({
    email: 'dev.admin@citytrader.local',
    displayName: 'Dev Ops Admin (MOCK)',
    verified: true,
    roleNames: [RoleName.USER, RoleName.ADMIN],
  });

  // 6. SUPER_ADMIN
  await ensureUser({
    email: 'dev.superadmin@citytrader.local',
    displayName: 'Dev Super Admin (MOCK)',
    verified: true,
    roleNames: [RoleName.USER, RoleName.SUPER_ADMIN],
  });

  // 7. Legacy IB_VERIFIED_MEMBER (historical IB record preserved, NOT promoted to VIP_MEMBER)
  const devLegacyIb = await ensureUser({
    email: 'dev.legacy-ib@citytrader.local',
    displayName: 'Dev Legacy IB Record (MOCK)',
    verified: true,
    roleNames: [RoleName.USER, RoleName.IB_VERIFIED_MEMBER],
  });

  const existingLegacyIb = await prisma.iBVerification.findFirst({
    where: { userId: devLegacyIb.id, mt5AccountId: 'MOCK-LEGACY-IB-01' },
  });
  if (!existingLegacyIb) {
    await prisma.iBVerification.create({
      data: {
        userId: devLegacyIb.id,
        mt5AccountId: 'MOCK-LEGACY-IB-01',
        brokerServerName: 'MOCK-DEMO-01',
        submittedEmail: devLegacyIb.email,
        status: IBVerificationStatus.VERIFIED,
        method: IBVerificationMethod.MOCK_PROVIDER,
        evidenceNotes: 'Historical synthetic legacy IB fixture (does NOT grant VIP_MEMBER).',
        verifiedAt: daysFromNow(-120),
      },
    });
  }

  // Synthetic MOCK Economic Events (clearly marked isSimulated: true)
  const mockEvents = [
    {
      externalEventId: 'dev-seed-usd-cpi-01',
      name: 'US Consumer Price Index (SIMULATED)',
      country: 'United States',
      currency: 'USD',
      category: 'INFLATION',
      impact: EconomicImpact.HIGH,
      status: EconomicEventStatus.SCHEDULED,
      scheduledAt: daysFromNow(1),
      forecast: '2.6%',
      previous: '2.5%',
      unit: '%',
    },
    {
      externalEventId: 'dev-seed-usd-nfp-01',
      name: 'US Non-Farm Payrolls (SIMULATED)',
      country: 'United States',
      currency: 'USD',
      category: 'EMPLOYMENT',
      impact: EconomicImpact.HIGH,
      status: EconomicEventStatus.SCHEDULED,
      scheduledAt: daysFromNow(3),
      forecast: '185K',
      previous: '172K',
      unit: 'K',
    },
    {
      externalEventId: 'dev-seed-eur-rate-01',
      name: 'ECB Rate Statement (SIMULATED)',
      country: 'Eurozone',
      currency: 'EUR',
      category: 'CENTRAL_BANK',
      impact: EconomicImpact.MEDIUM,
      status: EconomicEventStatus.SCHEDULED,
      scheduledAt: daysFromNow(2),
      forecast: '3.00%',
      previous: '3.00%',
      unit: '%',
    },
  ];
  for (const ev of mockEvents) {
    await prisma.economicEvent.upsert({
      where: { provider_externalEventId: { provider: 'MOCK', externalEventId: ev.externalEventId } },
      update: {},
      create: {
        provider: 'MOCK',
        ...ev,
        isSimulated: true,
        sourceTimezone: 'UTC',
      },
    });
  }

  // Synthetic MOCK Notifications
  const mockNotifications = [
    {
      userId: devUser.id,
      dedupeKey: 'dev-seed-notif-user-welcome',
      title: 'Welcome to City Trader (DEV)',
      body: 'Synthetic development fixture notification. Market data defaults to MOCK.',
    },
    {
      userId: devVip.id,
      dedupeKey: 'dev-seed-notif-vip-welcome',
      title: 'VIP Membership Fixture Active (DEV)',
      body: 'Synthetic VIP development account ready for frontend integration testing.',
    },
  ];
  for (const n of mockNotifications) {
    await prisma.notification.upsert({
      where: { dedupeKey: n.dedupeKey },
      update: {},
      create: {
        userId: n.userId,
        channel: NotificationChannel.IN_APP,
        category: NotificationCategory.SYSTEM,
        type: NotificationType.SYSTEM,
        title: n.title,
        body: n.body,
        payloadJson: { isSimulated: true, fixture: 'dev-seed' },
        dedupeKey: n.dedupeKey,
        status: NotificationStatus.SENT,
        deliveryStatus: NotificationDeliveryStatus.SENT,
        sentAt: now,
      },
    });
  }

  // Synthetic MOCK BrokerAccount + Positions + Journal (ONLY on devVip; devUser stays empty-history)
  const mockAccount = await prisma.brokerAccount.upsert({
    where: {
      userId_brokerServerId_accountLogin: {
        userId: devVip.id,
        brokerServerId: mockServerId,
        accountLogin: 'MOCK-900001',
      },
    },
    update: {},
    create: {
      userId: devVip.id,
      brokerServerId: mockServerId,
      provider: MarketDataProviderType.MOCK,
      accountLogin: 'MOCK-900001',
      accountLabel: 'Synthetic Dev Demo Account (MOCK)',
      accountType: AccountType.DEMO,
      currency: 'USD',
      isCentAccount: false,
      isSimulated: true,
      leverage: 100,
      status: BrokerAccountStatus.CONNECTED,
      tradingEnabled: false,
      demoSimulatedTrading: false,
      lastBalance: '10212.6000',
      lastEquity: '10227.6000',
      lastMargin: '363.5000',
      lastFreeMargin: '9864.1000',
      lastSyncedAt: now,
    },
  });

  const existingOpenPos = await prisma.positionSnapshot.findFirst({
    where: { brokerAccountId: mockAccount.id, positionTicket: BigInt(990101) },
  });
  if (!existingOpenPos) {
    await prisma.positionSnapshot.create({
      data: {
        userId: devVip.id,
        brokerAccountId: mockAccount.id,
        brokerServerId: mockServerId,
        positionTicket: BigInt(990101),
        symbol: 'XAUUSD',
        side: PositionSide.BUY,
        volume: '0.1000',
        openPrice: '3635.00000000',
        currentPrice: '3636.50000000',
        stopLoss: '3625.00000000',
        takeProfit: '3655.00000000',
        swap: '0.0000',
        commission: '-0.7000',
        profit: '15.0000',
        isOpen: true,
        openedAt: daysFromNow(-1),
      },
    });
  }

  // Winning trade, losing trade, commissions, swaps, and partial-close legs
  const mockTrades = [
    {
      externalTradeId: 'dev-seed-trade-win-01',
      direction: JournalTradeDirection.BUY,
      volume: '0.1000',
      entryPrice: '3620.00000000',
      exitPrice: '3635.00000000',
      openedAt: daysFromNow(-10),
      closedAt: daysFromNow(-9),
      grossProfit: '150.0000',
      commission: '-0.7000',
      swap: '-0.3000',
      netProfit: '149.0000',
      title: 'XAUUSD BUY Winner (MOCK Fixture)',
      notes: 'Synthetic winning trade including commission and swap.',
      linkedTicketsJson: { tickets: ['990001'] },
    },
    {
      externalTradeId: 'dev-seed-trade-loss-01',
      direction: JournalTradeDirection.SELL,
      volume: '0.1000',
      entryPrice: '3640.00000000',
      exitPrice: '3646.00000000',
      openedAt: daysFromNow(-8),
      closedAt: daysFromNow(-8),
      grossProfit: '-60.0000',
      commission: '-0.7000',
      swap: '0.0000',
      netProfit: '-60.7000',
      title: 'XAUUSD SELL Stop-Out (MOCK Fixture)',
      notes: 'Synthetic losing trade for drawdown and profit factor testing.',
      linkedTicketsJson: { tickets: ['990002'] },
    },
    {
      externalTradeId: 'dev-seed-trade-partial-01a',
      direction: JournalTradeDirection.BUY,
      volume: '0.0500',
      entryPrice: '3610.00000000',
      exitPrice: '3620.00000000',
      openedAt: daysFromNow(-5),
      closedAt: daysFromNow(-4),
      grossProfit: '50.0000',
      commission: '-0.3500',
      swap: '0.0000',
      netProfit: '49.6500',
      title: 'XAUUSD BUY Partial Close Leg 1 (MOCK Fixture)',
      notes: 'Synthetic partial close leg 1 of parent ticket 990003.',
      linkedTicketsJson: { parentTicket: '990003', partialLeg: 1 },
    },
    {
      externalTradeId: 'dev-seed-trade-partial-01b',
      direction: JournalTradeDirection.BUY,
      volume: '0.0500',
      entryPrice: '3610.00000000',
      exitPrice: '3625.00000000',
      openedAt: daysFromNow(-5),
      closedAt: daysFromNow(-3),
      grossProfit: '75.0000',
      commission: '-0.3500',
      swap: '-0.2000',
      netProfit: '74.4500',
      title: 'XAUUSD BUY Partial Close Leg 2 (MOCK Fixture)',
      notes: 'Synthetic partial close leg 2 of parent ticket 990003.',
      linkedTicketsJson: { parentTicket: '990003', partialLeg: 2 },
    },
  ];
  for (const t of mockTrades) {
    await prisma.journalEntry.upsert({
      where: {
        userId_provider_externalTradeId: {
          userId: devVip.id,
          provider: 'MOCK',
          externalTradeId: t.externalTradeId,
        },
      },
      update: {},
      create: {
        userId: devVip.id,
        brokerAccountId: mockAccount.id,
        source: JournalEntrySource.MOCK_ACCOUNT,
        provider: 'MOCK',
        externalTradeId: t.externalTradeId,
        symbol: 'XAUUSD',
        direction: t.direction,
        volume: t.volume,
        entryPrice: t.entryPrice,
        exitPrice: t.exitPrice,
        openedAt: t.openedAt,
        closedAt: t.closedAt,
        entryDate: t.closedAt,
        grossProfit: t.grossProfit,
        commission: t.commission,
        swap: t.swap,
        otherFees: '0.0000',
        netProfit: t.netProfit,
        accountCurrency: 'USD',
        title: t.title,
        notes: t.notes,
        status: JournalEntryStatus.CLOSED,
        isSimulated: true,
        linkedTicketsJson: t.linkedTicketsJson,
      },
    });
  }

  console.warn(
    '[seed] Opt-in development seed completed (7 synthetic accounts, MOCK events, notifications, broker account & journal fixtures; passwords never logged).',
  );
}

async function main(): Promise<void> {
  const devSeedCheck = validateDevSeedConfig(process.env);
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

  if (devSeedCheck.enabled && devSeedCheck.password) {
    await seedOptInDevAccounts(mockServer.id, devSeedCheck.password);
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
