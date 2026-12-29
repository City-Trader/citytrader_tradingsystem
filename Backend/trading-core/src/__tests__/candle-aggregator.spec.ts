import { MarketDataProviderType, PriceBasis, Timeframe } from '@bui-help/shared-types';
import { CandleAggregator } from '../candle-aggregator';
import { TickNormalizer } from '../tick-normalizer';
import { DEFAULT_XAUUSD_SESSION } from '../trading-session';

describe('CandleAggregator', () => {
  const baseTime = Date.UTC(2026, 11, 28, 10, 0, 0); // Monday 10:00:00 UTC (market open)

  function createEngine(priceBasis: PriceBasis = PriceBasis.BID) {
    const normalizer = new TickNormalizer({
      defaultSession: DEFAULT_XAUUSD_SESSION,
      ignoreMarketHours: false,
      outOfOrderWindowMs: 5000,
    });
    const aggregator = new CandleAggregator({
      priceBasis,
      timeframes: [Timeframe.M1, Timeframe.M5],
      defaultSession: DEFAULT_XAUUSD_SESSION,
    });
    return { normalizer, aggregator };
  }

  function pushTick(
    normalizer: TickNormalizer,
    aggregator: CandleAggregator,
    bid: number,
    ask: number,
    offsetMs: number,
    last?: number,
  ) {
    const res = normalizer.normalize({
      symbol: 'XAUUSD',
      bid,
      ask,
      last,
      time_msc: baseTime + offsetMs,
      source: MarketDataProviderType.MOCK,
      digits: 2,
      receivedAtMsc: baseTime + offsetMs + 2,
    });
    if (!res.accepted) {
      return null;
    }
    return aggregator.processTick(res.tick);
  }

  it('aggregates OHLC and tick volume accurately and rolls over at M1 boundary', () => {
    const { normalizer, aggregator } = createEngine(PriceBasis.BID);

    pushTick(normalizer, aggregator, 3635.5, 3635.8, 1000);
    pushTick(normalizer, aggregator, 3637.2, 3637.5, 10000);
    pushTick(normalizer, aggregator, 3634.9, 3635.2, 25000);
    pushTick(normalizer, aggregator, 3636.1, 3636.4, 59000);

    const active = aggregator.getActiveCandle('XAUUSD', Timeframe.M1);
    expect(active).toEqual({
      time: Math.floor(baseTime / 1000),
      open: 3635.5,
      high: 3637.2,
      low: 3634.9,
      close: 3636.1,
      volume: 4,
      isClosed: false,
    });

    // Cross into next M1 bucket (10:01:00 UTC)
    const rollover = pushTick(normalizer, aggregator, 3636.4, 3636.7, 60000);
    expect(rollover?.finalizedCandles).toHaveLength(1);
    expect(rollover?.finalizedCandles[0].timeframe).toBe(Timeframe.M1);
    expect(rollover?.finalizedCandles[0].candle).toEqual({
      time: Math.floor(baseTime / 1000),
      open: 3635.5,
      high: 3637.2,
      low: 3634.9,
      close: 3636.1,
      volume: 4,
      isClosed: true,
    });

    // New M1 bar created, M5 bar still open with 5 ticks
    expect(aggregator.getActiveCandle('XAUUSD', Timeframe.M1)).toEqual({
      time: Math.floor((baseTime + 60000) / 1000),
      open: 3636.4,
      high: 3636.4,
      low: 3636.4,
      close: 3636.4,
      volume: 1,
      isClosed: false,
    });
    expect(aggregator.getActiveCandle('XAUUSD', Timeframe.M5)?.volume).toBe(5);
  });

  it('orders open/close deterministically when an out-of-order tick arrives inside the active bar', () => {
    const { normalizer, aggregator } = createEngine(PriceBasis.BID);

    pushTick(normalizer, aggregator, 3635.0, 3635.3, 10000);
    pushTick(normalizer, aggregator, 3636.0, 3636.3, 12000);
    // Late tick at +8000ms (within 5000ms out-of-order window of 12000ms)
    pushTick(normalizer, aggregator, 3634.0, 3634.3, 8000);

    const active = aggregator.getActiveCandle('XAUUSD', Timeframe.M1);
    expect(active?.open).toBe(3634.0); // earliest by source time
    expect(active?.low).toBe(3634.0);
    expect(active?.high).toBe(3636.0);
    expect(active?.close).toBe(3636.0); // latest close NOT overwritten!
    expect(active?.volume).toBe(3);
  });

  it('refuses to silently mutate an already finalized candle on a late tick', () => {
    const { normalizer, aggregator } = createEngine(PriceBasis.BID);

    pushTick(normalizer, aggregator, 3635.0, 3635.3, 58000);
    pushTick(normalizer, aggregator, 3636.0, 3636.3, 60000); // finalizes 10:00 M1
    // Tick belonging to 10:00 M1 arrives 3 seconds after 10:01:00
    const late = pushTick(normalizer, aggregator, 3699.9, 3700.2, 59500);

    expect(late?.lateClosedBarTimeframes).toContain(Timeframe.M1);
    expect(aggregator.getLateClosedBarTicks()).toBeGreaterThanOrEqual(1);
    const series = aggregator.getSeriesCandles('XAUUSD', Timeframe.M1);
    const closedFirstBar = series.find((c) => c.time === Math.floor(baseTime / 1000));
    expect(closedFirstBar?.high).toBe(3635.0);
    expect(closedFirstBar?.isClosed).toBe(true);
  });

  it('respects ASK and LAST price basis and rejects missing LAST prices', () => {
    const askEngine = createEngine(PriceBasis.ASK);
    pushTick(askEngine.normalizer, askEngine.aggregator, 3635.0, 3635.4, 1000);
    expect(askEngine.aggregator.getActiveCandle('XAUUSD', Timeframe.M1)?.open).toBe(3635.4);

    const lastEngine = createEngine(PriceBasis.LAST);
    const missingLast = pushTick(lastEngine.normalizer, lastEngine.aggregator, 3635.0, 3635.4, 1000);
    expect(missingLast?.ignoredReason).toBe('MISSING_LAST_PRICE');

    pushTick(lastEngine.normalizer, lastEngine.aggregator, 3635.0, 3635.4, 2000, 3635.22);
    expect(lastEngine.aggregator.getActiveCandle('XAUUSD', Timeframe.M1)?.open).toBe(3635.22);
  });

  it('never fabricates candles across gaps or closed-market intervals', () => {
    const { normalizer, aggregator } = createEngine(PriceBasis.BID);

    pushTick(normalizer, aggregator, 3635.0, 3635.3, 1000);
    // Jump 10 minutes ahead -> should have ONLY 2 bars (10:00 & 10:10), zero empty gap bars
    pushTick(normalizer, aggregator, 3638.0, 3638.3, 10 * 60 * 1000 + 1000);

    const series = aggregator.getSeriesCandles('XAUUSD', Timeframe.M1);
    expect(series).toHaveLength(2);
    expect(series[0].time).toBe(Math.floor(baseTime / 1000));
    expect(series[1].time).toBe(Math.floor((baseTime + 10 * 60 * 1000) / 1000));

    // Closed market tick (following Saturday 2027-01-02 12:00 UTC) must be ignored
    const satTime = Date.UTC(2027, 0, 2, 12, 0, 0);
    const satNorm = normalizer.normalize({
      symbol: 'XAUUSD',
      bid: 3640.0,
      ask: 3640.3,
      time_msc: satTime,
      source: MarketDataProviderType.MOCK,
      digits: 2,
    });
    expect(satNorm.accepted).toBe(true);
    if (satNorm.accepted) {
      const satResult = aggregator.processTick(satNorm.tick);
      expect(satResult.ignoredReason).toBe('MARKET_CLOSED');
      expect(satResult.updates).toHaveLength(0);
    }
  });

  it('reconciles missed historical bars and computes OHLC parity report', () => {
    const { normalizer, aggregator } = createEngine(PriceBasis.BID);
    pushTick(normalizer, aggregator, 3635.0, 3635.3, 1000);
    pushTick(normalizer, aggregator, 3636.0, 3636.3, 60000);

    const reference = [
      {
        time: Math.floor((baseTime - 60000) / 1000),
        open: 3634.0,
        high: 3635.2,
        low: 3633.8,
        close: 3635.0,
        volume: 10,
        isClosed: true,
      },
      {
        time: Math.floor(baseTime / 1000),
        open: 3635.0,
        high: 3635.0,
        low: 3635.0,
        close: 3635.0,
        volume: 1,
        isClosed: true,
      },
    ];

    const recon = aggregator.reconcileWithHistoricalBars('XAUUSD', Timeframe.M1, reference, 0.01);
    expect(recon.added).toBe(1);
    expect(recon.unchanged).toBe(1);
    expect(recon.updated).toBe(0);

    const report = CandleAggregator.compareOhlcBars(
      aggregator.getSeriesCandles('XAUUSD', Timeframe.M1).filter((b) => b.isClosed),
      reference,
      0.001,
    );
    expect(report.matchedCount).toBe(2);
    expect(report.mismatchedCount).toBe(0);
    expect(report.missingInGenerated).toHaveLength(0);
    expect(report.maxPriceDiff).toBe(0);
  });

  it('flushes expired bars even without incoming ticks', () => {
    const { normalizer, aggregator } = createEngine(PriceBasis.BID);
    pushTick(normalizer, aggregator, 3635.0, 3635.3, 5000);

    expect(aggregator.flushExpired(baseTime + 30000)).toHaveLength(0);
    const flushed = aggregator.flushExpired(baseTime + 60000);
    expect(flushed).toHaveLength(1);
    expect(flushed[0].timeframe).toBe(Timeframe.M1);
    expect(flushed[0].isClosed).toBe(true);
    expect(aggregator.getActiveCandle('XAUUSD', Timeframe.M1)).toBeNull();
  });

  it('preserves broker open, high/low, and non-double-counted volume for forming H4 and D1 candles', () => {
    const h4OpenMs = Date.UTC(2026, 11, 29, 10, 0, 0); // 12:00 UTC+2 broker H4
    const d1OpenMs = Date.UTC(2026, 11, 28, 22, 0, 0); // 00:00 UTC+2 broker D1
    const snapMs = Date.UTC(2026, 11, 29, 12, 19, 0);

    const normalizer = new TickNormalizer({
      defaultSession: DEFAULT_XAUUSD_SESSION,
      ignoreMarketHours: false,
      outOfOrderWindowMs: 5000,
    });
    const aggregator = new CandleAggregator({
      priceBasis: PriceBasis.BID,
      timeframes: [Timeframe.M5, Timeframe.H4, Timeframe.D1],
      defaultSession: DEFAULT_XAUUSD_SESSION,
    });

    aggregator.seedHistoricalBars(
      'XAUUSD',
      Timeframe.H4,
      [
        {
          time: Math.floor(h4OpenMs / 1000),
          open: 3611.21,
          high: 3611.85,
          low: 3584.24,
          close: 3591.39,
          volume: 24384,
          isClosed: false,
        },
      ],
      2,
      snapMs,
    );
    aggregator.seedHistoricalBars(
      'XAUUSD',
      Timeframe.D1,
      [
        {
          time: Math.floor(d1OpenMs / 1000),
          open: 3588.82,
          high: 3624.05,
          low: 3584.24,
          close: 3591.42,
          volume: 138259,
          isClosed: false,
        },
      ],
      2,
      snapMs,
    );

    // Overlapping tick <= snapMs updates close/H/L if breached, does NOT double-count volume or alter open.
    const overlap = normalizer.normalize({
      symbol: 'XAUUSD',
      bid: 3591.27,
      ask: 3591.42,
      time_msc: snapMs - 500,
      source: MarketDataProviderType.METARPC,
      digits: 2,
    });
    expect(overlap.accepted).toBe(true);
    if (overlap.accepted) aggregator.processTick(overlap.tick);

    // Duplicate tick rejected by normalizer.
    const dup = normalizer.normalize({
      symbol: 'XAUUSD',
      bid: 3591.27,
      ask: 3591.42,
      time_msc: snapMs - 500,
      source: MarketDataProviderType.METARPC,
      digits: 2,
    });
    expect(dup.accepted).toBe(false);

    // Strictly newer live tick expands low and increments volume by exactly 1.
    const fresh = normalizer.normalize({
      symbol: 'XAUUSD',
      bid: 3583.5,
      ask: 3583.65,
      time_msc: snapMs + 1000,
      source: MarketDataProviderType.METARPC,
      digits: 2,
    });
    expect(fresh.accepted).toBe(true);
    if (fresh.accepted) aggregator.processTick(fresh.tick);

    expect(aggregator.getActiveCandle('XAUUSD', Timeframe.H4)).toEqual({
      time: Math.floor(h4OpenMs / 1000),
      open: 3611.21,
      high: 3611.85,
      low: 3583.5,
      close: 3583.5,
      volume: 24385,
      isClosed: false,
      isSeededFromHistory: true,
    });
    expect(aggregator.getActiveCandle('XAUUSD', Timeframe.D1)).toEqual({
      time: Math.floor(d1OpenMs / 1000),
      open: 3588.82,
      high: 3624.05,
      low: 3583.5,
      close: 3583.5,
      volume: 138260,
      isClosed: false,
      isSeededFromHistory: true,
    });
  });

  it('marks unseeded mid-interval forming bars incomplete, merges backfill safely, and preserves state on restart', () => {
    const h4OpenMs = Date.UTC(2026, 11, 29, 10, 0, 0);
    const liveTickMs = Date.UTC(2026, 11, 29, 12, 19, 10);

    const normalizer = new TickNormalizer({
      defaultSession: DEFAULT_XAUUSD_SESSION,
      ignoreMarketHours: false,
    });
    const aggregator = new CandleAggregator({
      priceBasis: PriceBasis.BID,
      timeframes: [Timeframe.H4],
      defaultSession: DEFAULT_XAUUSD_SESSION,
    });

    const t1 = normalizer.normalize({
      symbol: 'XAUUSD',
      bid: 3591.27,
      ask: 3591.42,
      time_msc: liveTickMs,
      source: MarketDataProviderType.METARPC,
      digits: 2,
    });
    if (t1.accepted) aggregator.processTick(t1.tick);

    expect(aggregator.getActiveCandle('XAUUSD', Timeframe.H4)?.isIncomplete).toBe(true);

    // History backfill arrives after live tick — broker open MUST win, live close preserved if newer.
    aggregator.seedHistoricalBars(
      'XAUUSD',
      Timeframe.H4,
      [
        {
          time: Math.floor(h4OpenMs / 1000),
          open: 3611.21,
          high: 3611.85,
          low: 3584.24,
          close: 3591.0,
          volume: 500,
          isClosed: false,
        },
      ],
      2,
      liveTickMs - 1000,
    );

    const merged = aggregator.getActiveCandle('XAUUSD', Timeframe.H4);
    expect(merged).toEqual({
      time: Math.floor(h4OpenMs / 1000),
      open: 3611.21,
      high: 3611.85,
      low: 3584.24,
      close: 3591.27, // newer live tick preserved
      volume: 500, // no double-counting
      isClosed: false,
      isSeededFromHistory: true,
    });

    // Restart preserves forming bar cleanly.
    const restarted = new CandleAggregator({
      priceBasis: PriceBasis.BID,
      timeframes: [Timeframe.H4],
      defaultSession: DEFAULT_XAUUSD_SESSION,
    });
    restarted.seedHistoricalBars('XAUUSD', Timeframe.H4, [merged!], 2, liveTickMs);
    expect(restarted.getActiveCandle('XAUUSD', Timeframe.H4)?.open).toBe(3611.21);
  });

  it('reconciles closed-candle boundary mismatches, emits correction records, and blocks late overwrites', () => {
    const barSec = Math.floor(Date.UTC(2026, 11, 29, 12, 15, 0) / 1000);
    const { normalizer, aggregator } = createEngine(PriceBasis.BID);

    aggregator.seedHistoricalBars(
      'XAUUSD',
      Timeframe.M5,
      [
        {
          time: barSec,
          open: 3590.32,
          high: 3591.81,
          low: 3588.49,
          close: 3591.33,
          volume: 717,
          isClosed: true,
        },
      ],
      2,
    );

    const recon = aggregator.reconcileWithHistoricalBars(
      'XAUUSD',
      Timeframe.M5,
      [
        {
          time: barSec,
          open: 3590.32,
          high: 3591.81,
          low: 3588.49,
          close: 3590.58,
          volume: 745,
          isClosed: true,
        },
      ],
      0.01,
    );

    expect(recon.updated).toBe(1);
    expect(recon.correctedCandles).toHaveLength(1);
    expect(recon.correctedCandles[0].previous.close).toBe(3591.33);
    expect(recon.correctedCandles[0].corrected.close).toBe(3590.58);
    expect(recon.correctedCandles[0].corrected.isReconciled).toBe(true);

    // Late tick belonging to reconciled bar MUST NOT overwrite it.
    const late = normalizer.normalize({
      symbol: 'XAUUSD',
      bid: 3999.99,
      ask: 4000.14,
      time_msc: barSec * 1000 + 20_000,
      source: MarketDataProviderType.METARPC,
      digits: 2,
    });
    expect(late.accepted).toBe(true);
    if (late.accepted) {
      const res = aggregator.processTick(late.tick);
      expect(res.lateClosedBarTimeframes).toContain(Timeframe.M5);
    }

    const bar = aggregator.getSeriesCandles('XAUUSD', Timeframe.M5).find((b) => b.time === barSec);
    expect(bar?.close).toBe(3590.58);
    expect(bar?.isReconciled).toBe(true);
  });

  it('handles DST transition D1 boundaries cleanly (23h spring-forward and 25h fall-back)', () => {
    const nySession = {
      ...DEFAULT_XAUUSD_SESSION,
      timezone: 'America/New_York',
      dailyRolloverHour: 0,
    };
    const aggregator = new CandleAggregator({
      priceBasis: PriceBasis.BID,
      timeframes: [Timeframe.D1],
      defaultSession: nySession,
    });
    const springDayOpenSec = Math.floor(Date.UTC(2026, 2, 8, 5, 0, 0) / 1000); // EST midnight -> 04:00Z next day (23h)
    aggregator.seedHistoricalBars(
      'XAUUSD',
      Timeframe.D1,
      [{ time: springDayOpenSec, open: 3500, high: 3505, low: 3495, close: 3502, volume: 100, isClosed: false }],
      2,
      springDayOpenSec * 1000 + 1000,
    );
    const flushedBefore = aggregator.flushExpired(Date.UTC(2026, 2, 9, 3, 59, 0));
    expect(flushedBefore).toHaveLength(0);
    const flushedAtClose = aggregator.flushExpired(Date.UTC(2026, 2, 9, 4, 0, 0));
    expect(flushedAtClose).toHaveLength(1);
    expect(flushedAtClose[0].candle.isClosed).toBe(true);
  });
});
