import {
  DataQualityStatus,
  KeyLevelsDto,
  OhlcCandle,
  QuoteSnapshotDto,
  SignalDirection,
  StrategyEvaluationOutcome,
  StrategyExecutionMode,
  SymbolSpecDto,
  Timeframe,
} from '@bui-help/shared-types';

export interface StrategyContext {
  strategyCode: string;
  strategyVersion: string;
  executionMode: StrategyExecutionMode;
  symbolSpec: SymbolSpecDto;
  timeframe: Timeframe;
  candles: readonly OhlcCandle[];
  latestClosedCandle: OhlcCandle | null;
  currentQuote: QuoteSnapshotDto | null;
  keyLevels: KeyLevelsDto | null;
  indicators: Record<string, number | null>;
  sourceEventId: string;
  sourceEventTimeMsc: number;
  dataQualityStatus: DataQualityStatus;
  isSimulated: boolean;
  hasActiveSignal: boolean;
  config: Record<string, unknown>;
}

export interface SignalCandidatePayload {
  direction: SignalDirection;
  entryPrice: string;
  entryLow?: string;
  entryHigh?: string;
  stopLoss: string;
  tp1: string;
  tp2?: string;
  expiresAtIso?: string;
  reason: string;
  metadata?: Record<string, unknown>;
}

export interface StrategyEvaluationResult {
  outcome: StrategyEvaluationOutcome;
  reason: string;
  candidate?: SignalCandidatePayload;
}

/**
 * Pure strategy contract. Proprietary owner strategy rules plug in here without
 * coupling to persistence, Redis, or WebSocket layers.
 */
export interface TradingStrategy {
  readonly code: string;
  readonly version: string;
  readonly isTestFixture: boolean;
  evaluate(context: StrategyContext): Promise<StrategyEvaluationResult>;
}
