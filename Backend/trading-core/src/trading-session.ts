import { MarketStatus, Timeframe, TradingSessionConfig } from '@bui-help/shared-types';

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  [Timeframe.M1]: 60,
  [Timeframe.M5]: 300,
  [Timeframe.M15]: 900,
  [Timeframe.M30]: 1800,
  [Timeframe.H1]: 3600,
  [Timeframe.H4]: 14400,
  [Timeframe.D1]: 86400,
};

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  [Timeframe.M1]: TIMEFRAME_SECONDS[Timeframe.M1] * 1000,
  [Timeframe.M5]: TIMEFRAME_SECONDS[Timeframe.M5] * 1000,
  [Timeframe.M15]: TIMEFRAME_SECONDS[Timeframe.M15] * 1000,
  [Timeframe.M30]: TIMEFRAME_SECONDS[Timeframe.M30] * 1000,
  [Timeframe.H1]: TIMEFRAME_SECONDS[Timeframe.H1] * 1000,
  [Timeframe.H4]: TIMEFRAME_SECONDS[Timeframe.H4] * 1000,
  [Timeframe.D1]: TIMEFRAME_SECONDS[Timeframe.D1] * 1000,
};

export const DEFAULT_XAUUSD_SESSION: TradingSessionConfig = {
  timezone: 'Etc/GMT-2', // Standard UTC+2 broker server baseline (configurable per broker server)
  dailyRolloverHour: 0,
  weeklyCloseDayUtc: 5, // Friday
  weeklyCloseHourUtc: 22,
  weeklyOpenDayUtc: 0, // Sunday
  weeklyOpenHourUtc: 22,
  dailyBreakStartHourUtc: 22,
  dailyBreakEndHourUtc: 23,
  description: 'Default mock XAUUSD session (Sun 22:00 UTC - Fri 22:00 UTC, daily break 22:00-23:00 UTC)',
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function getZonedParts(timeMsc: number, timeZone: string): ZonedDateParts {
  const parts = getFormatter(timeZone).formatToParts(new Date(timeMsc));
  const lookup: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      lookup[part.type] = Number(part.value);
    }
  }
  return {
    year: lookup.year,
    month: lookup.month,
    day: lookup.day,
    hour: lookup.hour === 24 ? 0 : lookup.hour,
    minute: lookup.minute,
    second: lookup.second,
  };
}

/**
 * Computes the UTC offset in milliseconds for an IANA timezone at a specific instant.
 * Positive means timezone is ahead of UTC (e.g. +7200000 for UTC+2).
 */
export function getTimeZoneOffsetMs(timeMsc: number, timeZone: string): number {
  const parts = getZonedParts(timeMsc, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const truncatedMsc = Math.floor(timeMsc / 1000) * 1000;
  return asUtc - truncatedMsc;
}

/**
 * Converts a broker-local calendar date/hour into its exact UTC epoch ms timestamp.
 */
function zonedWallTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): number {
  const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const firstOffset = getTimeZoneOffsetMs(naiveUtc, timeZone);
  const candidate = naiveUtc - firstOffset;
  const secondOffset = getTimeZoneOffsetMs(candidate, timeZone);
  return naiveUtc - secondOffset;
}

/**
 * Determines the broker trading-day start (UTC epoch ms) containing `timeMsc`.
 * Used for D1 candle alignment, H4 alignment, and PDH/PDL/MLP boundaries.
 */
export function getTradingDayStartUtcMs(timeMsc: number, session: TradingSessionConfig): number {
  const local = getZonedParts(timeMsc, session.timezone);
  let dayStart = zonedWallTimeToUtcMs(
    local.year,
    local.month,
    local.day,
    session.dailyRolloverHour,
    0,
    0,
    session.timezone,
  );
  if (timeMsc < dayStart) {
    const prev = getZonedParts(dayStart - 1000, session.timezone);
    dayStart = zonedWallTimeToUtcMs(
      prev.year,
      prev.month,
      prev.day,
      session.dailyRolloverHour,
      0,
      0,
      session.timezone,
    );
  }
  return dayStart;
}

export function getBucketOpenTimeMsc(
  timeMsc: number,
  timeframe: Timeframe,
  session: TradingSessionConfig,
): number {
  if (timeframe === Timeframe.D1) {
    return getTradingDayStartUtcMs(timeMsc, session);
  }
  if (timeframe === Timeframe.H4) {
    const dayStart = getTradingDayStartUtcMs(timeMsc, session);
    const h4Ms = TIMEFRAME_MS[Timeframe.H4];
    const elapsed = timeMsc - dayStart;
    return dayStart + Math.floor(elapsed / h4Ms) * h4Ms;
  }
  const tfMs = TIMEFRAME_MS[timeframe];
  return Math.floor(timeMsc / tfMs) * tfMs;
}

export function getBucketCloseTimeMsc(
  openTimeMsc: number,
  timeframe: Timeframe,
  session: TradingSessionConfig,
): number {
  if (timeframe === Timeframe.D1) {
    // Handles DST transition days (23h / 25h) cleanly by stepping past midnight
    const nextDayProbe = openTimeMsc + 26 * 3600 * 1000;
    const candidate = getTradingDayStartUtcMs(nextDayProbe, session);
    return candidate > openTimeMsc ? candidate : openTimeMsc + TIMEFRAME_MS[Timeframe.D1];
  }
  return openTimeMsc + TIMEFRAME_MS[timeframe];
}

export function isMarketOpen(
  timeMsc: number,
  session: TradingSessionConfig,
  ignoreMarketHours = false,
): boolean {
  if (ignoreMarketHours) {
    return true;
  }
  const d = new Date(timeMsc);
  const day = d.getUTCDay(); // 0=Sun .. 6=Sat
  const hour = d.getUTCHours();

  // Saturday is always closed in standard FX/Metals schedule
  if (day === 6) {
    return false;
  }
  // Friday after weeklyCloseHourUtc
  if (day === session.weeklyCloseDayUtc && hour >= session.weeklyCloseHourUtc) {
    return false;
  }
  // Sunday before weeklyOpenHourUtc
  if (day === session.weeklyOpenDayUtc && hour < session.weeklyOpenHourUtc) {
    return false;
  }
  // Optional daily maintenance break (Mon-Thu)
  if (
    session.dailyBreakStartHourUtc !== undefined &&
    session.dailyBreakEndHourUtc !== undefined &&
    hour >= session.dailyBreakStartHourUtc &&
    hour < session.dailyBreakEndHourUtc
  ) {
    return false;
  }
  return true;
}

export function getMarketStatus(
  timeMsc: number,
  session: TradingSessionConfig,
  ignoreMarketHours = false,
): MarketStatus {
  return isMarketOpen(timeMsc, session, ignoreMarketHours)
    ? MarketStatus.OPEN
    : MarketStatus.CLOSED;
}
