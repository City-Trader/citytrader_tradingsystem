import { DataQualityStatus, IndicatorType, OhlcCandle } from '@bui-help/shared-types';
import Decimal from 'decimal.js';
import { roundPrice, toDecimal, toPriceNumber } from './decimal';

export interface IndicatorResult {
  indicator: IndicatorType;
  period: number;
  status: DataQualityStatus;
  warmupRequired: number;
  barsAvailable: number;
  value: Decimal | null;
  extra?: Record<string, number | string | null>;
  candleTime: number | null;
  formula: string;
}

/**
 * Extension point for owner-approved Support & Resistance detection algorithms.
 * Do NOT ship invented proprietary S/R heuristics as the Bui & Help algorithm.
 */
export interface SupportResistanceLevel {
  kind: 'SUPPORT' | 'RESISTANCE';
  price: number;
  strength?: number;
  sourceAlgorithm: string;
}

export interface SupportResistanceProvider {
  readonly id: string;
  readonly version: string;
  detect(candles: readonly OhlcCandle[], digits: number): SupportResistanceLevel[];
}

function assertValidPeriod(period: number, min = 1, max = 500): void {
  if (!Number.isInteger(period) || period < min || period > max) {
    throw new Error(`Indicator period must be an integer between ${min} and ${max}.`);
  }
}

/** Returns oldest-first strictly closed candles (or all bars when includeOpen=true), deduplicated by time. */
function prepareOrderedCandles(
  candles: readonly OhlcCandle[],
  includeOpen = false,
): OhlcCandle[] {
  const byTime = new Map<number, OhlcCandle>();
  for (const bar of candles) {
    if (!includeOpen && !bar.isClosed) continue;
    byTime.set(bar.time, bar);
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

/** Simple Moving Average over close prices. Warm-up: `period` bars. */
export function calculateSma(
  candles: readonly OhlcCandle[],
  period: number,
  digits: number,
  includeOpen = false,
): IndicatorResult {
  assertValidPeriod(period);
  const bars = prepareOrderedCandles(candles, includeOpen);
  if (bars.length < period) {
    return {
      indicator: IndicatorType.SMA,
      period,
      status: DataQualityStatus.UNAVAILABLE,
      warmupRequired: period,
      barsAvailable: bars.length,
      value: null,
      candleTime: bars.length > 0 ? bars[bars.length - 1].time : null,
      formula: `sum(close[t-period+1..t]) / ${period}`,
    };
  }
  let sum = new Decimal(0);
  for (let i = bars.length - period; i < bars.length; i++) {
    sum = sum.plus(toDecimal(bars[i].close));
  }
  return {
    indicator: IndicatorType.SMA,
    period,
    status: DataQualityStatus.COMPLETE,
    warmupRequired: period,
    barsAvailable: bars.length,
    value: roundPrice(sum.div(period), digits + 2),
    candleTime: bars[bars.length - 1].time,
    formula: `sum(close[t-period+1..t]) / ${period}`,
  };
}

/** Incremental next EMA value given previous EMA and current close. */
export function updateEmaNext(prevEma: Decimal, closePrice: Decimal, period: number): Decimal {
  assertValidPeriod(period);
  const k = new Decimal(2).div(period + 1);
  return closePrice.minus(prevEma).times(k).plus(prevEma);
}

/** Exponential Moving Average seeded with initial SMA of first `period` bars. */
export function calculateEma(
  candles: readonly OhlcCandle[],
  period: number,
  digits: number,
  includeOpen = false,
): IndicatorResult {
  assertValidPeriod(period);
  const bars = prepareOrderedCandles(candles, includeOpen);
  if (bars.length < period) {
    return {
      indicator: IndicatorType.EMA,
      period,
      status: DataQualityStatus.UNAVAILABLE,
      warmupRequired: period,
      barsAvailable: bars.length,
      value: null,
      candleTime: bars.length > 0 ? bars[bars.length - 1].time : null,
      formula: `EMA seeded with SMA(${period}), k = 2 / (${period} + 1)`,
    };
  }
  let seed = new Decimal(0);
  for (let i = 0; i < period; i++) {
    seed = seed.plus(toDecimal(bars[i].close));
  }
  let ema = seed.div(period);
  for (let i = period; i < bars.length; i++) {
    ema = updateEmaNext(ema, toDecimal(bars[i].close), period);
  }
  return {
    indicator: IndicatorType.EMA,
    period,
    status: DataQualityStatus.COMPLETE,
    warmupRequired: period,
    barsAvailable: bars.length,
    value: roundPrice(ema, digits + 2),
    candleTime: bars[bars.length - 1].time,
    formula: `EMA seeded with SMA(${period}), k = 2 / (${period} + 1)`,
  };
}

export function calculateTrueRange(current: OhlcCandle, prevClose: Decimal): Decimal {
  const high = toDecimal(current.high);
  const low = toDecimal(current.low);
  const range1 = high.minus(low);
  const range2 = high.minus(prevClose).abs();
  const range3 = low.minus(prevClose).abs();
  return Decimal.max(range1, range2, range3);
}

/** Incremental Wilder ATR update. */
export function updateAtrNext(prevAtr: Decimal, trueRange: Decimal, period: number): Decimal {
  assertValidPeriod(period);
  return prevAtr.times(period - 1).plus(trueRange).div(period);
}

/** Average True Range (Wilder smoothing). Warm-up: `period + 1` bars. */
export function calculateAtr(
  candles: readonly OhlcCandle[],
  period: number,
  digits: number,
  includeOpen = false,
): IndicatorResult {
  assertValidPeriod(period);
  const bars = prepareOrderedCandles(candles, includeOpen);
  const warmup = period + 1;
  if (bars.length < warmup) {
    return {
      indicator: IndicatorType.ATR,
      period,
      status: DataQualityStatus.UNAVAILABLE,
      warmupRequired: warmup,
      barsAvailable: bars.length,
      value: null,
      candleTime: bars.length > 0 ? bars[bars.length - 1].time : null,
      formula: `Wilder ATR(${period}) seeded with mean of first ${period} True Ranges`,
    };
  }
  let trSum = new Decimal(0);
  for (let i = 1; i <= period; i++) {
    trSum = trSum.plus(calculateTrueRange(bars[i], toDecimal(bars[i - 1].close)));
  }
  let atr = trSum.div(period);
  for (let i = period + 1; i < bars.length; i++) {
    const tr = calculateTrueRange(bars[i], toDecimal(bars[i - 1].close));
    atr = updateAtrNext(atr, tr, period);
  }
  return {
    indicator: IndicatorType.ATR,
    period,
    status: DataQualityStatus.COMPLETE,
    warmupRequired: warmup,
    barsAvailable: bars.length,
    value: roundPrice(atr, digits + 2),
    candleTime: bars[bars.length - 1].time,
    formula: `Wilder ATR(${period}) seeded with mean of first ${period} True Ranges`,
  };
}

/** Incremental Wilder RSI average-gain/loss update. */
export function updateRsiStateNext(
  prevAvgGain: Decimal,
  prevAvgLoss: Decimal,
  delta: Decimal,
  period: number,
): { avgGain: Decimal; avgLoss: Decimal; rsi: Decimal } {
  const gain = delta.gt(0) ? delta : new Decimal(0);
  const loss = delta.lt(0) ? delta.abs() : new Decimal(0);
  const avgGain = prevAvgGain.times(period - 1).plus(gain).div(period);
  const avgLoss = prevAvgLoss.times(period - 1).plus(loss).div(period);
  let rsi: Decimal;
  if (avgGain.isZero() && avgLoss.isZero()) {
    rsi = new Decimal(50);
  } else if (avgLoss.isZero()) {
    rsi = new Decimal(100);
  } else if (avgGain.isZero()) {
    rsi = new Decimal(0);
  } else {
    const rs = avgGain.div(avgLoss);
    rsi = new Decimal(100).minus(new Decimal(100).div(rs.plus(1)));
  }
  return { avgGain, avgLoss, rsi };
}

/** Relative Strength Index (Wilder smoothing). Warm-up: `period + 1` bars. */
export function calculateRsi(
  candles: readonly OhlcCandle[],
  period: number,
  includeOpen = false,
): IndicatorResult {
  assertValidPeriod(period);
  const bars = prepareOrderedCandles(candles, includeOpen);
  const warmup = period + 1;
  if (bars.length < warmup) {
    return {
      indicator: IndicatorType.RSI,
      period,
      status: DataQualityStatus.UNAVAILABLE,
      warmupRequired: warmup,
      barsAvailable: bars.length,
      value: null,
      candleTime: bars.length > 0 ? bars[bars.length - 1].time : null,
      formula: `Wilder RSI(${period}) = 100 - 100 / (1 + avgGain/avgLoss)`,
    };
  }
  let gainSum = new Decimal(0);
  let lossSum = new Decimal(0);
  for (let i = 1; i <= period; i++) {
    const delta = toDecimal(bars[i].close).minus(toDecimal(bars[i - 1].close));
    if (delta.gt(0)) gainSum = gainSum.plus(delta);
    else if (delta.lt(0)) lossSum = lossSum.plus(delta.abs());
  }
  let avgGain = gainSum.div(period);
  let avgLoss = lossSum.div(period);
  let rsi: Decimal;
  if (avgGain.isZero() && avgLoss.isZero()) {
    rsi = new Decimal(50);
  } else if (avgLoss.isZero()) {
    rsi = new Decimal(100);
  } else {
    const rs = avgGain.div(avgLoss);
    rsi = new Decimal(100).minus(new Decimal(100).div(rs.plus(1)));
  }
  for (let i = period + 1; i < bars.length; i++) {
    const delta = toDecimal(bars[i].close).minus(toDecimal(bars[i - 1].close));
    const next = updateRsiStateNext(avgGain, avgLoss, delta, period);
    avgGain = next.avgGain;
    avgLoss = next.avgLoss;
    rsi = next.rsi;
  }
  return {
    indicator: IndicatorType.RSI,
    period,
    status: DataQualityStatus.COMPLETE,
    warmupRequired: warmup,
    barsAvailable: bars.length,
    value: roundPrice(rsi, 2),
    candleTime: bars[bars.length - 1].time,
    formula: `Wilder RSI(${period}) = 100 - 100 / (1 + avgGain/avgLoss)`,
  };
}

/** Rolling highest high / lowest low over the last `period` confirmed bars. */
export function calculateRollingHighLow(
  candles: readonly OhlcCandle[],
  period: number,
  digits: number,
  includeOpen = false,
): IndicatorResult {
  assertValidPeriod(period);
  const bars = prepareOrderedCandles(candles, includeOpen);
  if (bars.length < period) {
    return {
      indicator: IndicatorType.ROLLING_HIGH_LOW,
      period,
      status: DataQualityStatus.UNAVAILABLE,
      warmupRequired: period,
      barsAvailable: bars.length,
      value: null,
      extra: { high: null, low: null, mid: null },
      candleTime: bars.length > 0 ? bars[bars.length - 1].time : null,
      formula: `max(high[t-period+1..t]), min(low[t-period+1..t])`,
    };
  }
  let high = toDecimal(bars[bars.length - period].high);
  let low = toDecimal(bars[bars.length - period].low);
  for (let i = bars.length - period + 1; i < bars.length; i++) {
    const h = toDecimal(bars[i].high);
    const l = toDecimal(bars[i].low);
    if (h.gt(high)) high = h;
    if (l.lt(low)) low = l;
  }
  const mid = high.plus(low).div(2);
  return {
    indicator: IndicatorType.ROLLING_HIGH_LOW,
    period,
    status: DataQualityStatus.COMPLETE,
    warmupRequired: period,
    barsAvailable: bars.length,
    value: roundPrice(mid, digits),
    extra: {
      high: toPriceNumber(high, digits),
      low: toPriceNumber(low, digits),
      mid: toPriceNumber(mid, digits),
    },
    candleTime: bars[bars.length - 1].time,
    formula: `max(high[t-period+1..t]), min(low[t-period+1..t])`,
  };
}
