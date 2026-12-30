import {
  AccountConnectionMethod,
  AccountHistoryItemDto,
  AccountType,
  BrokerAccountStatus,
  MarketDataProviderType,
  PositionSide,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import {
  BrokerAccount as PrismaBrokerAccount,
  BrokerEnvironment,
  BrokerServer as PrismaBrokerServer,
  PositionSnapshot as PrismaPositionSnapshot,
  Prisma,
} from '@bui-help/database';
import { PrismaService } from '../database/prisma.service';
import {
  BrokerAccountRecord,
  BrokerAccountRepository,
  BrokerServerConflictError,
  BrokerServerEnvironment,
  BrokerServerRecord,
  CreateBrokerAccountInput,
  PositionSnapshotRecord,
  PositionSnapshotWriteInput,
  ResolveBrokerServerInput,
  UpdateBrokerAccountSyncInput,
} from './broker-account-repository.interface';

type AccountWithServer = PrismaBrokerAccount & { brokerServer: PrismaBrokerServer };

@Injectable()
export class PrismaBrokerAccountRepository implements BrokerAccountRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async resolveBrokerServer(input: ResolveBrokerServerInput): Promise<BrokerServerRecord> {
    const code = input.code.trim().toUpperCase();
    const existing = await this.prisma.brokerServer.findUnique({ where: { code } });
    if (existing) {
      return this.assertMatchingServer(existing, code, input);
    }

    const isMock = input.provider === MarketDataProviderType.MOCK;
    try {
      const server = await this.prisma.brokerServer.create({
        data: {
          code,
          name: isMock
            ? code === 'MOCK-DEMO-01'
              ? 'Mock Development Feed Server (SIMULATED)'
              : `${code} (Boundary)`
            : `${code} (${input.provider} ${input.environment})`,
          brokerName: isMock ? 'MOCK' : input.provider,
          environment: input.environment as BrokerEnvironment,
          provider: input.provider,
          timezone: 'Etc/GMT-2',
          sessionConfigJson: {
            timezone: 'Etc/GMT-2',
            dailyRolloverHour: 0,
            weeklyCloseDayUtc: 5,
            weeklyCloseHourUtc: 22,
            weeklyOpenDayUtc: 0,
            weeklyOpenHourUtc: 22,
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
      return this.mapServer(server);
    } catch (err) {
      // Handle concurrent server creation race without overwriting existing rows.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const raced = await this.prisma.brokerServer.findUnique({ where: { code } });
        if (raced) {
          return this.assertMatchingServer(raced, code, input);
        }
      }
      throw err;
    }
  }

  public async findOrCreateMockServer(code: string): Promise<BrokerServerRecord> {
    return this.resolveBrokerServer({
      code,
      provider: MarketDataProviderType.MOCK,
      environment: 'MOCK',
    });
  }

  private assertMatchingServer(
    server: PrismaBrokerServer,
    code: string,
    input: ResolveBrokerServerInput,
  ): BrokerServerRecord {
    const existingProvider = server.provider as MarketDataProviderType;
    const existingEnvironment = server.environment as BrokerServerEnvironment;
    if (existingProvider !== input.provider || existingEnvironment !== input.environment) {
      throw new BrokerServerConflictError(
        code,
        existingProvider,
        existingEnvironment,
        input.provider,
        input.environment,
      );
    }
    return this.mapServer(server);
  }

  private mapServer(server: PrismaBrokerServer): BrokerServerRecord {
    return {
      id: server.id,
      code: server.code,
      name: server.name,
      provider: server.provider as MarketDataProviderType,
      environment: server.environment as BrokerServerEnvironment,
    };
  }

  public async findByIdForUser(
    accountId: string,
    userId: string,
  ): Promise<BrokerAccountRecord | null> {
    const row = await this.prisma.brokerAccount.findFirst({
      where: { id: accountId, userId, deletedAt: null },
      include: { brokerServer: true },
    });
    return row ? this.mapAccount(row) : null;
  }

  public async findByUserAndLogin(
    userId: string,
    brokerServerId: string,
    accountLogin: string,
  ): Promise<BrokerAccountRecord | null> {
    const row = await this.prisma.brokerAccount.findFirst({
      where: { userId, brokerServerId, accountLogin, deletedAt: null },
      include: { brokerServer: true },
    });
    return row ? this.mapAccount(row) : null;
  }

  public async listByUser(userId: string): Promise<BrokerAccountRecord[]> {
    const rows = await this.prisma.brokerAccount.findMany({
      where: { userId, deletedAt: null },
      include: { brokerServer: true },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.mapAccount(r));
  }

  public async create(input: CreateBrokerAccountInput): Promise<BrokerAccountRecord> {
    // Allow re-linking a previously soft-deleted account with the same (userId, brokerServerId, accountLogin).
    const existingDeleted = await this.prisma.brokerAccount.findUnique({
      where: {
        userId_brokerServerId_accountLogin: {
          userId: input.userId,
          brokerServerId: input.brokerServerId,
          accountLogin: input.accountLogin,
        },
      },
      include: { brokerServer: true },
    });

    if (existingDeleted && existingDeleted.deletedAt !== null) {
      const revived = await this.prisma.brokerAccount.update({
        where: { id: existingDeleted.id },
        data: {
          provider: input.provider,
          accountLabel: input.accountLabel,
          accountType: input.accountType,
          currency: input.currency,
          isCentAccount: input.isCentAccount,
          isSimulated: input.isSimulated,
          status: input.status,
          credentialRef: input.credentialRef,
          encryptedCredentials: input.encryptedCredentials,
          encryptionKeyVersion: input.encryptionKeyVersion,
          tradingEnabled: false,
          demoSimulatedTrading: input.demoSimulatedTrading,
          connectionMethod: input.connectionMethod ?? AccountConnectionMethod.SINGLETON_PROVIDER,
          deletedAt: null,
          lastErrorCode: null,
        },
        include: { brokerServer: true },
      });
      return this.mapAccount(revived);
    }

    const row = await this.prisma.brokerAccount.create({
      data: {
        userId: input.userId,
        brokerServerId: input.brokerServerId,
        provider: input.provider,
        accountLogin: input.accountLogin,
        accountLabel: input.accountLabel,
        accountType: input.accountType,
        currency: input.currency,
        isCentAccount: input.isCentAccount,
        isSimulated: input.isSimulated,
        status: input.status,
        credentialRef: input.credentialRef,
        encryptedCredentials: input.encryptedCredentials,
        encryptionKeyVersion: input.encryptionKeyVersion,
        tradingEnabled: false,
        demoSimulatedTrading: input.demoSimulatedTrading,
        connectionMethod: input.connectionMethod ?? AccountConnectionMethod.SINGLETON_PROVIDER,
      },
      include: { brokerServer: true },
    });
    return this.mapAccount(row);
  }

  public async updateSync(
    accountId: string,
    userId: string,
    input: UpdateBrokerAccountSyncInput,
  ): Promise<BrokerAccountRecord> {
    const row = await this.prisma.brokerAccount.update({
      where: { id: accountId, userId },
      data: {
        status: input.status,
        leverage: input.leverage,
        lastBalance: input.lastBalance ? new Prisma.Decimal(input.lastBalance) : null,
        lastEquity: input.lastEquity ? new Prisma.Decimal(input.lastEquity) : null,
        lastMargin: input.lastMargin ? new Prisma.Decimal(input.lastMargin) : null,
        lastFreeMargin: input.lastFreeMargin ? new Prisma.Decimal(input.lastFreeMargin) : null,
        ...(input.lastMarginLevel !== undefined
          ? {
              lastMarginLevel: input.lastMarginLevel
                ? new Prisma.Decimal(input.lastMarginLevel)
                : null,
            }
          : {}),
        ...(input.lastPendingOrderCount !== undefined
          ? { lastPendingOrderCount: input.lastPendingOrderCount }
          : {}),
        lastSyncedAt: input.lastSyncedAt,
        lastErrorCode: input.lastErrorCode,
        syncVersion: { increment: 1 },
      },
      include: { brokerServer: true },
    });
    return this.mapAccount(row);
  }

  public async softDelete(accountId: string, userId: string): Promise<boolean> {
    const res = await this.prisma.brokerAccount.updateMany({
      where: { id: accountId, userId, deletedAt: null },
      data: {
        deletedAt: new Date(),
        status: BrokerAccountStatus.DISCONNECTED,
        encryptedCredentials: null,
        demoSimulatedTrading: false,
        tradingEnabled: false,
      },
    });
    return res.count > 0;
  }

  public async replaceOpenPositions(
    accountId: string,
    userId: string,
    positions: PositionSnapshotWriteInput[],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.positionSnapshot.deleteMany({
        where: { brokerAccountId: accountId, userId, isOpen: true },
      });
      if (positions.length === 0) return;
      const now = new Date();
      await tx.positionSnapshot.createMany({
        data: positions.map((p) => ({
          userId: p.userId,
          brokerAccountId: p.brokerAccountId,
          brokerServerId: p.brokerServerId,
          positionTicket: BigInt(p.positionTicket),
          symbol: p.symbol,
          side: p.side,
          volume: new Prisma.Decimal(p.volume),
          openPrice: new Prisma.Decimal(p.openPrice),
          currentPrice: new Prisma.Decimal(p.currentPrice),
          stopLoss: p.stopLoss ? new Prisma.Decimal(p.stopLoss) : null,
          takeProfit: p.takeProfit ? new Prisma.Decimal(p.takeProfit) : null,
          swap: new Prisma.Decimal(p.swap),
          commission: new Prisma.Decimal(p.commission),
          profit: new Prisma.Decimal(p.profit),
          magicNumber: p.magicNumber ? BigInt(p.magicNumber) : null,
          comment: p.comment,
          isOpen: true,
          openedAt: p.openedAt,
          capturedAt: now,
        })),
      });
    });
  }

  public async getOpenPositions(
    accountId: string,
    userId: string,
  ): Promise<PositionSnapshotRecord[]> {
    const rows = await this.prisma.positionSnapshot.findMany({
      where: { brokerAccountId: accountId, userId, isOpen: true },
      orderBy: { openedAt: 'asc' },
    });
    return rows.map((r) => this.mapSnapshot(r));
  }

  public async replaceHistory(
    accountId: string,
    userId: string,
    items: AccountHistoryItemDto[],
    brokerServerId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.positionSnapshot.deleteMany({
        where: { brokerAccountId: accountId, userId, isOpen: false },
      });
      if (items.length === 0) return;
      const now = new Date();
      await tx.positionSnapshot.createMany({
        data: items.map((h) => ({
          userId,
          brokerAccountId: accountId,
          brokerServerId,
          positionTicket: BigInt(h.positionTicket),
          symbol: h.symbol,
          side: h.side,
          volume: new Prisma.Decimal(h.volume),
          openPrice: new Prisma.Decimal(h.openPrice),
          currentPrice: new Prisma.Decimal(h.closePrice),
          stopLoss: h.stopLoss ? new Prisma.Decimal(h.stopLoss) : null,
          takeProfit: h.takeProfit ? new Prisma.Decimal(h.takeProfit) : null,
          swap: new Prisma.Decimal(h.swap),
          commission: new Prisma.Decimal(h.commission),
          profit: new Prisma.Decimal(h.profit),
          isOpen: false,
          openedAt: new Date(h.openedAtUtc),
          closedAt: new Date(h.closedAtUtc),
          closePrice: new Prisma.Decimal(h.closePrice),
          exitReason: h.exitReason,
          capturedAt: now,
        })),
      });
    });
  }

  public async getHistory(
    accountId: string,
    userId: string,
    page: number,
    limit: number,
  ): Promise<{ items: PositionSnapshotRecord[]; total: number }> {
    const where = { brokerAccountId: accountId, userId, isOpen: false };
    const [rows, total] = await Promise.all([
      this.prisma.positionSnapshot.findMany({
        where,
        orderBy: [{ closedAt: 'desc' }, { capturedAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.positionSnapshot.count({ where }),
    ]);
    return { items: rows.map((r) => this.mapSnapshot(r)), total };
  }

  private mapAccount(row: AccountWithServer): BrokerAccountRecord {
    return {
      id: row.id,
      userId: row.userId,
      brokerServerId: row.brokerServerId,
      brokerServerCode: row.brokerServer.code,
      brokerServerName: row.brokerServer.name,
      provider: row.provider as MarketDataProviderType,
      accountLogin: row.accountLogin,
      accountLabel: row.accountLabel,
      accountType: row.accountType as AccountType,
      currency: row.currency,
      isCentAccount: row.isCentAccount,
      isSimulated: row.isSimulated,
      leverage: row.leverage,
      status: row.status as BrokerAccountStatus,
      credentialRef: row.credentialRef,
      encryptedCredentials: row.encryptedCredentials,
      encryptionKeyVersion: row.encryptionKeyVersion,
      tradingEnabled: row.tradingEnabled,
      demoSimulatedTrading: row.demoSimulatedTrading,
      syncVersion: row.syncVersion,
      lastBalance: row.lastBalance?.toFixed(2) ?? null,
      lastEquity: row.lastEquity?.toFixed(2) ?? null,
      lastMargin: row.lastMargin?.toFixed(2) ?? null,
      lastFreeMargin: row.lastFreeMargin?.toFixed(2) ?? null,
      lastMarginLevel: row.lastMarginLevel?.toFixed(2) ?? null,
      lastPendingOrderCount: row.lastPendingOrderCount ?? 0,
      connectionMethod: row.connectionMethod as AccountConnectionMethod,
      lastSyncedAt: row.lastSyncedAt,
      lastErrorCode: row.lastErrorCode,
      deletedAt: row.deletedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private mapSnapshot(row: PrismaPositionSnapshot): PositionSnapshotRecord {
    return {
      positionTicket: row.positionTicket.toString(),
      symbol: row.symbol,
      side: row.side as PositionSide,
      volume: row.volume.toFixed(2),
      openPrice: row.openPrice.toFixed(2),
      currentPrice: row.currentPrice.toFixed(2),
      stopLoss: row.stopLoss?.toFixed(2) ?? null,
      takeProfit: row.takeProfit?.toFixed(2) ?? null,
      swap: row.swap.toFixed(2),
      commission: row.commission.toFixed(2),
      profit: row.profit.toFixed(2),
      magicNumber: row.magicNumber?.toString() ?? null,
      comment: row.comment,
      isOpen: row.isOpen,
      openedAt: row.openedAt,
      closedAt: row.closedAt,
      closePrice: row.closePrice?.toFixed(2) ?? null,
      exitReason: row.exitReason,
      capturedAt: row.capturedAt,
    };
  }
}
