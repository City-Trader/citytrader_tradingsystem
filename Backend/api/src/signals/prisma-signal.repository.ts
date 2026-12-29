import {
  MarketDataProviderType as PrismaProvider,
  PriceBasis as PrismaPriceBasis,
  Prisma,
  SignalDirection as PrismaDirection,
  SignalSource as PrismaSource,
  SignalStatus as PrismaSignalStatus,
  Timeframe as PrismaTimeframe,
} from '@bui-help/database';
import {
  DataQualityStatus,
  ErrorCode,
  MarketDataProviderType,
  PriceBasis,
  SignalDirection,
  SignalDto,
  SignalLifecycleEventDto,
  SignalSource,
  SignalStatus,
  StrategyExecutionMode,
  Timeframe,
} from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';
import { PrismaService } from '../database/prisma.service';
import {
  CreateSignalInput,
  OUTBOX_MAX_PUBLISH_ATTEMPTS,
  SignalOutboxRecord,
  SignalQueryParams,
  SignalRepository,
  TransitionSignalInput,
} from './signal-repository.interface';

function toSafeNumber(seq: bigint): number {
  if (seq > BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number.MAX_SAFE_INTEGER;
  }
  return Number(seq);
}

function eventTypeForStatus(status: SignalStatus): SignalOutboxRecord['eventType'] {
  if (status === SignalStatus.CANCELLED) return 'signals:cancelled';
  if (status === SignalStatus.EXPIRED) return 'signals:expired';
  return 'signals:updated';
}

@Injectable()
export class PrismaSignalRepository implements SignalRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async createWithOutbox(input: CreateSignalInput) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const server = await tx.brokerServer.findUnique({ where: { code: input.brokerServer } });
        if (!server) {
          throw new AppException(
            ErrorCode.BROKER_UNAVAILABLE,
            `Broker server '${input.brokerServer}' is not registered in database.`,
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }

        const initialHistory = [
          {
            fromStatus: null,
            toStatus: SignalStatus.PENDING,
            sourceEventId: input.sourceEventId,
            at: (input.sourceCandleTime ?? input.sessionDate).toISOString(),
          },
        ];

        const created = await tx.signal.create({
          data: {
            strategyVersionId: input.strategyVersionId,
            brokerServerId: server.id,
            provider: input.provider as unknown as PrismaProvider,
            symbol: input.symbol,
            brokerSymbol: input.brokerSymbol,
            timeframe: input.timeframe as unknown as PrismaTimeframe,
            priceBasis: input.priceBasis as unknown as PrismaPriceBasis,
            entryMode: input.entryMode,
            direction: input.direction as unknown as PrismaDirection,
            status: PrismaSignalStatus.PENDING,
            source: input.source as unknown as PrismaSource,
            pdh: input.pdh ?? null,
            pdl: input.pdl ?? null,
            mlp: input.mlp ?? null,
            entryPrice: input.entryPrice ?? null,
            entryLow: input.entryLow ?? null,
            entryHigh: input.entryHigh ?? null,
            stopLoss: input.stopLoss,
            tp1: input.tp1,
            tp2: input.tp2 ?? null,
            averageEntryRef: input.averageEntryRef ?? null,
            sessionDate: input.sessionDate,
            sourceCandleTime: input.sourceCandleTime ?? null,
            sourceEventId: input.sourceEventId,
            expiresAt: input.expiresAt ?? null,
            isSimulated: input.isSimulated,
            dataQualityStatus: input.dataQualityStatus,
            dedupeKey: input.dedupeKey,
            version: 1,
            statusHistoryJson: initialHistory as Prisma.InputJsonValue,
            metadataJson: (input.metadata ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          },
          include: {
            strategyVersion: { select: { code: true, version: true } },
            brokerServer: { select: { code: true } },
          },
        });

        const dto = this.mapSignal(created);
        const lc = await tx.signalLifecycleEvent.create({
          data: {
            signalId: created.id,
            fromStatus: null,
            toStatus: PrismaSignalStatus.PENDING,
            triggerPrice: input.entryPrice ?? null,
            sourceTimestamp: input.sourceCandleTime ?? input.sessionDate,
            sourceEventId: input.sourceEventId,
            reason: 'SIGNAL_CREATED',
            isSimulated: input.isSimulated,
            metadataJson: (input.metadata ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          },
        });

        const obRow = await tx.signalOutboxEvent.create({
          data: {
            signalId: created.id,
            eventType: 'signals:created',
            symbol: dto.symbol,
            timeframe: dto.timeframe as unknown as PrismaTimeframe,
            strategyCode: dto.strategyCode,
            payloadJson: {
              type: 'signals:created',
              eventId: lc.id,
              source: dto.provider,
              isSimulated: dto.isSimulated,
              fromStatus: null,
              toStatus: SignalStatus.PENDING,
              reason: 'SIGNAL_CREATED',
              signal: dto,
              emittedAt: new Date().toISOString(),
            } as unknown as Prisma.InputJsonValue,
          },
        });

        return {
          created: true,
          duplicate: false,
          signal: dto,
          outbox: this.mapOutbox(obRow),
        };
      });
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002') {
        const existing = await this.prisma.signal.findUnique({
          where: { dedupeKey: input.dedupeKey },
          include: {
            strategyVersion: { select: { code: true, version: true } },
            brokerServer: { select: { code: true } },
          },
        });
        return {
          created: false,
          duplicate: true,
          signal: existing ? this.mapSignal(existing) : null,
          outbox: null,
        };
      }
      throw error;
    }
  }

  public async transitionWithOutbox(input: TransitionSignalInput) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await tx.signal.findUnique({
          where: { id: input.signalId },
          include: {
            strategyVersion: { select: { code: true, version: true } },
            brokerServer: { select: { code: true } },
          },
        });
        if (!current) {
          return { transitioned: false, duplicate: false, conflict: true, signal: null, event: null, outbox: null };
        }

        const existingHistory = Array.isArray(current.statusHistoryJson)
          ? (current.statusHistoryJson as Array<Record<string, unknown>>)
          : [];
        const updatedHistory = [
          ...existingHistory,
          {
            fromStatus: input.fromStatus,
            toStatus: input.toStatus,
            triggerPrice: input.triggerPrice ?? null,
            sourceEventId: input.sourceEventId,
            reason: input.reason,
            at: input.sourceTimestamp.toISOString(),
          },
        ];

        const isTerminal =
          input.toStatus === SignalStatus.TP2_HIT ||
          input.toStatus === SignalStatus.SL_HIT ||
          input.toStatus === SignalStatus.EXPIRED ||
          input.toStatus === SignalStatus.CANCELLED;

        const updateRes = await tx.signal.updateMany({
          where: {
            id: input.signalId,
            version: input.expectedVersion,
            status: input.fromStatus as unknown as PrismaSignalStatus,
          },
          data: {
            status: input.toStatus as unknown as PrismaSignalStatus,
            version: { increment: 1 },
            ...(input.toStatus === SignalStatus.ACTIVE && !current.activatedAt
              ? { activatedAt: input.sourceTimestamp }
              : {}),
            ...(isTerminal ? { closedAt: input.sourceTimestamp } : {}),
            statusHistoryJson: updatedHistory as Prisma.InputJsonValue,
          },
        });

        if (updateRes.count === 0) {
          return {
            transitioned: false,
            duplicate: false,
            conflict: true,
            signal: this.mapSignal(current),
            event: null,
            outbox: null,
          };
        }

        const lc = await tx.signalLifecycleEvent.create({
          data: {
            signalId: input.signalId,
            fromStatus: input.fromStatus as unknown as PrismaSignalStatus,
            toStatus: input.toStatus as unknown as PrismaSignalStatus,
            triggerPrice: input.triggerPrice ?? null,
            sourceTimestamp: input.sourceTimestamp,
            sourceEventId: input.sourceEventId,
            reason: input.reason,
            isSimulated: input.isSimulated,
            metadataJson: (input.metadata ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          },
        });

        const updatedRow = await tx.signal.findUniqueOrThrow({
          where: { id: input.signalId },
          include: {
            strategyVersion: { select: { code: true, version: true } },
            brokerServer: { select: { code: true } },
          },
        });
        const dto = this.mapSignal(updatedRow);
        const eventType = eventTypeForStatus(input.toStatus);

        const obRow = await tx.signalOutboxEvent.create({
          data: {
            signalId: dto.id,
            eventType,
            symbol: dto.symbol,
            timeframe: dto.timeframe as unknown as PrismaTimeframe,
            strategyCode: dto.strategyCode,
            payloadJson: {
              type: eventType,
              eventId: lc.id,
              source: dto.provider,
              isSimulated: dto.isSimulated,
              fromStatus: input.fromStatus,
              toStatus: input.toStatus,
              reason: input.reason,
              signal: dto,
              emittedAt: new Date().toISOString(),
            } as unknown as Prisma.InputJsonValue,
          },
        });

        return {
          transitioned: true,
          duplicate: false,
          conflict: false,
          signal: dto,
          event: this.mapLifecycleEvent(lc),
          outbox: this.mapOutbox(obRow),
        };
      });
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002') {
        const current = await this.findById(input.signalId);
        return { transitioned: false, duplicate: true, conflict: false, signal: current, event: null, outbox: null };
      }
      throw error;
    }
  }

  public async findById(id: string): Promise<SignalDto | null> {
    const row = await this.prisma.signal.findUnique({
      where: { id },
      include: {
        strategyVersion: { select: { code: true, version: true } },
        brokerServer: { select: { code: true } },
      },
    });
    return row ? this.mapSignal(row) : null;
  }

  public async findMany(params: SignalQueryParams): Promise<{ items: SignalDto[]; total: number }> {
    const where: Prisma.SignalWhereInput = {
      ...(params.symbol ? { symbol: params.symbol.toUpperCase() } : {}),
      ...(params.timeframe ? { timeframe: params.timeframe as unknown as PrismaTimeframe } : {}),
      ...(params.status ? { status: params.status as unknown as PrismaSignalStatus } : {}),
      ...(params.statuses && params.statuses.length > 0
        ? { status: { in: params.statuses as unknown as PrismaSignalStatus[] } }
        : {}),
      ...(params.strategyCode ? { strategyVersion: { code: params.strategyCode } } : {}),
      ...(params.from || params.to
        ? {
            createdAt: {
              ...(params.from ? { gte: params.from } : {}),
              ...(params.to ? { lte: params.to } : {}),
            },
          }
        : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.signal.findMany({
        where,
        include: {
          strategyVersion: { select: { code: true, version: true } },
          brokerServer: { select: { code: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.signal.count({ where }),
    ]);

    return { items: rows.map((r) => this.mapSignal(r)), total };
  }

  public async findActiveForSymbol(symbol: string, timeframe?: Timeframe): Promise<SignalDto[]> {
    const rows = await this.prisma.signal.findMany({
      where: {
        symbol: symbol.toUpperCase(),
        ...(timeframe ? { timeframe: timeframe as unknown as PrismaTimeframe } : {}),
        status: {
          in: [
            PrismaSignalStatus.PENDING,
            PrismaSignalStatus.ACTIVE,
            PrismaSignalStatus.TP1_HIT,
          ],
        },
      },
      include: {
        strategyVersion: { select: { code: true, version: true } },
        brokerServer: { select: { code: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.mapSignal(r));
  }

  public async findEvents(signalId: string): Promise<SignalLifecycleEventDto[]> {
    const rows = await this.prisma.signalLifecycleEvent.findMany({
      where: { signalId },
      orderBy: { sequence: 'asc' },
    });
    return rows.map((r) => this.mapLifecycleEvent(r));
  }

  public async findUnpublishedOutbox(limit: number): Promise<SignalOutboxRecord[]> {
    const rows = await this.prisma.signalOutboxEvent.findMany({
      where: {
        publishedAt: null,
        publishAttempts: { lt: OUTBOX_MAX_PUBLISH_ATTEMPTS },
      },
      orderBy: { sequence: 'asc' },
      take: limit,
    });
    return rows.map((r) => this.mapOutbox(r));
  }

  public async findOutboxSince(sinceSequence: number, limit: number): Promise<SignalOutboxRecord[]> {
    const rows = await this.prisma.signalOutboxEvent.findMany({
      where: { sequence: { gt: BigInt(sinceSequence) } },
      orderBy: { sequence: 'asc' },
      take: limit,
    });
    return rows.map((r) => this.mapOutbox(r));
  }

  public async getMaxOutboxSequence(): Promise<number> {
    const agg = await this.prisma.signalOutboxEvent.aggregate({
      _max: { sequence: true },
    });
    return agg._max.sequence ? toSafeNumber(agg._max.sequence) : 0;
  }

  public async markOutboxPublished(id: string): Promise<void> {
    await this.prisma.signalOutboxEvent.update({
      where: { id },
      data: { publishedAt: new Date() },
    });
  }

  public async markOutboxFailed(id: string, errorMessage: string): Promise<void> {
    await this.prisma.signalOutboxEvent.update({
      where: { id },
      data: {
        publishAttempts: { increment: 1 },
        lastError: errorMessage.slice(0, 500),
      },
    });
  }

  private mapSignal(row: {
    id: string;
    strategyVersionId: string;
    strategyVersion: { code: string; version: string };
    brokerServer: { code: string };
    provider: PrismaProvider;
    symbol: string;
    brokerSymbol: string;
    timeframe: PrismaTimeframe;
    direction: PrismaDirection;
    status: PrismaSignalStatus;
    source: PrismaSource;
    entryMode: string;
    priceBasis: PrismaPriceBasis;
    entryPrice: Prisma.Decimal | null;
    entryLow: Prisma.Decimal | null;
    entryHigh: Prisma.Decimal | null;
    stopLoss: Prisma.Decimal | null;
    tp1: Prisma.Decimal | null;
    tp2: Prisma.Decimal | null;
    pdh: Prisma.Decimal | null;
    pdl: Prisma.Decimal | null;
    mlp: Prisma.Decimal | null;
    averageEntryRef: Prisma.Decimal | null;
    sessionDate: Date;
    sourceCandleTime: Date | null;
    sourceEventId: string | null;
    activatedAt: Date | null;
    expiresAt: Date | null;
    closedAt: Date | null;
    isSimulated: boolean;
    dataQualityStatus: string;
    dedupeKey: string;
    version: number;
    metadataJson: Prisma.JsonValue;
    createdAt: Date;
    updatedAt: Date;
  }): SignalDto {
    return {
      id: row.id,
      strategyVersionId: row.strategyVersionId,
      strategyCode: row.strategyVersion.code,
      strategyVersion: row.strategyVersion.version,
      provider: row.provider as unknown as MarketDataProviderType,
      brokerServer: row.brokerServer.code,
      symbol: row.symbol,
      brokerSymbol: row.brokerSymbol || row.symbol,
      timeframe: row.timeframe as unknown as Timeframe,
      direction: row.direction as unknown as SignalDirection,
      status: row.status as unknown as SignalStatus,
      source: row.source as unknown as SignalSource,
      entryMode: row.entryMode as StrategyExecutionMode,
      priceBasis: row.priceBasis as unknown as PriceBasis,
      entryPrice: row.entryPrice ? row.entryPrice.toString() : null,
      entryLow: row.entryLow ? row.entryLow.toString() : null,
      entryHigh: row.entryHigh ? row.entryHigh.toString() : null,
      stopLoss: row.stopLoss ? row.stopLoss.toString() : null,
      tp1: row.tp1 ? row.tp1.toString() : null,
      tp2: row.tp2 ? row.tp2.toString() : null,
      pdh: row.pdh ? row.pdh.toString() : null,
      pdl: row.pdl ? row.pdl.toString() : null,
      mlp: row.mlp ? row.mlp.toString() : null,
      averageEntryRef: row.averageEntryRef ? row.averageEntryRef.toString() : null,
      sessionDate: row.sessionDate.toISOString(),
      sourceCandleTime: row.sourceCandleTime ? row.sourceCandleTime.toISOString() : null,
      sourceEventId: row.sourceEventId,
      activatedAt: row.activatedAt ? row.activatedAt.toISOString() : null,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      closedAt: row.closedAt ? row.closedAt.toISOString() : null,
      isSimulated: row.isSimulated,
      dataQualityStatus: row.dataQualityStatus as DataQualityStatus,
      dedupeKey: row.dedupeKey,
      version: row.version,
      metadata: (row.metadataJson ?? null) as Record<string, unknown> | null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private mapLifecycleEvent(row: {
    id: string;
    signalId: string;
    sequence: bigint;
    fromStatus: PrismaSignalStatus | null;
    toStatus: PrismaSignalStatus;
    triggerPrice: Prisma.Decimal | null;
    sourceTimestamp: Date;
    sourceEventId: string;
    reason: string;
    isSimulated: boolean;
    metadataJson: Prisma.JsonValue;
    createdAt: Date;
  }): SignalLifecycleEventDto {
    return {
      id: row.id,
      signalId: row.signalId,
      sequence: toSafeNumber(row.sequence),
      cursor: row.sequence.toString(),
      fromStatus: (row.fromStatus ?? null) as SignalStatus | null,
      toStatus: row.toStatus as unknown as SignalStatus,
      triggerPrice: row.triggerPrice ? row.triggerPrice.toString() : null,
      sourceTimestamp: row.sourceTimestamp.toISOString(),
      sourceEventId: row.sourceEventId,
      reason: row.reason,
      isSimulated: row.isSimulated,
      metadata: (row.metadataJson ?? null) as Record<string, unknown> | null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private mapOutbox(row: {
    id: string;
    sequence: bigint;
    signalId: string;
    eventType: string;
    symbol: string;
    timeframe: PrismaTimeframe;
    strategyCode: string;
    payloadJson: Prisma.JsonValue;
    publishedAt: Date | null;
    publishAttempts: number;
  }): SignalOutboxRecord {
    const numSeq = toSafeNumber(row.sequence);
    const rawPayload = (row.payloadJson ?? {}) as Record<string, unknown>;
    return {
      id: row.id,
      sequence: numSeq,
      cursor: row.sequence.toString(),
      signalId: row.signalId,
      eventType: row.eventType as SignalOutboxRecord['eventType'],
      symbol: row.symbol,
      timeframe: row.timeframe as unknown as Timeframe,
      strategyCode: row.strategyCode,
      payload: {
        ...rawPayload,
        sequence: numSeq,
        cursor: row.sequence.toString(),
      },
      publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
      publishAttempts: row.publishAttempts,
    };
  }
}
