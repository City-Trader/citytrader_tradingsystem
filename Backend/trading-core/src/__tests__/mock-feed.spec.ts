import { MarketDataProviderType, Timeframe } from '@bui-help/shared-types';
import { DeterministicMockGenerator } from '../mock-feed';
import { DEFAULT_XAUUSD_SESSION } from '../trading-session';

describe('DeterministicMockGenerator', () => {
  it('generates sorted unique oldest-first candles anchored to basePrice', () => {
    const gen = new DeterministicMockGenerator(
      {
        symbol: 'XAUUSD',
        basePrice: 3635.99,
        spread: 0.3,
        digits: 2,
        session: DEFAULT_XAUUSD_SESSION,
      },
      20261228,
      false,
    );
    const nowMsc = Date.UTC(2026, 11, 28, 12, 3, 20);
    const bars = gen.generateHistoricalCandles(Timeframe.M5, 500, nowMsc);

    expect(bars).toHaveLength(500);
    for (let i = 1; i < bars.length; i += 1) {
      expect(bars[i].time).toBeGreaterThan(bars[i - 1].time);
    }
    for (const bar of bars) {
      expect(bar.high).toBeGreaterThanOrEqual(Math.max(bar.open, bar.close));
      expect(bar.low).toBeLessThanOrEqual(Math.min(bar.open, bar.close));
    }
    expect(bars[bars.length - 1].close).toBe(3635.99);
    expect(bars[bars.length - 1].isClosed).toBe(false);
    expect(bars[bars.length - 2].isClosed).toBe(true);

    const tick = gen.nextTick(nowMsc + 500);
    expect(tick.source).toBe(MarketDataProviderType.MOCK);
    expect(Number(tick.ask)).toBeGreaterThanOrEqual(Number(tick.bid));
  });
});
