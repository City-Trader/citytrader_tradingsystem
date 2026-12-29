import {
  PositionSide,
  TradeActionDto,
  TradeActionItemDto,
  TradeActionItemStatus,
  TradeActionStatus,
  TradeActionType,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import {
  Prisma,
  TradeAction as PrismaTradeAction,
  TradeActionItem as PrismaTradeActionItem,
} from '@bui-help/database';
import { PrismaService } from '../database/prisma.service';
import {
  CreateTradeActionInput,
  TradeActionRepository,
  UpdateTradeActionItemInput,
} from './trade-action-repository.interface';

type ActionWithItems = PrismaTradeAction & { items: PrismaTradeActionItem[] };

@Injectable()
export class PrismaTradeActionRepository implements TradeActionRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async create(input: CreateTradeActionInput): Promise<TradeActionDto> {
    const row = await this.prisma.tradeAction.create({
      data: {
        userId: input.userId,
        brokerAccountId: input.brokerAccountId,
        previewId: input.previewId,
        idempotencyKey: input.idempotencyKey,
        actionType: input.actionType,
        status: input.status,
        isDemo: input.isDemo,
        isSimulated: input.isSimulated,
        requestPayloadJson: input.requestPayloadJson as Prisma.InputJsonValue,
        previewSnapshotJson: input.previewSnapshotJson as Prisma.InputJsonValue,
        summaryJson: input.summaryJson as unknown as Prisma.InputJsonValue,
        correlationId: input.correlationId,
        previewExpiresAt: input.previewExpiresAt,
        snapshotQuoteTimeMsc: input.snapshotQuoteTimeMsc
          ? BigInt(input.snapshotQuoteTimeMsc)
          : null,
        items: {
          create: input.items.map((item) => ({
            userId: input.userId,
            brokerAccountId: input.brokerAccountId,
            positionTicket: BigInt(item.positionTicket),
            symbol: item.symbol,
            side: item.side,
            previousStopLoss: item.previousStopLoss
              ? new Prisma.Decimal(item.previousStopLoss)
              : null,
            previousTakeProfit: item.previousTakeProfit
              ? new Prisma.Decimal(item.previousTakeProfit)
              : null,
            requestedStopLoss: item.requestedStopLoss
              ? new Prisma.Decimal(item.requestedStopLoss)
              : null,
            requestedTakeProfit: item.requestedTakeProfit
              ? new Prisma.Decimal(item.requestedTakeProfit)
              : null,
            requestedVolume: item.requestedVolume
              ? new Prisma.Decimal(item.requestedVolume)
              : null,
            status: item.status,
            errorCode: item.errorCode ?? null,
            brokerMessage: item.brokerMessage ?? item.skipReason ?? null,
          })),
        },
      },
      include: { items: true },
    });
    return this.mapAction(row);
  }

  public async findByIdForUser(
    actionId: string,
    accountId: string,
    userId: string,
  ): Promise<TradeActionDto | null> {
    const row = await this.prisma.tradeAction.findFirst({
      where: { id: actionId, brokerAccountId: accountId, userId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    return row ? this.mapAction(row) : null;
  }

  public async findByPreviewIdForUser(
    previewId: string,
    accountId: string,
    userId: string,
  ): Promise<TradeActionDto | null> {
    const row = await this.prisma.tradeAction.findFirst({
      where: { previewId, brokerAccountId: accountId, userId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    return row ? this.mapAction(row) : null;
  }

  public async findByIdempotencyKeyForUser(
    idempotencyKey: string,
    accountId: string,
    userId: string,
  ): Promise<TradeActionDto | null> {
    const row = await this.prisma.tradeAction.findFirst({
      where: { idempotencyKey, brokerAccountId: accountId, userId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    return row ? this.mapAction(row) : null;
  }

  public async listForAccount(
    accountId: string,
    userId: string,
    page: number,
    limit: number,
  ): Promise<{ items: TradeActionDto[]; total: number }> {
    const where = { brokerAccountId: accountId, userId };
    const [rows, total] = await Promise.all([
      this.prisma.tradeAction.findMany({
        where,
        include: { items: { orderBy: { createdAt: 'asc' } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.tradeAction.count({ where }),
    ]);
    return { items: rows.map((r) => this.mapAction(r)), total };
  }

  public async transitionStatusAtomic(params: {
    actionId: string;
    userId: string;
    expectedStatus: TradeActionStatus;
    expectedVersion: number;
    nextStatus: TradeActionStatus;
    confirmedAt?: Date;
    executedAt?: Date;
    completedAt?: Date;
    errorCode?: string | null;
    errorMessage?: string | null;
    summaryJson?: TradeActionDto['summary'];
  }): Promise<TradeActionDto | null> {
    const res = await this.prisma.tradeAction.updateMany({
      where: {
        id: params.actionId,
        userId: params.userId,
        status: params.expectedStatus,
        version: params.expectedVersion,
      },
      data: {
        status: params.nextStatus,
        version: { increment: 1 },
        ...(params.confirmedAt ? { confirmedAt: params.confirmedAt } : {}),
        ...(params.executedAt ? { executedAt: params.executedAt } : {}),
        ...(params.completedAt ? { completedAt: params.completedAt } : {}),
        ...(params.errorCode !== undefined ? { errorCode: params.errorCode } : {}),
        ...(params.errorMessage !== undefined ? { errorMessage: params.errorMessage } : {}),
        ...(params.summaryJson
          ? { summaryJson: params.summaryJson as unknown as Prisma.InputJsonValue }
          : {}),
      },
    });
    if (res.count === 0) return null;
    const updated = await this.prisma.tradeAction.findUnique({
      where: { id: params.actionId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    return updated ? this.mapAction(updated) : null;
  }

  public async updateItem(
    itemId: string,
    userId: string,
    update: UpdateTradeActionItemInput,
  ): Promise<TradeActionItemDto> {
    const row = await this.prisma.tradeActionItem.update({
      where: { id: itemId, userId },
      data: {
        status: update.status,
        ...(update.brokerRetcode !== undefined ? { brokerRetcode: update.brokerRetcode } : {}),
        ...(update.brokerDealTicket !== undefined
          ? {
              brokerDealTicket: update.brokerDealTicket
                ? BigInt(update.brokerDealTicket)
                : null,
            }
          : {}),
        ...(update.brokerMessage !== undefined ? { brokerMessage: update.brokerMessage } : {}),
        ...(update.errorCode !== undefined ? { errorCode: update.errorCode } : {}),
        ...(update.attemptCount !== undefined ? { attemptCount: update.attemptCount } : {}),
        ...(update.executedAt !== undefined ? { executedAt: update.executedAt } : {}),
        ...(update.reconciledAt !== undefined ? { reconciledAt: update.reconciledAt } : {}),
      },
    });
    return this.mapItem(row);
  }

  public async finalizeAction(params: {
    actionId: string;
    userId: string;
    status: TradeActionStatus;
    completedAt: Date;
    summaryJson: TradeActionDto['summary'];
    errorCode?: string | null;
    errorMessage?: string | null;
  }): Promise<TradeActionDto> {
    const row = await this.prisma.tradeAction.update({
      where: { id: params.actionId, userId: params.userId },
      data: {
        status: params.status,
        completedAt: params.completedAt,
        version: { increment: 1 },
        summaryJson: params.summaryJson as unknown as Prisma.InputJsonValue,
        ...(params.errorCode !== undefined ? { errorCode: params.errorCode } : {}),
        ...(params.errorMessage !== undefined ? { errorMessage: params.errorMessage } : {}),
      },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    return this.mapAction(row);
  }

  private mapAction(row: ActionWithItems): TradeActionDto {
    const summaryRaw = (row.summaryJson ?? {}) as Partial<TradeActionDto['summary']>;
    return {
      id: row.id,
      brokerAccountId: row.brokerAccountId,
      previewId: row.previewId,
      idempotencyKey: row.idempotencyKey,
      actionType: row.actionType as TradeActionType,
      status: row.status as TradeActionStatus,
      isDemo: row.isDemo,
      isSimulated: row.isSimulated,
      version: row.version,
      correlationId: row.correlationId,
      previewExpiresAt: row.previewExpiresAt.toISOString(),
      confirmedAt: row.confirmedAt?.toISOString() ?? null,
      executedAt: row.executedAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      errorCode: row.errorCode,
      errorMessage: row.errorMessage,
      summary: {
        totalCandidates: summaryRaw.totalCandidates ?? 0,
        eligibleCount: summaryRaw.eligibleCount ?? 0,
        skippedCount: summaryRaw.skippedCount ?? 0,
        succeededCount: summaryRaw.succeededCount ?? 0,
        failedCount: summaryRaw.failedCount ?? 0,
        unknownReconcileCount: summaryRaw.unknownReconcileCount ?? 0,
        warnings: Array.isArray(summaryRaw.warnings) ? summaryRaw.warnings : [],
      },
      items: row.items.map((i) => this.mapItem(i)),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private mapItem(row: PrismaTradeActionItem): TradeActionItemDto {
    return {
      id: row.id,
      positionTicket: row.positionTicket.toString(),
      symbol: row.symbol,
      side: row.side as PositionSide,
      previousStopLoss: row.previousStopLoss?.toFixed(2) ?? null,
      previousTakeProfit: row.previousTakeProfit?.toFixed(2) ?? null,
      requestedStopLoss: row.requestedStopLoss?.toFixed(2) ?? null,
      requestedTakeProfit: row.requestedTakeProfit?.toFixed(2) ?? null,
      requestedVolume: row.requestedVolume?.toFixed(2) ?? null,
      status: row.status as TradeActionItemStatus,
      brokerRetcode: row.brokerRetcode,
      brokerDealTicket: row.brokerDealTicket?.toString() ?? null,
      brokerMessage: row.brokerMessage,
      errorCode: row.errorCode,
      attemptCount: row.attemptCount,
      executedAt: row.executedAt?.toISOString() ?? null,
      reconciledAt: row.reconciledAt?.toISOString() ?? null,
      skipReason: row.status === 'SKIPPED' ? row.brokerMessage : null,
    };
  }
}
