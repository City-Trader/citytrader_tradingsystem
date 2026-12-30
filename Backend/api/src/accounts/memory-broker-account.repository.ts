import {
  AccountConnectionMethod,
  AccountHistoryItemDto,
  BrokerAccountStatus,
  MarketDataProviderType,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  BrokerAccountRecord,
  BrokerAccountRepository,
  BrokerServerConflictError,
  BrokerServerRecord,
  CreateBrokerAccountInput,
  PositionSnapshotRecord,
  PositionSnapshotWriteInput,
  ResolveBrokerServerInput,
  UpdateBrokerAccountSyncInput,
} from './broker-account-repository.interface';

@Injectable()
export class MemoryBrokerAccountRepository implements BrokerAccountRepository {
  private readonly servers = new Map<string, BrokerServerRecord>();
  private readonly accounts = new Map<string, BrokerAccountRecord>();
  private readonly openPositions = new Map<string, PositionSnapshotRecord[]>();
  private readonly history = new Map<string, PositionSnapshotRecord[]>();

  public async resolveBrokerServer(input: ResolveBrokerServerInput): Promise<BrokerServerRecord> {
    const code = input.code.trim().toUpperCase();
    const existing = this.servers.get(code);
    if (existing) {
      if (existing.provider !== input.provider || existing.environment !== input.environment) {
        throw new BrokerServerConflictError(
          code,
          existing.provider,
          existing.environment,
          input.provider,
          input.environment,
        );
      }
      return { ...existing };
    }
    const isMock = input.provider === MarketDataProviderType.MOCK;
    const record: BrokerServerRecord = {
      id: randomUUID(),
      code,
      name: isMock
        ? code === 'MOCK-DEMO-01'
          ? 'Mock Development Feed Server (SIMULATED)'
          : `${code} (Boundary)`
        : `${code} (${input.provider} ${input.environment})`,
      provider: input.provider,
      environment: input.environment,
    };
    this.servers.set(code, record);
    return { ...record };
  }

  public async findOrCreateMockServer(code: string): Promise<BrokerServerRecord> {
    return this.resolveBrokerServer({
      code,
      provider: MarketDataProviderType.MOCK,
      environment: 'MOCK',
    });
  }

  public async findByIdForUser(accountId: string, userId: string): Promise<BrokerAccountRecord | null> {
    const acc = this.accounts.get(accountId);
    if (!acc || acc.userId !== userId || acc.deletedAt !== null) return null;
    return { ...acc };
  }

  public async findByUserAndLogin(
    userId: string,
    brokerServerId: string,
    accountLogin: string,
  ): Promise<BrokerAccountRecord | null> {
    for (const acc of this.accounts.values()) {
      if (
        acc.userId === userId &&
        acc.brokerServerId === brokerServerId &&
        acc.accountLogin === accountLogin &&
        acc.deletedAt === null
      ) {
        return { ...acc };
      }
    }
    return null;
  }

  public async listByUser(userId: string): Promise<BrokerAccountRecord[]> {
    return Array.from(this.accounts.values())
      .filter((a) => a.userId === userId && a.deletedAt === null)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((a) => ({ ...a }));
  }

  public async create(input: CreateBrokerAccountInput): Promise<BrokerAccountRecord> {
    const server = Array.from(this.servers.values()).find((s) => s.id === input.brokerServerId);
    if (!server) {
      throw new Error(`Broker server '${input.brokerServerId}' not found.`);
    }
    const now = new Date();
    const record: BrokerAccountRecord = {
      id: randomUUID(),
      userId: input.userId,
      brokerServerId: input.brokerServerId,
      brokerServerCode: server.code,
      brokerServerName: server.name,
      provider: input.provider,
      accountLogin: input.accountLogin,
      accountLabel: input.accountLabel,
      accountType: input.accountType,
      currency: input.currency,
      isCentAccount: input.isCentAccount,
      isSimulated: input.isSimulated,
      leverage: null,
      status: input.status,
      credentialRef: input.credentialRef,
      encryptedCredentials: input.encryptedCredentials,
      encryptionKeyVersion: input.encryptionKeyVersion,
      tradingEnabled: false, // Always false for real accounts
      demoSimulatedTrading: input.demoSimulatedTrading,
      syncVersion: 1,
      lastBalance: null,
      lastEquity: null,
      lastMargin: null,
      lastFreeMargin: null,
      lastMarginLevel: null,
      lastPendingOrderCount: 0,
      connectionMethod: input.connectionMethod ?? AccountConnectionMethod.SINGLETON_PROVIDER,
      lastSyncedAt: null,
      lastErrorCode: null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.accounts.set(record.id, record);
    return { ...record };
  }

  public async updateSync(
    accountId: string,
    userId: string,
    input: UpdateBrokerAccountSyncInput,
  ): Promise<BrokerAccountRecord> {
    const acc = this.accounts.get(accountId);
    if (!acc || acc.userId !== userId || acc.deletedAt !== null) {
      throw new Error('Broker account not found.');
    }
    const updated: BrokerAccountRecord = {
      ...acc,
      ...input,
      syncVersion: acc.syncVersion + 1,
      updatedAt: new Date(),
    };
    this.accounts.set(accountId, updated);
    return { ...updated };
  }

  public async softDelete(accountId: string, userId: string): Promise<boolean> {
    const acc = this.accounts.get(accountId);
    if (!acc || acc.userId !== userId || acc.deletedAt !== null) return false;
    acc.deletedAt = new Date();
    acc.status = BrokerAccountStatus.DISCONNECTED;
    acc.encryptedCredentials = null;
    acc.demoSimulatedTrading = false;
    acc.tradingEnabled = false;
    acc.updatedAt = new Date();
    return true;
  }

  public async replaceOpenPositions(
    accountId: string,
    userId: string,
    positions: PositionSnapshotWriteInput[],
  ): Promise<void> {
    const acc = this.accounts.get(accountId);
    if (!acc || acc.userId !== userId) return;
    const now = new Date();
    this.openPositions.set(
      accountId,
      positions.map((p) => ({
        positionTicket: p.positionTicket,
        symbol: p.symbol,
        side: p.side,
        volume: p.volume,
        openPrice: p.openPrice,
        currentPrice: p.currentPrice,
        stopLoss: p.stopLoss,
        takeProfit: p.takeProfit,
        swap: p.swap,
        commission: p.commission,
        profit: p.profit,
        magicNumber: p.magicNumber,
        comment: p.comment,
        isOpen: true,
        openedAt: p.openedAt,
        closedAt: null,
        closePrice: null,
        exitReason: null,
        capturedAt: now,
      })),
    );
  }

  public async getOpenPositions(accountId: string, userId: string): Promise<PositionSnapshotRecord[]> {
    const acc = this.accounts.get(accountId);
    if (!acc || acc.userId !== userId || acc.deletedAt !== null) return [];
    return (this.openPositions.get(accountId) ?? []).map((p) => ({ ...p }));
  }

  public async replaceHistory(
    accountId: string,
    userId: string,
    items: AccountHistoryItemDto[],
  ): Promise<void> {
    const acc = this.accounts.get(accountId);
    if (!acc || acc.userId !== userId) return;
    const now = new Date();
    this.history.set(
      accountId,
      items.map((h) => ({
        positionTicket: h.positionTicket,
        symbol: h.symbol,
        side: h.side,
        volume: h.volume,
        openPrice: h.openPrice,
        currentPrice: h.closePrice,
        stopLoss: h.stopLoss,
        takeProfit: h.takeProfit,
        swap: h.swap,
        commission: h.commission,
        profit: h.profit,
        magicNumber: null,
        comment: null,
        isOpen: false,
        openedAt: new Date(h.openedAtUtc),
        closedAt: new Date(h.closedAtUtc),
        closePrice: h.closePrice,
        exitReason: h.exitReason,
        capturedAt: now,
      })),
    );
  }

  public async getHistory(
    accountId: string,
    userId: string,
    page: number,
    limit: number,
  ): Promise<{ items: PositionSnapshotRecord[]; total: number }> {
    const acc = this.accounts.get(accountId);
    if (!acc || acc.userId !== userId || acc.deletedAt !== null) {
      return { items: [], total: 0 };
    }
    const all = (this.history.get(accountId) ?? []).sort(
      (a, b) => (b.closedAt?.getTime() ?? 0) - (a.closedAt?.getTime() ?? 0),
    );
    const start = (page - 1) * limit;
    return {
      items: all.slice(start, start + limit).map((p) => ({ ...p })),
      total: all.length,
    };
  }
}
