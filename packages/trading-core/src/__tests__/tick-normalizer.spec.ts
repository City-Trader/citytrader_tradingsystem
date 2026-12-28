import { MarketDataProviderType, MarketStatus } from '@bui-help/shared-types';
import { TickNormalizer } from '../tick-normalizer';
import { DEFAULT_XAUUSD_SESSION } from '../trading-session';

describe('TickNormalizer', () => {
  const openTime = Date.UTC(2026, 11, 28, 10, 0, 0);

  it('accepts valid quote and calculates decimal-exact spread', () => {
    const normalizer = new TickNormalizer({ defaultSession: DEFAULT_XAUUSD_SESSION });
    const res = normalizer.normalize({
      symbol: 'xauusd',
      bid: 3635.99,
      ask: 3636.29,
      time_msc: openTime,
      source: MarketDataProviderType.MOCK,
      digits: 2,
      receivedAtMsc: openTime + 15,
    });
    expect(res.accepted).toBe(true);
    if (res.accepted) {
      expect(res.tick.quote).toEqual({
        symbol: 'XAUUSD',
        bid: 3635.99,
        ask: 3636.29,
        spread: 0.3, // no 0.29999999999972715 floating point artifact!
        time_msc: openTime,
        source: MarketDataProviderType.MOCK,
        marketStatus: MarketStatus.OPEN,
      });
      expect(res.tick.latencyMs).toBe(15);
    }
  });

  it('rejects crossed markets, duplicate ticks, and stale out-of-order ticks', () => {
    const normalizer = new TickNormalizer({
      defaultSession: DEFAULT_XAUUSD_SESSION,
      outOfOrderWindowMs: 2000,
    });

    const crossed = normalizer.normalize({
      symbol: 'XAUUSD',
      bid: 3637.0,
      ask: 3636.5,
      time_msc: openTime,
      source: MarketDataProviderType.MOCK,
      digits: 2,
    });
    expect(crossed).toEqual(expect.objectContaining({ accepted: false, reason: 'CROSSED_MARKET' }));

    const first = normalizer.normalize({
      symbol: 'XAUUSD',
      bid: 3636.0,
      ask: 3636.3,
      time_msc: openTime + 5000,
      source: MarketDataProviderType.MOCK,
      digits: 2,
    });
    expect(first.accepted).toBe(true);

    const dup = normalizer.normalize({
      symbol: 'XAUUSD',
      bid: 3636.0,
      ask: 3636.3,
      time_msc: openTime + 5000,
      source: MarketDataProviderType.MOCK,
      digits: 2,
    });
    expect(dup).toEqual(expect.objectContaining({ accepted: false, reason: 'DUPLICATE_TICK' }));

    const tooOld = normalizer.normalize({
      symbol: 'XAUUSD',
      bid: 3635.8,
      ask: 3636.1,
      time_msc: openTime + 1000, // 4000ms lag > 2000ms limit
      source: MarketDataProviderType.MOCK,
      digits: 2,
    });
    expect(tooOld).toEqual(
      expect.objectContaining({ accepted: false, reason: 'OUT_OF_ORDER_TOO_OLD' }),
    );

    const stats = normalizer.getStats();
    expect(stats.acceptedTicks).toBe(1);
    expect(stats.duplicateTicks).toBe(1);
    expect(stats.droppedOutOfOrderTicks).toBe(1);
    expect(stats.invalidTicks).toBe(1);
  });
});
