import {
  ALL_TIMEFRAMES,
  MarketStatus,
  OhlcCandle,
  PriceBasis,
  Timeframe,
  TradingSessionConfig,
} from '@bui-help/shared-types';
import Decimal from 'decimal.js';
import { toDecimal, toPriceNumber } from './decimal';
import { NormalizedTick } from './tick-normalizer';
import { getBucketCloseTimeMsc, getBucketOpenTimeMsc } from './trading-session';

export interface ActiveCandleState {
  symbol: string;
  timeframe: Timeframe;
  priceBasis: PriceBasis;
  digits: number;
  openTimeMsc: number;
  closeTimeMsc: number;
  open: Decimal;
  high: Decimal;
  low: Decimal;
  close: Decimal;
  openSourceTimeMsc: number;
  closeSourceTimeMsc: number;
  tickVolume: number;
  isClosed: boolean;
  /** True when broker history provided the authoritative forming bar open/high/low/volume. */
  isSeededFromHistory: boolean;
  /** True when a forming bar started mid-interval without broker opening history. */
  isIncomplete: boolean;
  /** Snapshot timestamp used to suppress double-counting ticks overlapping history volume. */
  seedSnapshotTimeMsc?: number;
}

export interface AggregatedCandleUpdate {
  symbol: string;
  timeframe: Timeframe;
  candle: OhlcCandle;
  isNewBar: boolean;
  isClosed: boolean;
}

export interface ProcessTickResult {
  updates: AggregatedCandleUpdate[];
  finalizedCandles: AggregatedCandleUpdate[];
  ignoredReason?: 'MARKET_CLOSED' | 'MISSING_LAST_PRICE' | 'LATE_TICK_FOR_CLOSED_BAR';
  lateClosedBarTimeframes: Timeframe[];
}

export interface BarMismatch {
  time: number;
  field: 'open' | 'high' | 'low' | 'close' | 'volume';
  generated: number;
  reference: number;
  diff: number;
}

export interface CandleComparisonReport {
  totalReference: number;
  totalGenerated: number;
  matchedCount: number;
  mismatchedCount: number;
  missingInGenerated: number[];
  extraInGenerated: number[];
  mismatches: BarMismatch[];
  maxPriceDiff: number;
}

export interface CorrectedCandleRecord {
  symbol: string;
  timeframe: Timeframe;
  previous: OhlcCandle;
  corrected: OhlcCandle;
  diffs: BarMismatch[];
}

export interface ReconciliationResult {
  added: number;
  updated: number;
  unchanged: number;
  mismatches: BarMismatch[];
  correctedCandles: CorrectedCandleRecord[];
}

export interface CandleAggregatorOptions {
  priceBasis: PriceBasis;
  timeframes?: readonly Timeframe[];
  defaultSession: TradingSessionConfig;
  sessionBySymbol?: Map<string, TradingSessionConfig>;
  maxFinalizedPerSeries?: number;
}

function selectBasisPrice(tick: NormalizedTick, basis: PriceBasis): Decimal | null {
  switch (basis) {
    case PriceBasis.BID:
      return tick.bid;
    case PriceBasis.ASK:
      return tick.ask;
    case PriceBasis.LAST:
      return tick.last ?? null;
  }
}

export function toOhlcCandle(state: ActiveCandleState): OhlcCandle {
  return {
    time: Math.floor(state.openTimeMsc / 1000),
    open: toPriceNumber(state.open, state.digits),
    high: toPriceNumber(state.high, state.digits),
    low: toPriceNumber(state.low, state.digits),
    close: toPriceNumber(state.close, state.digits),
    volume: state.tickVolume,
    isClosed: state.isClosed,
    ...(state.isIncomplete ? { isIncomplete: true } : {}),
    ...(state.isSeededFromHistory ? { isSeededFromHistory: true } : {}),
  };
}

/**
 * Independent, deterministic OHLC candle aggregation engine.
 *
 * Guarantees:
 * - Open = first valid price ordered by source event time.
 * - High = highest valid price.
 * - Low  = lowest valid price.
 * - Close = latest valid price ordered by source event time (never clobbered by late ticks).
 * - Tick Volume = count of accepted ticks in the interval.
 * - Never fabricates empty candles across closed-market intervals or gaps.
 * - Never silently mutates already finalized candles when a late tick arrives.
 */
export class CandleAggregator {
  private readonly priceBasis: PriceBasis;
  private readonly timeframes: readonly Timeframe[];
  private readonly defaultSession: TradingSessionConfig;
  private readonly sessionBySymbol: Map<string, TradingSessionConfig>;
  private readonly maxFinalizedPerSeries: number;

  private readonly activeBars = new Map<string, ActiveCandleState>();
  private readonly finalizedBars = new Map<string, Map<number, OhlcCandle>>();
  private readonly reconciledTimes = new Map<string, Set<number>>();
  private lateClosedBarTicks = 0;

  constructor(options: CandleAggregatorOptions) {
    this.priceBasis = options.priceBasis;
    this.timeframes = options.timeframes ?? ALL_TIMEFRAMES;
    this.defaultSession = options.defaultSession;
    this.sessionBySymbol = options.sessionBySymbol ?? new Map();
    this.maxFinalizedPerSeries = options.maxFinalizedPerSeries ?? 2000;
  }

  public getPriceBasis(): PriceBasis {
    return this.priceBasis;
  }

  public getLateClosedBarTicks(): number {
    return this.lateClosedBarTicks;
  }

  /**
   * Seeds historical bars (oldest first) so live aggregation continues seamlessly
   * without duplicating, double-counting, or resetting an existing forming bar.
   */
  public seedHistoricalBars(
    symbol: string,
    timeframe: Timeframe,
    bars: OhlcCandle[],
    digits: number,
    snapshotTimeMsc?: number,
  ): void {
    const normalizedSymbol = symbol.toUpperCase();
    const seriesKey = this.makeKey(normalizedSymbol, timeframe);
    const session = this.sessionBySymbol.get(normalizedSymbol) ?? this.defaultSession;

    const sorted = [...bars].sort((a, b) => a.time - b.time);
    const map = this.getOrCreateFinalizedMap(seriesKey);
    const reconciled = this.getOrCreateReconciledSet(seriesKey);

    for (const bar of sorted) {
      if (bar.isClosed) {
        if (reconciled.has(bar.time) && !bar.isReconciled) {
          continue;
        }
        map.set(bar.time, { ...bar });
        if (bar.isReconciled) {
          reconciled.add(bar.time);
        }
        // If an active bar matched a now-closed historical bar, retire it cleanly.
        const currentActive = this.activeBars.get(seriesKey);
        if (currentActive && Math.floor(currentActive.openTimeMsc / 1000) === bar.time) {
          this.activeBars.delete(seriesKey);
        }
      } else {
        this.mergeFormingBarFromHistory(seriesKey, normalizedSymbol, timeframe, bar, digits, session, snapshotTimeMsc);
      }
    }
    this.trimFinalizedMap(map);
  }

  public processTick(tick: NormalizedTick): ProcessTickResult {
    const updates: AggregatedCandleUpdate[] = [];
    const finalizedCandles: AggregatedCandleUpdate[] = [];
    const lateClosedBarTimeframes: Timeframe[] = [];

    // Rule: Never fabricate or update candles across closed-market intervals.
    if (tick.marketStatus !== MarketStatus.OPEN) {
      return {
        updates,
        finalizedCandles,
        ignoredReason: 'MARKET_CLOSED',
        lateClosedBarTimeframes,
      };
    }

    const price = selectBasisPrice(tick, this.priceBasis);
    if (price === null) {
      return {
        updates,
        finalizedCandles,
        ignoredReason: 'MISSING_LAST_PRICE',
        lateClosedBarTimeframes,
      };
    }

    const session = this.sessionBySymbol.get(tick.symbol) ?? this.defaultSession;

    for (const tf of this.timeframes) {
      const seriesKey = this.makeKey(tick.symbol, tf);
      const bucketOpenMsc = getBucketOpenTimeMsc(tick.time_msc, tf, session);
      const bucketCloseMsc = getBucketCloseTimeMsc(bucketOpenMsc, tf, session);
      const existing = this.activeBars.get(seriesKey);

      if (!existing) {
        // Check if this tick falls into an already finalized/reconciled bar (e.g. after reconnect/flush)
        const finalizedMap = this.finalizedBars.get(seriesKey);
        const reconciledSet = this.reconciledTimes.get(seriesKey);
        const bucketOpenSec = Math.floor(bucketOpenMsc / 1000);
        if (finalizedMap?.has(bucketOpenSec) || reconciledSet?.has(bucketOpenSec)) {
          this.lateClosedBarTicks += 1;
          lateClosedBarTimeframes.push(tf);
          continue;
        }
        const created = this.createBar(tick, tf, price, bucketOpenMsc, bucketCloseMsc, {
          isIncomplete: tick.time_msc - bucketOpenMsc > 5_000,
        });
        this.activeBars.set(seriesKey, created);
        updates.push({
          symbol: tick.symbol,
          timeframe: tf,
          candle: toOhlcCandle(created),
          isNewBar: true,
          isClosed: false,
        });
        continue;
      }

      if (bucketOpenMsc < existing.openTimeMsc) {
        // Late tick belonging to a previously finalized or reconciled bar — do NOT silently repaint it.
        this.lateClosedBarTicks += 1;
        lateClosedBarTimeframes.push(tf);
        continue;
      }

      if (bucketOpenMsc === existing.openTimeMsc) {
        // Deterministic ordering inside active candle.
        // Never overwrite a broker-seeded opening price with a later live tick.
        if (!existing.isSeededFromHistory && tick.time_msc < existing.openSourceTimeMsc) {
          existing.open = price;
          existing.openSourceTimeMsc = tick.time_msc;
        }
        if (price.gt(existing.high)) {
          existing.high = price;
        }
        if (price.lt(existing.low)) {
          existing.low = price;
        }
        if (tick.time_msc >= existing.closeSourceTimeMsc) {
          existing.close = price;
          existing.closeSourceTimeMsc = tick.time_msc;
        }
        // Prevent double-counting ticks that overlap the broker history snapshot volume.
        if (
          !existing.isSeededFromHistory ||
          existing.seedSnapshotTimeMsc === undefined ||
          tick.time_msc > existing.seedSnapshotTimeMsc
        ) {
          existing.tickVolume += 1;
        }

        updates.push({
          symbol: tick.symbol,
          timeframe: tf,
          candle: toOhlcCandle(existing),
          isNewBar: false,
          isClosed: false,
        });
        continue;
      }

      // bucketOpenMsc > existing.openTimeMsc => finalize previous bar and create next bar.
      // Rule: Do NOT fabricate empty intermediate candles across gaps/closures.
      const finalized = this.finalizeBar(seriesKey, existing);
      finalizedCandles.push(finalized);
      updates.push(finalized);

      const nextBar = this.createBar(tick, tf, price, bucketOpenMsc, bucketCloseMsc);
      this.activeBars.set(seriesKey, nextBar);
      updates.push({
        symbol: tick.symbol,
        timeframe: tf,
        candle: toOhlcCandle(nextBar),
        isNewBar: true,
        isClosed: false,
      });
    }

    return {
      updates,
      finalizedCandles,
      ignoredReason:
        lateClosedBarTimeframes.length > 0 && updates.length === 0
          ? 'LATE_TICK_FOR_CLOSED_BAR'
          : undefined,
      lateClosedBarTimeframes,
    };
  }

  /**
   * Finalizes any active bars whose interval end (`closeTimeMsc`) has passed.
   */
  public flushExpired(nowMsc: number): AggregatedCandleUpdate[] {
    const finalized: AggregatedCandleUpdate[] = [];
    for (const [seriesKey, state] of this.activeBars.entries()) {
      if (nowMsc >= state.closeTimeMsc) {
        finalized.push(this.finalizeBar(seriesKey, state));
        this.activeBars.delete(seriesKey);
      }
    }
    return finalized;
  }

  public getActiveCandle(symbol: string, timeframe: Timeframe): OhlcCandle | null {
    const state = this.activeBars.get(this.makeKey(symbol.toUpperCase(), timeframe));
    return state ? toOhlcCandle(state) : null;
  }

  public getSeriesCandles(
    symbol: string,
    timeframe: Timeframe,
    options?: { fromSec?: number; toSec?: number; limit?: number },
  ): OhlcCandle[] {
    const seriesKey = this.makeKey(symbol.toUpperCase(), timeframe);
    const finalizedMap = this.finalizedBars.get(seriesKey);
    const active = this.activeBars.get(seriesKey);

    const combined = new Map<number, OhlcCandle>();
    if (finalizedMap) {
      for (const [time, candle] of finalizedMap.entries()) {
        combined.set(time, candle);
      }
    }
    if (active) {
      const c = toOhlcCandle(active);
      combined.set(c.time, c);
    }

    let result = Array.from(combined.values()).sort((a, b) => a.time - b.time);

    if (options?.fromSec !== undefined) {
      const fromSec = options.fromSec;
      result = result.filter((c) => c.time >= fromSec);
    }
    if (options?.toSec !== undefined) {
      const toSec = options.toSec;
      result = result.filter((c) => c.time < toSec);
    }
    if (options?.limit !== undefined && options.limit > 0 && result.length > options.limit) {
      result = result.slice(result.length - options.limit);
    }
    return result;
  }

  /**
   * Reconciles local finalized and forming candles against authoritative broker historical bars.
   * Deduplicates by candle open time, protects reconciled bars from late overwrites,
   * and returns structured correction records for cache invalidation and audit events.
   */
  public reconcileWithHistoricalBars(
    symbol: string,
    timeframe: Timeframe,
    referenceBars: OhlcCandle[],
    point: number,
    snapshotTimeMsc?: number,
    digits = 2,
  ): ReconciliationResult {
    const normalizedSymbol = symbol.toUpperCase();
    const seriesKey = this.makeKey(normalizedSymbol, timeframe);
    const session = this.sessionBySymbol.get(normalizedSymbol) ?? this.defaultSession;
    const map = this.getOrCreateFinalizedMap(seriesKey);
    const reconciledSet = this.getOrCreateReconciledSet(seriesKey);

    let added = 0;
    let updated = 0;
    let unchanged = 0;
    const mismatches: BarMismatch[] = [];
    const correctedCandles: CorrectedCandleRecord[] = [];
    const tolerance = Math.max(point * 0.1, 1e-9);

    for (const ref of referenceBars) {
      if (!ref.isClosed) {
        // Also heal unseeded or incomplete forming bars from authoritative broker history.
        const currentActive = this.activeBars.get(seriesKey);
        if (
          !currentActive ||
          !currentActive.isSeededFromHistory ||
          currentActive.isIncomplete
        ) {
          this.mergeFormingBarFromHistory(
            seriesKey,
            normalizedSymbol,
            timeframe,
            ref,
            digits,
            session,
            snapshotTimeMsc,
          );
        }
        continue;
      }

      const reconciledRef: OhlcCandle = { ...ref, isClosed: true, isReconciled: true };
      const currentActive = this.activeBars.get(seriesKey);
      const existing =
        map.get(ref.time) ??
        (currentActive && Math.floor(currentActive.openTimeMsc / 1000) === ref.time
          ? { ...toOhlcCandle(currentActive), isClosed: true }
          : undefined);

      if (currentActive && Math.floor(currentActive.openTimeMsc / 1000) === ref.time) {
        this.activeBars.delete(seriesKey);
      }

      if (!existing) {
        map.set(ref.time, reconciledRef);
        reconciledSet.add(ref.time);
        added += 1;
        continue;
      }

      const barDiffs = compareSingleBar(existing, reconciledRef, tolerance);
      reconciledSet.add(ref.time);
      if (barDiffs.length === 0) {
        map.set(ref.time, { ...existing, isReconciled: true });
        unchanged += 1;
      } else {
        mismatches.push(...barDiffs);
        correctedCandles.push({
          symbol: normalizedSymbol,
          timeframe,
          previous: { ...existing },
          corrected: reconciledRef,
          diffs: barDiffs,
        });
        map.set(ref.time, reconciledRef);
        updated += 1;
      }
    }

    this.trimFinalizedMap(map);
    this.trimReconciledSet(reconciledSet);
    return { added, updated, unchanged, mismatches, correctedCandles };
  }

  public static compareOhlcBars(
    generated: OhlcCandle[],
    reference: OhlcCandle[],
    tolerance = 1e-6,
  ): CandleComparisonReport {
    const genMap = new Map(generated.map((c) => [c.time, c]));
    const refMap = new Map(reference.map((c) => [c.time, c]));

    const missingInGenerated: number[] = [];
    const extraInGenerated: number[] = [];
    const mismatches: BarMismatch[] = [];
    let matchedCount = 0;
    let mismatchedCount = 0;
    let maxPriceDiff = 0;

    for (const [time, refBar] of refMap.entries()) {
      const genBar = genMap.get(time);
      if (!genBar) {
        missingInGenerated.push(time);
        continue;
      }
      const diffs = compareSingleBar(genBar, refBar, tolerance);
      if (diffs.length === 0) {
        matchedCount += 1;
      } else {
        mismatchedCount += 1;
        mismatches.push(...diffs);
        for (const d of diffs) {
          if (d.field !== 'volume' && d.diff > maxPriceDiff) {
            maxPriceDiff = d.diff;
          }
        }
      }
    }

    for (const time of genMap.keys()) {
      if (!refMap.has(time)) {
        extraInGenerated.push(time);
      }
    }

    return {
      totalReference: reference.length,
      totalGenerated: generated.length,
      matchedCount,
      mismatchedCount,
      missingInGenerated: missingInGenerated.sort((a, b) => a - b),
      extraInGenerated: extraInGenerated.sort((a, b) => a - b),
      mismatches,
      maxPriceDiff,
    };
  }

  private mergeFormingBarFromHistory(
    seriesKey: string,
    symbol: string,
    timeframe: Timeframe,
    bar: OhlcCandle,
    digits: number,
    session: TradingSessionConfig,
    snapshotTimeMsc?: number,
  ): void {
    const openTimeMsc = bar.time * 1000;
    const closeTimeMsc = getBucketCloseTimeMsc(openTimeMsc, timeframe, session);
    const existing = this.activeBars.get(seriesKey);
    const snapMs = snapshotTimeMsc ?? openTimeMsc;

    if (existing && existing.openTimeMsc === openTimeMsc) {
      // Merge broker history with any live ticks that arrived during backfill:
      // broker open always wins; high/low expand cleanly; newer live close wins; volume avoids double-counting.
      const mergedHigh = toDecimal(bar.high).gt(existing.high) ? toDecimal(bar.high) : existing.high;
      const mergedLow = toDecimal(bar.low).lt(existing.low) ? toDecimal(bar.low) : existing.low;
      const keepLocalClose = existing.closeSourceTimeMsc > snapMs;
      const mergedClose = keepLocalClose ? existing.close : toDecimal(bar.close);
      const mergedVolume = Math.max(bar.volume, existing.tickVolume);

      this.activeBars.set(seriesKey, {
        symbol,
        timeframe,
        priceBasis: this.priceBasis,
        digits,
        openTimeMsc,
        closeTimeMsc,
        open: toDecimal(bar.open),
        high: mergedHigh,
        low: mergedLow,
        close: mergedClose,
        openSourceTimeMsc: openTimeMsc,
        closeSourceTimeMsc: keepLocalClose ? existing.closeSourceTimeMsc : snapMs,
        tickVolume: mergedVolume,
        isClosed: false,
        isSeededFromHistory: true,
        isIncomplete: Boolean(bar.isIncomplete),
        seedSnapshotTimeMsc: snapMs,
      });
      return;
    }

    if (existing && openTimeMsc > existing.openTimeMsc) {
      this.finalizeBar(seriesKey, existing);
    }

    this.activeBars.set(seriesKey, {
      symbol,
      timeframe,
      priceBasis: this.priceBasis,
      digits,
      openTimeMsc,
      closeTimeMsc,
      open: toDecimal(bar.open),
      high: toDecimal(bar.high),
      low: toDecimal(bar.low),
      close: toDecimal(bar.close),
      openSourceTimeMsc: openTimeMsc,
      closeSourceTimeMsc: snapMs,
      tickVolume: bar.volume,
      isClosed: false,
      isSeededFromHistory: true,
      isIncomplete: Boolean(bar.isIncomplete),
      seedSnapshotTimeMsc: snapMs,
    });
  }

  private createBar(
    tick: NormalizedTick,
    timeframe: Timeframe,
    price: Decimal,
    openTimeMsc: number,
    closeTimeMsc: number,
    opts?: { isIncomplete?: boolean },
  ): ActiveCandleState {
    return {
      symbol: tick.symbol,
      timeframe,
      priceBasis: this.priceBasis,
      digits: tick.digits,
      openTimeMsc,
      closeTimeMsc,
      open: price,
      high: price,
      low: price,
      close: price,
      openSourceTimeMsc: tick.time_msc,
      closeSourceTimeMsc: tick.time_msc,
      tickVolume: 1,
      isClosed: false,
      isSeededFromHistory: false,
      isIncomplete: Boolean(opts?.isIncomplete),
    };
  }

  private getOrCreateReconciledSet(seriesKey: string): Set<number> {
    let set = this.reconciledTimes.get(seriesKey);
    if (!set) {
      set = new Set<number>();
      this.reconciledTimes.set(seriesKey, set);
    }
    return set;
  }

  private trimReconciledSet(set: Set<number>): void {
    if (set.size <= this.maxFinalizedPerSeries) {
      return;
    }
    const sorted = Array.from(set).sort((a, b) => a - b);
    const excess = sorted.length - this.maxFinalizedPerSeries;
    for (let i = 0; i < excess; i += 1) {
      set.delete(sorted[i]);
    }
  }

  private finalizeBar(seriesKey: string, state: ActiveCandleState): AggregatedCandleUpdate {
    state.isClosed = true;
    const candle = toOhlcCandle(state);
    const map = this.getOrCreateFinalizedMap(seriesKey);
    map.set(candle.time, candle);
    this.trimFinalizedMap(map);
    return {
      symbol: state.symbol,
      timeframe: state.timeframe,
      candle,
      isNewBar: false,
      isClosed: true,
    };
  }

  private getOrCreateFinalizedMap(seriesKey: string): Map<number, OhlcCandle> {
    let map = this.finalizedBars.get(seriesKey);
    if (!map) {
      map = new Map<number, OhlcCandle>();
      this.finalizedBars.set(seriesKey, map);
    }
    return map;
  }

  private trimFinalizedMap(map: Map<number, OhlcCandle>): void {
    if (map.size <= this.maxFinalizedPerSeries) {
      return;
    }
    const keys = Array.from(map.keys()).sort((a, b) => a - b);
    const excess = keys.length - this.maxFinalizedPerSeries;
    for (let i = 0; i < excess; i += 1) {
      map.delete(keys[i]);
    }
  }

  private makeKey(symbol: string, timeframe: Timeframe): string {
    return `${symbol}:${timeframe}`;
  }
}

function compareSingleBar(
  generated: OhlcCandle,
  reference: OhlcCandle,
  tolerance: number,
): BarMismatch[] {
  const diffs: BarMismatch[] = [];
  for (const field of ['open', 'high', 'low', 'close'] as const) {
    const diff = Math.abs(generated[field] - reference[field]);
    if (diff > tolerance) {
      diffs.push({
        time: reference.time,
        field,
        generated: generated[field],
        reference: reference[field],
        diff,
      });
    }
  }
  if (generated.volume !== reference.volume) {
    diffs.push({
      time: reference.time,
      field: 'volume',
      generated: generated.volume,
      reference: reference.volume,
      diff: Math.abs(generated.volume - reference.volume),
    });
  }
  return diffs;
}
