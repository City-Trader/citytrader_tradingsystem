import {
  DataQualityStatus,
  SignalDirection,
  StrategyEvaluationOutcome,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import {
  StrategyContext,
  StrategyEvaluationResult,
  TradingStrategy,
} from './strategy-provider.interface';

export const DETERMINISTIC_TEST_STRATEGY_CODE = 'TEST_FIXTURE_DETERMINISTIC';
export const DETERMINISTIC_TEST_STRATEGY_VERSION = '1.0.0';

/**
 * TEST & DEV FIXTURE STRATEGY ONLY — NOT THE BUI & HELP TRADING STRATEGY.
 * Forbidden in NODE_ENV=production via Joi validation and runtime guardrails.
 * Emits a deterministic BUY_CANDIDATE (never real trade execution) ONLY when
 * explicitly enabled and fed a valid closed candle + non-stale quote.
 */
@Injectable()
export class DeterministicFixtureStrategy implements TradingStrategy {
  public readonly code = DETERMINISTIC_TEST_STRATEGY_CODE;
  public readonly version = DETERMINISTIC_TEST_STRATEGY_VERSION;
  public readonly isTestFixture = true;

  public async evaluate(context: StrategyContext): Promise<StrategyEvaluationResult> {
    if (context.dataQualityStatus !== DataQualityStatus.COMPLETE) {
      return {
        outcome: StrategyEvaluationOutcome.INSUFFICIENT_DATA,
        reason: 'Incomplete market data; deterministic test fixture skipped.',
      };
    }
    if (!context.latestClosedCandle || context.candles.length < 3) {
      return {
        outcome: StrategyEvaluationOutcome.INSUFFICIENT_DATA,
        reason: 'At least 3 closed candles are required for the test fixture.',
      };
    }
    if (context.hasActiveSignal) {
      return {
        outcome: StrategyEvaluationOutcome.NO_SIGNAL,
        reason: 'An active fixture signal already exists for this symbol/timeframe.',
      };
    }

    const digits = context.symbolSpec.digits;
    const tick = new Decimal(context.symbolSpec.tickSize);
    const entry = new Decimal(context.latestClosedCandle.close).toDecimalPlaces(digits);
    const step = tick.times(200); // Deterministic $2.00 spacing on 0.01 tick size (test fixture only)
    const sl = entry.minus(step).toDecimalPlaces(digits);
    const tp1 = entry.plus(step.times(1.5)).toDecimalPlaces(digits);
    const tp2 = entry.plus(step.times(2)).toDecimalPlaces(digits);

    return {
      outcome: StrategyEvaluationOutcome.BUY_CANDIDATE,
      reason: 'SIMULATED TEST FIXTURE ONLY — not an approved production strategy.',
      candidate: {
        direction: SignalDirection.BUY,
        entryPrice: entry.toFixed(digits),
        entryLow: entry.minus(tick.times(10)).toFixed(digits),
        entryHigh: entry.plus(tick.times(10)).toFixed(digits),
        stopLoss: sl.toFixed(digits),
        tp1: tp1.toFixed(digits),
        tp2: tp2.toFixed(digits),
        expiresAtIso: new Date(context.sourceEventTimeMsc + 4 * 3600 * 1000).toISOString(),
        reason: 'DETERMINISTIC_TEST_FIXTURE',
        metadata: {
          simulatedFixture: true,
          warning: 'NOT_OWNER_STRATEGY',
        },
      },
    };
  }
}
