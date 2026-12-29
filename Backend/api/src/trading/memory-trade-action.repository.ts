import {
  TradeActionDto,
  TradeActionItemDto,
  TradeActionStatus,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  CreateTradeActionInput,
  TradeActionRepository,
  UpdateTradeActionItemInput,
} from './trade-action-repository.interface';

interface StoredAction {
  userId: string;
  dto: TradeActionDto;
  itemMeta: Map<string, { validationErrors?: string[]; skipReason?: string | null }>;
}

@Injectable()
export class MemoryTradeActionRepository implements TradeActionRepository {
  private readonly actions = new Map<string, StoredAction>();

  public async create(input: CreateTradeActionInput): Promise<TradeActionDto> {
    const now = new Date().toISOString();
    const id = randomUUID();
    const items: TradeActionItemDto[] = input.items.map((item) => ({
      id: randomUUID(),
      positionTicket: item.positionTicket,
      symbol: item.symbol,
      side: item.side,
      previousStopLoss: item.previousStopLoss,
      previousTakeProfit: item.previousTakeProfit,
      requestedStopLoss: item.requestedStopLoss,
      requestedTakeProfit: item.requestedTakeProfit,
      requestedVolume: item.requestedVolume,
      status: item.status,
      brokerRetcode: null,
      brokerDealTicket: null,
      brokerMessage: item.brokerMessage ?? null,
      errorCode: item.errorCode ?? null,
      attemptCount: 0,
      executedAt: null,
      reconciledAt: null,
      validationErrors: item.validationErrors,
      skipReason: item.skipReason ?? null,
    }));

    const dto: TradeActionDto = {
      id,
      brokerAccountId: input.brokerAccountId,
      previewId: input.previewId,
      idempotencyKey: input.idempotencyKey,
      actionType: input.actionType,
      status: input.status,
      isDemo: input.isDemo,
      isSimulated: input.isSimulated,
      version: 1,
      correlationId: input.correlationId,
      previewExpiresAt: input.previewExpiresAt.toISOString(),
      confirmedAt: null,
      executedAt: null,
      completedAt: null,
      errorCode: null,
      errorMessage: null,
      summary: { ...input.summaryJson, warnings: [...input.summaryJson.warnings] },
      items,
      createdAt: now,
      updatedAt: now,
    };
    this.actions.set(id, { userId: input.userId, dto, itemMeta: new Map() });
    return this.clone(dto);
  }

  public async findByIdForUser(
    actionId: string,
    accountId: string,
    userId: string,
  ): Promise<TradeActionDto | null> {
    const stored = this.actions.get(actionId);
    if (!stored || stored.userId !== userId || stored.dto.brokerAccountId !== accountId) return null;
    return this.clone(stored.dto);
  }

  public async findByPreviewIdForUser(
    previewId: string,
    accountId: string,
    userId: string,
  ): Promise<TradeActionDto | null> {
    for (const stored of this.actions.values()) {
      if (
        stored.userId === userId &&
        stored.dto.brokerAccountId === accountId &&
        stored.dto.previewId === previewId
      ) {
        return this.clone(stored.dto);
      }
    }
    return null;
  }

  public async findByIdempotencyKeyForUser(
    idempotencyKey: string,
    accountId: string,
    userId: string,
  ): Promise<TradeActionDto | null> {
    for (const stored of this.actions.values()) {
      if (
        stored.userId === userId &&
        stored.dto.brokerAccountId === accountId &&
        stored.dto.idempotencyKey === idempotencyKey
      ) {
        return this.clone(stored.dto);
      }
    }
    return null;
  }

  public async listForAccount(
    accountId: string,
    userId: string,
    page: number,
    limit: number,
  ): Promise<{ items: TradeActionDto[]; total: number }> {
    const all = Array.from(this.actions.values())
      .filter((s) => s.userId === userId && s.dto.brokerAccountId === accountId)
      .sort((a, b) => b.dto.createdAt.localeCompare(a.dto.createdAt))
      .map((s) => this.clone(s.dto));
    const start = (page - 1) * limit;
    return { items: all.slice(start, start + limit), total: all.length };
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
    const stored = this.actions.get(params.actionId);
    if (!stored || stored.userId !== params.userId) return null;
    if (
      stored.dto.status !== params.expectedStatus ||
      stored.dto.version !== params.expectedVersion
    ) {
      return null;
    }
    stored.dto.status = params.nextStatus;
    stored.dto.version += 1;
    if (params.confirmedAt) stored.dto.confirmedAt = params.confirmedAt.toISOString();
    if (params.executedAt) stored.dto.executedAt = params.executedAt.toISOString();
    if (params.completedAt) stored.dto.completedAt = params.completedAt.toISOString();
    if (params.errorCode !== undefined) stored.dto.errorCode = params.errorCode;
    if (params.errorMessage !== undefined) stored.dto.errorMessage = params.errorMessage;
    if (params.summaryJson) stored.dto.summary = { ...params.summaryJson };
    stored.dto.updatedAt = new Date().toISOString();
    return this.clone(stored.dto);
  }

  public async updateItem(
    itemId: string,
    userId: string,
    update: UpdateTradeActionItemInput,
  ): Promise<TradeActionItemDto> {
    for (const stored of this.actions.values()) {
      if (stored.userId !== userId) continue;
      const idx = stored.dto.items.findIndex((i) => i.id === itemId);
      if (idx === -1) continue;
      const existing = stored.dto.items[idx];
      const updated: TradeActionItemDto = {
        ...existing,
        status: update.status,
        brokerRetcode: update.brokerRetcode ?? existing.brokerRetcode,
        brokerDealTicket: update.brokerDealTicket ?? existing.brokerDealTicket,
        brokerMessage: update.brokerMessage ?? existing.brokerMessage,
        errorCode: update.errorCode !== undefined ? update.errorCode : existing.errorCode,
        attemptCount: update.attemptCount ?? existing.attemptCount,
        executedAt: update.executedAt ? update.executedAt.toISOString() : existing.executedAt,
        reconciledAt: update.reconciledAt ? update.reconciledAt.toISOString() : existing.reconciledAt,
      };
      stored.dto.items[idx] = updated;
      stored.dto.updatedAt = new Date().toISOString();
      return { ...updated };
    }
    throw new Error('TradeActionItem not found.');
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
    const stored = this.actions.get(params.actionId);
    if (!stored || stored.userId !== params.userId) {
      throw new Error('TradeAction not found.');
    }
    stored.dto.status = params.status;
    stored.dto.version += 1;
    stored.dto.completedAt = params.completedAt.toISOString();
    stored.dto.summary = { ...params.summaryJson, warnings: [...params.summaryJson.warnings] };
    if (params.errorCode !== undefined) stored.dto.errorCode = params.errorCode;
    if (params.errorMessage !== undefined) stored.dto.errorMessage = params.errorMessage;
    stored.dto.updatedAt = new Date().toISOString();
    return this.clone(stored.dto);
  }

  private clone(dto: TradeActionDto): TradeActionDto {
    return {
      ...dto,
      summary: { ...dto.summary, warnings: [...dto.summary.warnings] },
      items: dto.items.map((i) => ({
        ...i,
        validationErrors: i.validationErrors ? [...i.validationErrors] : undefined,
      })),
    };
  }
}
