import {
  DataQualityStatus,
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

export const SIGNAL_REPOSITORY = Symbol('SIGNAL_REPOSITORY');
export const OUTBOX_MAX_PUBLISH_ATTEMPTS = 10;

export interface CreateSignalInput {
  strategyVersionId: string;
  strategyCode: string;
  strategyVersion: string;
  provider: MarketDataProviderType;
  brokerServer: string;
  symbol: string;
  brokerSymbol: string;
  timeframe: Timeframe;
  priceBasis: PriceBasis;
  entryMode: StrategyExecutionMode;
  direction: SignalDirection;
  source: SignalSource;
  pdh?: string | null;
  pdl?: string | null;
  mlp?: string | null;
  entryPrice?: string | null;
  entryLow?: string | null;
  entryHigh?: string | null;
  stopLoss: string;
  tp1: string;
  tp2?: string | null;
  averageEntryRef?: string | null;
  sessionDate: Date;
  sourceCandleTime?: Date | null;
  sourceEventId: string;
  expiresAt?: Date | null;
  isSimulated: boolean;
  dataQualityStatus: DataQualityStatus;
  dedupeKey: string;
  metadata?: Record<string, unknown>;
}

export interface TransitionSignalInput {
  signalId: string;
  expectedVersion: number;
  fromStatus: SignalStatus;
  toStatus: SignalStatus;
  triggerPrice?: string | null;
  sourceTimestamp: Date;
  sourceEventId: string;
  reason: string;
  isSimulated: boolean;
  metadata?: Record<string, unknown>;
}

export interface SignalOutboxRecord {
  id: string;
  sequence: number;
  cursor: string;
  signalId: string;
  eventType: 'signals:created' | 'signals:updated' | 'signals:cancelled' | 'signals:expired';
  symbol: string;
  timeframe: Timeframe;
  strategyCode: string;
  payload: Record<string, unknown>;
  publishedAt: string | null;
  publishAttempts: number;
}

export interface SignalQueryParams {
  page: number;
  limit: number;
  symbol?: string;
  timeframe?: Timeframe;
  status?: SignalStatus;
  statuses?: SignalStatus[];
  strategyCode?: string;
  from?: Date;
  to?: Date;
}

export interface SignalRepository {
  createWithOutbox(
    input: CreateSignalInput,
  ): Promise<{ created: boolean; duplicate: boolean; signal: SignalDto | null; outbox: SignalOutboxRecord | null }>;
  transitionWithOutbox(
    input: TransitionSignalInput,
  ): Promise<{
    transitioned: boolean;
    duplicate: boolean;
    conflict: boolean;
    signal: SignalDto | null;
    event: SignalLifecycleEventDto | null;
    outbox: SignalOutboxRecord | null;
  }>;
  findById(id: string): Promise<SignalDto | null>;
  findMany(params: SignalQueryParams): Promise<{ items: SignalDto[]; total: number }>;
  findActiveForSymbol(symbol: string, timeframe?: Timeframe): Promise<SignalDto[]>;
  findEvents(signalId: string): Promise<SignalLifecycleEventDto[]>;
  findUnpublishedOutbox(limit: number): Promise<SignalOutboxRecord[]>;
  findOutboxSince(sinceSequence: number, limit: number): Promise<SignalOutboxRecord[]>;
  getMaxOutboxSequence(): Promise<number>;
  markOutboxPublished(id: string): Promise<void>;
  markOutboxFailed(id: string, errorMessage: string): Promise<void>;
}
