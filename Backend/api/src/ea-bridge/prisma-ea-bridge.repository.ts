import {
  AccountConnectionDto,
  AccountConnectionMethod,
  EaCommandType,
  EaExecutionRequestDto,
  EaExecutionStatus,
  EaPendingOrderType,
  EaSymbolSpecDto,
  Mt5AccountMode,
  PendingOrderDto,
  PositionSide,
  TradingRiskLimitDto,
} from '@bui-help/shared-types';
import {
  AccountConnection as PrismaAccountConnection,
  EaConnectorToken as PrismaEaConnectorToken,
  EaEnrollmentToken as PrismaEaEnrollmentToken,
  EaExecutionEvent as PrismaEaExecutionEvent,
  EaExecutionRequest as PrismaEaExecutionRequest,
  Prisma,
} from '@bui-help/database';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../database/prisma.service';
import {
  CreateEaExecutionRequestInput,
  CreateEnrollmentInput,
  EaBridgeRepository,
  EaConnectorTokenRecord,
  EaEnrollmentRecord,
  UpdateEaExecutionRequestInput,
  UpsertConnectionInput,
} from './ea-bridge-repository.interface';

@Injectable()
export class PrismaEaBridgeRepository implements EaBridgeRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async createEnrollment(input: CreateEnrollmentInput): Promise<EaEnrollmentRecord> {
    const row = await this.prisma.eaEnrollmentToken.create({
      data: {
        id: randomUUID(),
        userId: input.userId,
        tokenHash: input.tokenHash,
        tokenPrefix: input.tokenPrefix,
        label: input.label,
        expectedLogin: input.expectedLogin,
        expectedServer: input.expectedServer,
        expectedBrokerSymbol: input.expectedBrokerSymbol,
        expiresAt: input.expiresAt,
      },
    });
    return this.mapEnrollment(row);
  }

  public async findEnrollmentByHash(tokenHash: string): Promise<EaEnrollmentRecord | null> {
    const row = await this.prisma.eaEnrollmentToken.findUnique({ where: { tokenHash } });
    return row ? this.mapEnrollment(row) : null;
  }

  public async consumeEnrollmentAtomic(
    enrollmentId: string,
    brokerAccountId: string,
  ): Promise<boolean> {
    const res = await this.prisma.eaEnrollmentToken.updateMany({
      where: {
        id: enrollmentId,
        consumedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: {
        consumedAt: new Date(),
        brokerAccountId,
      },
    });
    return res.count === 1;
  }

  public async createToken(
    input: Omit<EaConnectorTokenRecord, 'id' | 'lastUsedAt' | 'lastIp' | 'revokedAt' | 'createdAt'>,
  ): Promise<EaConnectorTokenRecord> {
    const row = await this.prisma.eaConnectorToken.create({
      data: {
        id: randomUUID(),
        brokerAccountId: input.brokerAccountId,
        userId: input.userId,
        tokenHash: input.tokenHash,
        tokenPrefix: input.tokenPrefix,
        signingSecretEncrypted: input.signingSecretEncrypted,
        encryptionKeyVersion: input.encryptionKeyVersion,
        scopes: input.scopes,
        expiresAt: input.expiresAt,
      },
    });
    return this.mapToken(row);
  }

  public async findTokenByHash(tokenHash: string): Promise<EaConnectorTokenRecord | null> {
    const row = await this.prisma.eaConnectorToken.findUnique({ where: { tokenHash } });
    return row ? this.mapToken(row) : null;
  }

  public async touchTokenUsage(tokenId: string, ip: string | null): Promise<void> {
    await this.prisma.eaConnectorToken.update({
      where: { id: tokenId },
      data: { lastUsedAt: new Date(), lastIp: ip },
    });
  }

  public async revokeTokensForAccount(accountId: string, userId: string): Promise<number> {
    const res = await this.prisma.eaConnectorToken.updateMany({
      where: { brokerAccountId: accountId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return res.count;
  }

  public async recordNonceIfFresh(tokenId: string, nonce: string, expiresAt: Date): Promise<boolean> {
    // Opportunistic expired cleanup (small bounded batch)
    await this.prisma.eaNonceReceipt
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => undefined);
    try {
      await this.prisma.eaNonceReceipt.create({
        data: { tokenId, nonce, expiresAt },
      });
      return true;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return false;
      }
      throw err;
    }
  }

  public async upsertConnection(input: UpsertConnectionInput): Promise<AccountConnectionDto> {
    const row = await this.prisma.accountConnection.upsert({
      where: { brokerAccountId: input.brokerAccountId },
      create: {
        id: randomUUID(),
        brokerAccountId: input.brokerAccountId,
        connectionMethod: input.connectionMethod,
        canonicalSymbol: 'XAUUSD',
        brokerSymbol: input.brokerSymbol ?? null,
        mt5TradeMode: input.mt5TradeMode ?? Mt5AccountMode.UNKNOWN,
        demoVerifiedAt: input.demoVerifiedAt ?? null,
        connected: input.connected ?? false,
        lastHeartbeatAt: input.lastHeartbeatAt ?? null,
        lastSyncAt: input.lastSyncAt ?? null,
        terminalCompany: input.terminalCompany ?? null,
        terminalBuild: input.terminalBuild ?? null,
        lastBid: input.lastBid ? new Prisma.Decimal(input.lastBid) : null,
        lastAsk: input.lastAsk ? new Prisma.Decimal(input.lastAsk) : null,
        lastSpreadPoints: input.lastSpreadPoints ? new Prisma.Decimal(input.lastSpreadPoints) : null,
        marketOpen: input.marketOpen ?? null,
        symbolSpecJson: input.symbolSpecJson ? (input.symbolSpecJson as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        demoExecutionAuthorized: input.demoExecutionAuthorized ?? false,
        lastError: input.lastError ?? null,
      },
      update: {
        ...(input.connectionMethod !== undefined ? { connectionMethod: input.connectionMethod } : {}),
        ...(input.brokerSymbol !== undefined ? { brokerSymbol: input.brokerSymbol } : {}),
        ...(input.mt5TradeMode !== undefined ? { mt5TradeMode: input.mt5TradeMode } : {}),
        ...(input.demoVerifiedAt !== undefined ? { demoVerifiedAt: input.demoVerifiedAt } : {}),
        ...(input.connected !== undefined ? { connected: input.connected } : {}),
        ...(input.lastHeartbeatAt !== undefined ? { lastHeartbeatAt: input.lastHeartbeatAt } : {}),
        ...(input.lastSyncAt !== undefined ? { lastSyncAt: input.lastSyncAt } : {}),
        ...(input.terminalCompany !== undefined ? { terminalCompany: input.terminalCompany } : {}),
        ...(input.terminalBuild !== undefined ? { terminalBuild: input.terminalBuild } : {}),
        ...(input.lastBid !== undefined
          ? { lastBid: input.lastBid ? new Prisma.Decimal(input.lastBid) : null }
          : {}),
        ...(input.lastAsk !== undefined
          ? { lastAsk: input.lastAsk ? new Prisma.Decimal(input.lastAsk) : null }
          : {}),
        ...(input.lastSpreadPoints !== undefined
          ? {
              lastSpreadPoints: input.lastSpreadPoints
                ? new Prisma.Decimal(input.lastSpreadPoints)
                : null,
            }
          : {}),
        ...(input.marketOpen !== undefined ? { marketOpen: input.marketOpen } : {}),
        ...(input.symbolSpecJson !== undefined
          ? {
              symbolSpecJson: input.symbolSpecJson
                ? (input.symbolSpecJson as unknown as Prisma.InputJsonValue)
                : Prisma.JsonNull,
            }
          : {}),
        ...(input.demoExecutionAuthorized !== undefined
          ? { demoExecutionAuthorized: input.demoExecutionAuthorized }
          : {}),
        ...(input.lastError !== undefined ? { lastError: input.lastError } : {}),
      },
    });
    return this.mapConnection(row);
  }

  public async getConnection(accountId: string): Promise<AccountConnectionDto | null> {
    const row = await this.prisma.accountConnection.findUnique({
      where: { brokerAccountId: accountId },
    });
    return row ? this.mapConnection(row) : null;
  }

  public async getRiskLimit(accountId: string): Promise<TradingRiskLimitDto | null> {
    const row = await this.prisma.tradingRiskLimit.findUnique({
      where: { brokerAccountId: accountId },
    });
    if (!row) return null;
    return {
      brokerAccountId: row.brokerAccountId,
      defaultVolume: row.defaultVolume.toFixed(2),
      maxVolume: row.maxVolume.toFixed(2),
      maxOpenPositions: row.maxOpenPositions,
      maxPendingOrders: row.maxPendingOrders,
      requireStopLoss: row.requireStopLoss,
      requireTakeProfit: row.requireTakeProfit,
      maxDeviationPoints: row.maxDeviationPoints,
      perAccountEmergencyStop: row.perAccountEmergencyStop,
      perAccountStopReason: row.perAccountStopReason,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  public async upsertRiskLimit(
    accountId: string,
    patch: Partial<Omit<TradingRiskLimitDto, 'brokerAccountId' | 'updatedAt'>> & { updatedById?: string | null },
  ): Promise<TradingRiskLimitDto> {
    const row = await this.prisma.tradingRiskLimit.upsert({
      where: { brokerAccountId: accountId },
      create: {
        id: randomUUID(),
        brokerAccountId: accountId,
        defaultVolume: new Prisma.Decimal(patch.defaultVolume ?? '0.01'),
        maxVolume: new Prisma.Decimal(patch.maxVolume ?? '0.10'),
        maxOpenPositions: patch.maxOpenPositions ?? 3,
        maxPendingOrders: patch.maxPendingOrders ?? 3,
        requireStopLoss: patch.requireStopLoss ?? true,
        requireTakeProfit: patch.requireTakeProfit ?? false,
        maxDeviationPoints: patch.maxDeviationPoints ?? 30,
        perAccountEmergencyStop: patch.perAccountEmergencyStop ?? false,
        perAccountStopReason: patch.perAccountStopReason ?? null,
        updatedById: patch.updatedById ?? null,
      },
      update: {
        ...(patch.defaultVolume !== undefined ? { defaultVolume: new Prisma.Decimal(patch.defaultVolume) } : {}),
        ...(patch.maxVolume !== undefined ? { maxVolume: new Prisma.Decimal(patch.maxVolume) } : {}),
        ...(patch.maxOpenPositions !== undefined ? { maxOpenPositions: patch.maxOpenPositions } : {}),
        ...(patch.maxPendingOrders !== undefined ? { maxPendingOrders: patch.maxPendingOrders } : {}),
        ...(patch.requireStopLoss !== undefined ? { requireStopLoss: patch.requireStopLoss } : {}),
        ...(patch.requireTakeProfit !== undefined ? { requireTakeProfit: patch.requireTakeProfit } : {}),
        ...(patch.maxDeviationPoints !== undefined ? { maxDeviationPoints: patch.maxDeviationPoints } : {}),
        ...(patch.perAccountEmergencyStop !== undefined
          ? { perAccountEmergencyStop: patch.perAccountEmergencyStop }
          : {}),
        ...(patch.perAccountStopReason !== undefined
          ? { perAccountStopReason: patch.perAccountStopReason }
          : {}),
        ...(patch.updatedById !== undefined ? { updatedById: patch.updatedById } : {}),
      },
    });
    return {
      brokerAccountId: row.brokerAccountId,
      defaultVolume: row.defaultVolume.toFixed(2),
      maxVolume: row.maxVolume.toFixed(2),
      maxOpenPositions: row.maxOpenPositions,
      maxPendingOrders: row.maxPendingOrders,
      requireStopLoss: row.requireStopLoss,
      requireTakeProfit: row.requireTakeProfit,
      maxDeviationPoints: row.maxDeviationPoints,
      perAccountEmergencyStop: row.perAccountEmergencyStop,
      perAccountStopReason: row.perAccountStopReason,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  public async acquireExecutionLock(
    accountId: string,
    ownerToken: string,
    commandId: string | null,
    ttlSec: number,
  ): Promise<boolean> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlSec * 1000);
    // Clean expired lock atomically first, then insert if free.
    return this.prisma.$transaction(async (tx) => {
      await tx.accountExecutionLock.deleteMany({
        where: { brokerAccountId: accountId, expiresAt: { lte: now } },
      });
      const existing = await tx.accountExecutionLock.findUnique({
        where: { brokerAccountId: accountId },
      });
      if (existing) {
        return existing.ownerToken === ownerToken;
      }
      await tx.accountExecutionLock.create({
        data: {
          id: randomUUID(),
          brokerAccountId: accountId,
          ownerToken,
          commandId,
          acquiredAt: now,
          expiresAt,
        },
      });
      return true;
    }).catch((err) => {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return false;
      }
      throw err;
    });
  }

  public async releaseExecutionLock(accountId: string, ownerToken: string): Promise<void> {
    await this.prisma.accountExecutionLock.deleteMany({
      where: { brokerAccountId: accountId, ownerToken },
    });
  }

  public async createExecutionRequest(
    input: CreateEaExecutionRequestInput,
  ): Promise<EaExecutionRequestDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.eaExecutionRequest.create({
        data: {
          id: randomUUID(),
          eaCommandId: input.eaCommandId,
          userId: input.userId,
          brokerAccountId: input.brokerAccountId,
          idempotencyKey: input.idempotencyKey,
          commandType: input.commandType,
          canonicalSymbol: 'XAUUSD',
          brokerSymbol: input.brokerSymbol,
          side: input.side,
          orderType: input.orderType,
          volume: input.volume ? new Prisma.Decimal(input.volume) : null,
          remainingVolume: input.remainingVolume ? new Prisma.Decimal(input.remainingVolume) : null,
          requestedPrice: input.requestedPrice ? new Prisma.Decimal(input.requestedPrice) : null,
          stopLoss: input.stopLoss ? new Prisma.Decimal(input.stopLoss) : null,
          takeProfit: input.takeProfit ? new Prisma.Decimal(input.takeProfit) : null,
          deviationPoints: input.deviationPoints,
          positionTicket: input.positionTicket ? BigInt(input.positionTicket) : null,
          orderTicket: input.orderTicket ? BigInt(input.orderTicket) : null,
          status: input.status,
          isDemo: input.isDemo,
          verifiedDemoAt: input.verifiedDemoAt,
          expiresAt: input.expiresAt,
          correlationId: input.correlationId,
        },
        include: { events: { orderBy: { createdAt: 'asc' } } },
      });
      await tx.eaExecutionEvent.create({
        data: {
          id: randomUUID(),
          executionRequestId: created.id,
          fromStatus: null,
          toStatus: input.status,
          source: 'API',
          message: 'Execution request created.',
        },
      });
      return tx.eaExecutionRequest.findUniqueOrThrow({
        where: { id: created.id },
        include: { events: { orderBy: { createdAt: 'asc' } } },
      });
    });
    return this.mapRequest(row);
  }

  public async findExecutionByIdempotency(
    userId: string,
    accountId: string,
    idempotencyKey: string,
  ): Promise<EaExecutionRequestDto | null> {
    const row = await this.prisma.eaExecutionRequest.findUnique({
      where: {
        userId_brokerAccountId_idempotencyKey: {
          userId,
          brokerAccountId: accountId,
          idempotencyKey,
        },
      },
      include: { events: { orderBy: { createdAt: 'asc' } } },
    });
    return row ? this.mapRequest(row) : null;
  }

  public async findExecutionByIdForUser(
    requestId: string,
    accountId: string,
    userId: string,
  ): Promise<EaExecutionRequestDto | null> {
    const row = await this.prisma.eaExecutionRequest.findFirst({
      where: { id: requestId, brokerAccountId: accountId, userId },
      include: { events: { orderBy: { createdAt: 'asc' } } },
    });
    return row ? this.mapRequest(row) : null;
  }

  public async findExecutionByCommandId(
    commandId: string,
    accountId: string,
  ): Promise<EaExecutionRequestDto | null> {
    const row = await this.prisma.eaExecutionRequest.findFirst({
      where: { eaCommandId: commandId, brokerAccountId: accountId },
      include: { events: { orderBy: { createdAt: 'asc' } } },
    });
    return row ? this.mapRequest(row) : null;
  }

  public async listExecutionsForAccount(
    accountId: string,
    userId: string,
    limit: number,
  ): Promise<EaExecutionRequestDto[]> {
    const rows = await this.prisma.eaExecutionRequest.findMany({
      where: { brokerAccountId: accountId, userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { events: { orderBy: { createdAt: 'asc' } } },
    });
    return rows.map((r) => this.mapRequest(r));
  }

  public async listQueuedCommandsForAccount(
    accountId: string,
    limit: number,
  ): Promise<EaExecutionRequestDto[]> {
    const rows = await this.prisma.eaExecutionRequest.findMany({
      where: {
        brokerAccountId: accountId,
        status: EaExecutionStatus.QUEUED,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
      include: { events: { orderBy: { createdAt: 'asc' } } },
    });
    return rows.map((r) => this.mapRequest(r));
  }

  public async claimQueuedCommand(requestId: string, now: Date): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.eaExecutionRequest.updateMany({
        where: {
          id: requestId,
          status: EaExecutionStatus.QUEUED,
          expiresAt: { gt: now },
        },
        data: {
          status: EaExecutionStatus.SENT,
          sentAt: now,
        },
      });
      if (res.count !== 1) {
        return false;
      }
      await tx.eaExecutionEvent.create({
        data: {
          id: randomUUID(),
          executionRequestId: requestId,
          fromStatus: EaExecutionStatus.QUEUED,
          toStatus: EaExecutionStatus.SENT,
          source: 'EA_POLL',
          message: 'Command claimed atomically by authenticated MT5 EA.',
          payloadJson: Prisma.JsonNull,
        },
      });
      return true;
    });
  }

  public async updateExecutionStatus(
    requestId: string,
    fromStatus: EaExecutionStatus | null,
    update: UpdateEaExecutionRequestInput,
  ): Promise<EaExecutionRequestDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await tx.eaExecutionRequest.findUniqueOrThrow({
        where: { id: requestId },
      });
      if (fromStatus && current.status !== fromStatus) {
        return tx.eaExecutionRequest.findUniqueOrThrow({
          where: { id: requestId },
          include: { events: { orderBy: { createdAt: 'asc' } } },
        });
      }
      await tx.eaExecutionRequest.update({
        where: { id: requestId },
        data: {
          status: update.status,
          ...(update.orderTicket !== undefined
            ? { orderTicket: update.orderTicket ? BigInt(update.orderTicket) : null }
            : {}),
          ...(update.dealTicket !== undefined
            ? { dealTicket: update.dealTicket ? BigInt(update.dealTicket) : null }
            : {}),
          ...(update.positionTicket !== undefined
            ? { positionTicket: update.positionTicket ? BigInt(update.positionTicket) : null }
            : {}),
          ...(update.remainingVolume !== undefined
            ? { remainingVolume: update.remainingVolume ? new Prisma.Decimal(update.remainingVolume) : null }
            : {}),
          ...(update.executionPrice !== undefined
            ? { executionPrice: update.executionPrice ? new Prisma.Decimal(update.executionPrice) : null }
            : {}),
          ...(update.brokerRetcode !== undefined ? { brokerRetcode: update.brokerRetcode } : {}),
          ...(update.brokerMessage !== undefined ? { brokerMessage: update.brokerMessage } : {}),
          ...(update.sentAt ? { sentAt: update.sentAt } : {}),
          ...(update.acknowledgedAt ? { acknowledgedAt: update.acknowledgedAt } : {}),
          ...(update.executedAt ? { executedAt: update.executedAt } : {}),
          ...(update.reconciledAt ? { reconciledAt: update.reconciledAt } : {}),
        },
      });
      await tx.eaExecutionEvent.create({
        data: {
          id: randomUUID(),
          executionRequestId: requestId,
          fromStatus: current.status,
          toStatus: update.status,
          source: update.source,
          message: update.message ?? null,
          payloadJson: update.payloadJson
            ? (update.payloadJson as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        },
      });
      return tx.eaExecutionRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: { events: { orderBy: { createdAt: 'asc' } } },
      });
    });
    return this.mapRequest(row);
  }

  public async replacePendingOrders(
    accountId: string,
    userId: string,
    orders: PendingOrderDto[],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.accountPendingOrderSnapshot.deleteMany({
        where: { brokerAccountId: accountId, userId },
      });
      if (orders.length > 0) {
        await tx.accountPendingOrderSnapshot.createMany({
          data: orders.map((o) => ({
            userId,
            brokerAccountId: accountId,
            orderTicket: BigInt(o.orderTicket),
            symbol: o.symbol,
            orderType: o.orderType,
            volume: new Prisma.Decimal(o.volume),
            price: new Prisma.Decimal(o.price),
            stopLoss: o.stopLoss ? new Prisma.Decimal(o.stopLoss) : null,
            takeProfit: o.takeProfit ? new Prisma.Decimal(o.takeProfit) : null,
            comment: o.comment,
            placedAt: new Date(o.placedAtUtc),
            expiresAt: o.expiresAtUtc ? new Date(o.expiresAtUtc) : null,
          })),
        });
      }
    });
  }

  public async getPendingOrders(accountId: string, userId: string): Promise<PendingOrderDto[]> {
    const rows = await this.prisma.accountPendingOrderSnapshot.findMany({
      where: { brokerAccountId: accountId, userId },
      orderBy: { placedAt: 'desc' },
    });
    return rows.map((r) => ({
      orderTicket: r.orderTicket.toString(),
      symbol: r.symbol,
      orderType: r.orderType as EaPendingOrderType,
      volume: r.volume.toFixed(2),
      price: r.price.toFixed(2),
      stopLoss: r.stopLoss?.toFixed(2) ?? null,
      takeProfit: r.takeProfit?.toFixed(2) ?? null,
      comment: r.comment,
      placedAtUtc: r.placedAt.toISOString(),
      expiresAtUtc: r.expiresAt?.toISOString() ?? null,
      isSimulated: false,
    }));
  }

  public async upsertSyncCursor(
    accountId: string,
    streamName: string,
    cursorValue: string,
  ): Promise<void> {
    await this.prisma.accountSyncCursor.upsert({
      where: { brokerAccountId_streamName: { brokerAccountId: accountId, streamName } },
      create: { id: randomUUID(), brokerAccountId: accountId, streamName, cursorValue },
      update: { cursorValue },
    });
  }

  public async getSyncCursor(accountId: string, streamName: string): Promise<string | null> {
    const row = await this.prisma.accountSyncCursor.findUnique({
      where: { brokerAccountId_streamName: { brokerAccountId: accountId, streamName } },
    });
    return row?.cursorValue ?? null;
  }

  private mapEnrollment(row: PrismaEaEnrollmentToken): EaEnrollmentRecord {
    return {
      id: row.id,
      userId: row.userId,
      brokerAccountId: row.brokerAccountId,
      tokenHash: row.tokenHash,
      tokenPrefix: row.tokenPrefix,
      label: row.label,
      expectedLogin: row.expectedLogin,
      expectedServer: row.expectedServer,
      expectedBrokerSymbol: row.expectedBrokerSymbol,
      expiresAt: row.expiresAt,
      consumedAt: row.consumedAt,
      revokedAt: row.revokedAt,
      createdAt: row.createdAt,
    };
  }

  private mapToken(row: PrismaEaConnectorToken): EaConnectorTokenRecord {
    return {
      id: row.id,
      brokerAccountId: row.brokerAccountId,
      userId: row.userId,
      tokenHash: row.tokenHash,
      tokenPrefix: row.tokenPrefix,
      signingSecretEncrypted: row.signingSecretEncrypted,
      encryptionKeyVersion: row.encryptionKeyVersion,
      scopes: row.scopes,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
      lastUsedAt: row.lastUsedAt,
      lastIp: row.lastIp,
      createdAt: row.createdAt,
    };
  }

  private mapConnection(row: PrismaAccountConnection): AccountConnectionDto {
    return {
      id: row.id,
      brokerAccountId: row.brokerAccountId,
      connectionMethod: row.connectionMethod as AccountConnectionMethod,
      canonicalSymbol: 'XAUUSD',
      brokerSymbol: row.brokerSymbol,
      mt5TradeMode: row.mt5TradeMode as Mt5AccountMode,
      demoVerifiedAt: row.demoVerifiedAt?.toISOString() ?? null,
      connected: row.connected,
      lastHeartbeatAt: row.lastHeartbeatAt?.toISOString() ?? null,
      lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
      terminalCompany: row.terminalCompany,
      terminalBuild: row.terminalBuild,
      lastBid: row.lastBid?.toFixed(2) ?? null,
      lastAsk: row.lastAsk?.toFixed(2) ?? null,
      lastSpreadPoints: row.lastSpreadPoints?.toFixed(1) ?? null,
      marketOpen: row.marketOpen,
      symbolSpec: (row.symbolSpecJson as unknown as EaSymbolSpecDto) ?? null,
      demoExecutionAuthorized: row.demoExecutionAuthorized,
      lastError: row.lastError,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private mapRequest(
    row: PrismaEaExecutionRequest & { events: PrismaEaExecutionEvent[] },
  ): EaExecutionRequestDto {
    return {
      id: row.id,
      eaCommandId: row.eaCommandId,
      brokerAccountId: row.brokerAccountId,
      idempotencyKey: row.idempotencyKey,
      commandType: row.commandType as EaCommandType,
      canonicalSymbol: 'XAUUSD',
      brokerSymbol: row.brokerSymbol,
      side: (row.side as PositionSide | null) ?? null,
      orderType: (row.orderType as EaPendingOrderType | null) ?? null,
      volume: row.volume?.toFixed(2) ?? null,
      remainingVolume: row.remainingVolume?.toFixed(2) ?? null,
      requestedPrice: row.requestedPrice?.toFixed(2) ?? null,
      stopLoss: row.stopLoss?.toFixed(2) ?? null,
      takeProfit: row.takeProfit?.toFixed(2) ?? null,
      deviationPoints: row.deviationPoints,
      positionTicket: row.positionTicket?.toString() ?? null,
      orderTicket: row.orderTicket?.toString() ?? null,
      dealTicket: row.dealTicket?.toString() ?? null,
      executionPrice: row.executionPrice?.toFixed(2) ?? null,
      brokerRetcode: row.brokerRetcode,
      brokerMessage: row.brokerMessage,
      status: row.status as EaExecutionStatus,
      isDemo: row.isDemo,
      verifiedDemoAt: row.verifiedDemoAt?.toISOString() ?? null,
      sentAt: row.sentAt?.toISOString() ?? null,
      acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
      executedAt: row.executedAt?.toISOString() ?? null,
      reconciledAt: row.reconciledAt?.toISOString() ?? null,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      events: row.events.map((e) => ({
        id: e.id,
        fromStatus: (e.fromStatus as EaExecutionStatus | null) ?? null,
        toStatus: e.toStatus as EaExecutionStatus,
        source: e.source,
        message: e.message,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }
}
