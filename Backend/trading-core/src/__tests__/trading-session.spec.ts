import { Timeframe } from '@bui-help/shared-types';
import {
  DEFAULT_XAUUSD_SESSION,
  getBucketCloseTimeMsc,
  getBucketOpenTimeMsc,
  isMarketOpen,
} from '../trading-session';

describe('trading-session', () => {
  it('aligns D1 candles to broker server midnight (Etc/GMT-2 = UTC+2)', () => {
    // 2026-12-28 01:00 UTC == 03:00 broker time => same day starting 2026-12-27 22:00 UTC
    const t = Date.UTC(2026, 11, 28, 1, 0, 0);
    const open = getBucketOpenTimeMsc(t, Timeframe.D1, DEFAULT_XAUUSD_SESSION);
    expect(new Date(open).toISOString()).toBe('2026-12-27T22:00:00.000Z');
    const close = getBucketCloseTimeMsc(open, Timeframe.D1, DEFAULT_XAUUSD_SESSION);
    expect(new Date(close).toISOString()).toBe('2026-12-28T22:00:00.000Z');
  });

  it('handles DST transition days accurately with Europe/Athens', () => {
    const dstSession = { ...DEFAULT_XAUUSD_SESSION, timezone: 'Europe/Athens' };
    // Spring forward Sunday 2026-03-29 (EET UTC+2 -> EEST UTC+3 => 23-hour day)
    const before = Date.UTC(2026, 2, 29, 12, 0, 0);
    const open = getBucketOpenTimeMsc(before, Timeframe.D1, dstSession);
    const close = getBucketCloseTimeMsc(open, Timeframe.D1, dstSession);
    expect(new Date(open).toISOString()).toBe('2026-03-28T22:00:00.000Z');
    expect(new Date(close).toISOString()).toBe('2026-03-29T21:00:00.000Z');
    expect((close - open) / 3600000).toBe(23);
  });

  it('identifies weekly close, daily break, and open market sessions', () => {
    expect(isMarketOpen(Date.UTC(2026, 11, 28, 10, 0), DEFAULT_XAUUSD_SESSION)).toBe(true); // Mon
    expect(isMarketOpen(Date.UTC(2026, 11, 26, 12, 0), DEFAULT_XAUUSD_SESSION)).toBe(false); // Sat
    expect(isMarketOpen(Date.UTC(2026, 11, 25, 22, 30), DEFAULT_XAUUSD_SESSION)).toBe(false); // Fri after close
    expect(isMarketOpen(Date.UTC(2026, 11, 27, 21, 59), DEFAULT_XAUUSD_SESSION)).toBe(false); // Sun before open
    expect(isMarketOpen(Date.UTC(2026, 11, 27, 23, 0), DEFAULT_XAUUSD_SESSION)).toBe(true); // Sun after open & break
    expect(isMarketOpen(Date.UTC(2026, 11, 28, 22, 15), DEFAULT_XAUUSD_SESSION)).toBe(false); // Daily break
    expect(isMarketOpen(Date.UTC(2026, 11, 26, 12, 0), DEFAULT_XAUUSD_SESSION, true)).toBe(true); // Mock override
  });
});
