import { DataQualityStatus, KeyLevelType, OhlcCandle, TradingSessionConfig } from '@bui-help/shared-types';
import { computeKeyLevels } from '../key-levels';

const EUROPE_ATHENS_SESSION: TradingSessionConfig = {
  timezone: 'Europe/Athens', // UTC+2 winter, UTC+3 summer (DST-aware)
  dailyRolloverHour: 0,
  weeklyCloseDayUtc: 5,
  weeklyCloseHourUtc: 22,
  weeklyOpenDayUtc: 0,
  weeklyOpenHourUtc: 22,
};

function bar(isoUtc: string, open: number, high: number, low: number, close: number, isClosed = true): OhlcCandle {
  return {
    time: Math.floor(Date.parse(isoUtc) / 1000),
    open,
    high,
    low,
    close,
    volume: 100,
    isClosed,
  };
}

describe('computeKeyLevels', () => {
  it('computes PDH, PDL, MLP, Daily Open, Current Day H/L, and PWH/PWL using broker timezone boundaries', () => {
    // Winter UTC+2: broker day 2026-01-13 starts 2026-01-12T22:00:00Z, ends 2026-01-13T22:00:00Z.
    const candles: OhlcCandle[] = [
      // Previous week (Fri Jan 9 broker day)
      bar('2026-01-09T01:00:00Z', 3500, 3550, 3490, 3520),
      // Previous completed day (Mon Jan 12 broker day: starts Sun Jan 11 22:00Z)
      bar('2026-01-12T00:00:00Z', 3600, 3650, 3590, 3620),
      bar('2026-01-12T10:00:00Z', 3620, 3640, 3610, 3630),
      // Current day (Tue Jan 13 broker day: starts Mon Jan 12 22:00Z)
      bar('2026-01-12T22:30:00Z', 3632, 3648, 3622, 3640, false),
    ];

    const res = computeKeyLevels({
      candles,
      digits: 2,
      session: EUROPE_ATHENS_SESSION,
      referenceTimeMsc: Date.parse('2026-01-13T08:00:00Z'),
      configuredSessions: [{ name: 'ASIAN', startHourUtc: 22, endHourUtc: 6 }],
    });

    expect(res.dataStatus).toBe(DataQualityStatus.COMPLETE);
    expect(res.previousSession).toMatchObject({
      sessionId: '2026-01-12',
      high: 3650,
      low: 3590,
      midLevel: 3620,
      candleCount: 2,
    });
    expect(res.currentSession).toMatchObject({
      sessionId: '2026-01-13',
      open: 3632,
      high: 3648,
      low: 3622,
    });
    expect(res.previousWeek).toMatchObject({
      high: 3550,
      low: 3490,
    });
    expect(res.levels.find((l) => l.type === KeyLevelType.MLP)?.price).toBe(3620);
    expect(res.levels.find((l) => l.type === KeyLevelType.SESSION_HIGH)?.label).toBe('ASIAN Session High');
  });

  it('skips empty weekend/holiday sessions and handles DST transition day accurately', () => {
    // 2026-03-29 Europe/Athens switches from UTC+2 to UTC+3 (23h day).
    const candles: OhlcCandle[] = [
      bar('2026-03-27T10:00:00Z', 3600, 3660, 3580, 3620), // Friday before weekend
      // Sat/Sun empty (weekend closure)
      bar('2026-03-30T01:00:00Z', 3625, 3635, 3615, 3630, false), // Monday after DST shift (broker day starts 2026-03-29T21:00Z)
    ];

    const res = computeKeyLevels({
      candles,
      digits: 2,
      session: EUROPE_ATHENS_SESSION,
      referenceTimeMsc: Date.parse('2026-03-30T04:00:00Z'),
    });

    expect(res.dataStatus).toBe(DataQualityStatus.COMPLETE);
    expect(res.previousSession?.sessionId).toBe('2026-03-27');
    expect(res.previousSession?.high).toBe(3660);
    expect(res.previousSession?.low).toBe(3580);
    expect(res.previousSession?.midLevel).toBe(3620);
    expect(res.currentSession?.startUtc).toBe('2026-03-29T21:00:00.000Z');
  });

  it('returns INCOMPLETE / UNAVAILABLE instead of fabricating levels when data is missing', () => {
    const empty = computeKeyLevels({
      candles: [],
      digits: 2,
      session: EUROPE_ATHENS_SESSION,
      referenceTimeMsc: Date.parse('2026-01-13T08:00:00Z'),
    });
    expect(empty.dataStatus).toBe(DataQualityStatus.UNAVAILABLE);
    expect(empty.previousSession).toBeNull();
    expect(empty.levels).toHaveLength(0);

    const incomplete = computeKeyLevels({
      candles: [bar('2026-01-12T10:00:00Z', 3600, 3620, 3590, 3610)],
      digits: 2,
      session: EUROPE_ATHENS_SESSION,
      referenceTimeMsc: Date.parse('2026-01-13T08:00:00Z'),
      minPreviousSessionBars: 5,
    });
    expect(incomplete.dataStatus).toBe(DataQualityStatus.INCOMPLETE);
    expect(incomplete.previousSession).toBeNull();
    expect(incomplete.levels.find((l) => l.type === KeyLevelType.PDH)).toBeUndefined();
  });
});
