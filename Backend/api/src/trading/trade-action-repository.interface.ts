import {
  PositionSide,
  TradeActionDto,
  TradeActionItemDto,
  TradeActionItemStatus,
  TradeActionStatus,
  TradeActionType,
} from '@bui-help/shared-types';

export const TRADE_ACTION_REPOSITORY = Symbol('TRADE_ACTION_REPOSITORY');

export interface CreateTradeActionItemInput {
  positionTicket: string;
  symbol: string;
  side: PositionSide;
  previousStopLoss: string | null;
  previousTakeProfit: string | null;
  requestedStopLoss: string | null;
  requestedTakeProfit: string | null;
  requestedVolume: string | null;
  status: TradeActionItemStatus;
  errorCode?: string | null;
  brokerMessage?: string | null;
  validationErrors?: string[];
  skipReason?: string | null;
}

export interface CreateTradeActionInput {
  userId: string;
  brokerAccountId: string;
  previewId: string;
  idempotencyKey: string;
  actionType: TradeActionType;
  status: TradeActionStatus;
  isDemo: boolean;
  isSimulated: boolean;
  requestPayloadJson: Record<string, unknown>;
  previewSnapshotJson: Record<string, unknown>;
  summaryJson: TradeActionDto['summary'];
  correlationId: string;
  previewExpiresAt: Date;
  snapshotQuoteTimeMsc: string | null;
  items: CreateTradeActionItemInput[];
}

export interface UpdateTradeActionItemInput {
  status: TradeActionItemStatus;
  brokerRetcode?: number | null;
  brokerDealTicket?: string | null;
  brokerMessage?: string | null;
  errorCode?: string | null;
  attemptCount?: number;
  executedAt?: Date | null;
  reconciledAt?: Date | null;
}

export interface TradeActionRepository {
  create(input: CreateTradeActionInput): Promise<TradeActionDto>;
  findByIdForUser(
    actionId: string,
    accountId: string,
    userId: string,
  ): Promise<TradeActionDto | null>;
  findByPreviewIdForUser(
    previewId: string,
    accountId: string,
    userId: string,
  ): Promise<TradeActionDto | null>;
  findByIdempotencyKeyForUser(
    idempotencyKey: string,
    accountId: string,
    userId: string,
  ): Promise<TradeActionDto | null>;
  listForAccount(
    accountId: string,
    userId: string,
    page: number,
    limit: number,
  ): Promise<{ items: TradeActionDto[]; total: number }>;
  /**
   * Atomically transitions status from `expectedStatus` (matching `expectedVersion`) to `nextStatus`.
   * Returns null if another worker already claimed/modified this action.
   */
  transitionStatusAtomic(params: {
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
  }): Promise<TradeActionDto | null>;
  updateItem(
    itemId: string,
    userId: string,
    update: UpdateTradeActionItemInput,
  ): Promise<TradeActionItemDto>;
  finalizeAction(params: {
    actionId: string;
    userId: string;
    status: TradeActionStatus;
    completedAt: Date;
    summaryJson: TradeActionDto['summary'];
    errorCode?: string | null;
    errorMessage?: string | null;
  }): Promise<TradeActionDto>;
}
