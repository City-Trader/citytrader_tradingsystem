import {
  DataQualityStatus,
  KeyLevelEntryDto,
  KeyLevelType,
  OhlcCandle,
  Timeframe,
  TradingSessionConfig,
} from '@bui-help/shared-types';
import Decimal from 'decimal.js';
import { roundPrice, toDecimal, toPriceNumber } from './decimal';
import {
  getBucketCloseTimeMsc,
  getTradingDayStartUtcMs,
  getZonedParts,
} from './trading-session';

export interface ConfiguredSessionWindow {
  /** e.g. "ASIAN", "LONDON", "NEW_YORK" — supplied explicitly via config, never invented. */
  name: string;
  /** Start hour UTC (0-23 inclusive). */
  startHourUtc: number;
  /** End hour UTC (0-23 exclusive). */
  endHourUtc: number;
}

export interface ComputeKeyLevelsInput {
  candles: readonly OhlcCandle[];
  digits: number;
  session: TradingSessionConfig;
  referenceTimeMsc: number;
  /** Minimum closed bars expected in the previous completed session to mark COMPLETE (default 1 for D1, higher for intraday). */
  minPreviousSessionBars?: number;
  /** Expected total bars in a full session (used only for informational completenessRatio). */
  expectedBarsPerSession?: number;
  /** Optional explicit intraday session windows configured by the operator. */
  configuredSessions?: readonly ConfiguredSessionWindow[];
  /** Only use closed bars when computing completed historical levels (default true). */
  useClosedBarsForPrevious?: boolean;
}

export interface ComputedKeyLevels {
  dataStatus: DataQualityStatus;
  previousSession: {
    sessionId: string;
    startUtc: string;
    endUtc: string;
    high: number;
    low: number;
    midLevel: number;
    candleCount: number;
    completenessRatio: number;
  } | null;
  currentSession: {
    sessionId: string;
    startUtc: string;
    endUtc: string;
    open: number;
    high: number;
    low: number;
    candleCount: number;
  } | null;
  previousWeek: {
    weekId: string;
    startUtc: string;
    endUtc: string;
    high: number;
    low: number;
    candleCount: number;
  } | null;
  configuredSessions: Array<{
    name: string;
    startUtc: string;
    endUtc: string;
    high: number;
    low: number;
    candleCount: number;
  }>;
  levels: KeyLevelEntryDto[];
  warning: string | null;
}

function formatSessionId(startUtcMs: number, timeZone: string): string {
  const p = getZonedParts(startUtcMs, timeZone);
  const mm = String(p.month).padStart(2, '0');
  const dd = String(p.day).padStart(2, '0');
  return `${p.year}-${mm}-${dd}`;
}

/**
 * Computes Monday 00:00 (broker timezone) start for the trading week containing `dayStartUtcMs`.
 * Sunday late evening FX/Metals open (e.g. 22:00 UTC) belongs to the upcoming Monday session.
 */
function getWeekId(dayStartUtcMs: number, timeZone: string): string {
  const d = new Date(dayStartUtcMs);
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const offsetToMonday = dow === 0 ? 1 : 1 - dow;
  const mondayMs = dayStartUtcMs + offsetToMonday * 86_400_000;
  return `W-${formatSessionId(mondayMs, timeZone)}`;
}

function getHighLowOpen(bars: readonly OhlcCandle[]): {
  open: Decimal;
  high: Decimal;
  low: Decimal;
} {
  let high = toDecimal(bars[0].high);
  let low = toDecimal(bars[0].low);
  const open = toDecimal(bars[0].open);
  for (let i = 1; i < bars.length; i++) {
    const h = toDecimal(bars[i].high);
    const l = toDecimal(bars[i].low);
    if (h.gt(high)) high = h;
    if (l.lt(low)) low = l;
  }
  return { open, high, low };
}

/**
 * Pure broker-session-aware Key Level Engine.
 * - Uses BrokerServer timezone & rollover boundaries (DST-safe via `trading-session.ts`).
 * - Handles weekends & holiday gaps naturally by selecting the most recent completed trading session
 *   with actual valid bars (never fabricating levels for closed/empty sessions).
 * - Returns INCOMPLETE / UNAVAILABLE instead of fabricating PDH/PDL/MLP when bars are insufficient.
 */
export function computeKeyLevels(input: ComputeKeyLevelsInput): ComputedKeyLevels {
  const {
    candles,
    digits,
    session,
    referenceTimeMsc,
    minPreviousSessionBars = 1,
    expectedBarsPerSession,
    configuredSessions = [],
    useClosedBarsForPrevious = true,
  } = input;

  if (candles.length === 0) {
    return {
      dataStatus: DataQualityStatus.UNAVAILABLE,
      previousSession: null,
      currentSession: null,
      previousWeek: null,
      configuredSessions: [],
      levels: [],
      warning: 'No historical candles available to compute key levels.',
    };
  }

  const currentDayStartMs = getTradingDayStartUtcMs(referenceTimeMsc, session);
  const currentDayEndMs = getBucketCloseTimeMsc(currentDayStartMs, Timeframe.D1, session);
  const currentSessionId = formatSessionId(currentDayStartMs, session.timezone);

  // Group candles by broker trading-day start (sorted ascending by open time inside each day).
  const byDay = new Map<number, OhlcCandle[]>();
  for (const bar of candles) {
    const openMs = bar.time * 1000;
    const dayStart = getTradingDayStartUtcMs(openMs, session);
    let bucket = byDay.get(dayStart);
    if (!bucket) {
      bucket = [];
      byDay.set(dayStart, bucket);
    }
    bucket.push(bar);
  }
  for (const bucket of byDay.values()) {
    bucket.sort((a, b) => a.time - b.time);
  }

  // Current session bars (may include active open bar for live Current Day High/Low).
  const currentBars = byDay.get(currentDayStartMs) ?? [];
  let currentSession: ComputedKeyLevels['currentSession'] = null;
  if (currentBars.length > 0) {
    const hl = getHighLowOpen(currentBars);
    currentSession = {
      sessionId: currentSessionId,
      startUtc: new Date(currentDayStartMs).toISOString(),
      endUtc: new Date(currentDayEndMs).toISOString(),
      open: toPriceNumber(hl.open, digits),
      high: toPriceNumber(hl.high, digits),
      low: toPriceNumber(hl.low, digits),
      candleCount: currentBars.length,
    };
  }

  // Find the most recent COMPLETED trading day strictly before currentDayStartMs with real bars.
  // This skips empty weekend / holiday sessions automatically.
  const priorDays = Array.from(byDay.keys())
    .filter((d) => d < currentDayStartMs)
    .sort((a, b) => b - a);

  let previousSession: ComputedKeyLevels['previousSession'] = null;
  let warning: string | null = null;
  let dataStatus: DataQualityStatus = DataQualityStatus.UNAVAILABLE;

  for (const dayStart of priorDays) {
    const rawBars = byDay.get(dayStart) ?? [];
    const candidateBars = useClosedBarsForPrevious ? rawBars.filter((b) => b.isClosed) : rawBars;
    if (candidateBars.length === 0) {
      continue;
    }
    const dayEnd = getBucketCloseTimeMsc(dayStart, Timeframe.D1, session);
    const hl = getHighLowOpen(candidateBars);
    const mlpDec = roundPrice(hl.high.plus(hl.low).div(2), digits);
    const expected = expectedBarsPerSession ?? minPreviousSessionBars;
    const ratio = expected > 0 ? Math.min(1, Number((candidateBars.length / expected).toFixed(4))) : 1;

    if (candidateBars.length < minPreviousSessionBars) {
      dataStatus = DataQualityStatus.INCOMPLETE;
      warning = `Previous session (${formatSessionId(dayStart, session.timezone)}) has ${candidateBars.length} bars, below minimum required ${minPreviousSessionBars}. Key levels withheld.`;
      previousSession = null;
      break;
    }

    previousSession = {
      sessionId: formatSessionId(dayStart, session.timezone),
      startUtc: new Date(dayStart).toISOString(),
      endUtc: new Date(dayEnd).toISOString(),
      high: toPriceNumber(hl.high, digits),
      low: toPriceNumber(hl.low, digits),
      midLevel: toPriceNumber(mlpDec, digits),
      candleCount: candidateBars.length,
      completenessRatio: ratio,
    };
    dataStatus =
      expectedBarsPerSession && candidateBars.length < expectedBarsPerSession * 0.5
        ? DataQualityStatus.INCOMPLETE
        : DataQualityStatus.COMPLETE;
    if (dataStatus === DataQualityStatus.INCOMPLETE) {
      warning = `Previous session (${previousSession.sessionId}) is partial (${candidateBars.length}/${expectedBarsPerSession} bars).`;
    }
    break;
  }

  if (!previousSession && !warning) {
    warning = 'No completed previous trading session found in candle history.';
  }

  // Previous completed trading week High/Low (grouped by weekId strictly prior to current weekId).
  const currentWeekId = getWeekId(currentDayStartMs, session.timezone);
  const byWeek = new Map<string, { startMs: number; endMs: number; bars: OhlcCandle[] }>();
  for (const [dayStart, dayBars] of byDay.entries()) {
    const wk = getWeekId(dayStart, session.timezone);
    if (wk === currentWeekId) continue;
    const eligible = useClosedBarsForPrevious ? dayBars.filter((b) => b.isClosed) : dayBars;
    if (eligible.length === 0) continue;
    const dayEnd = getBucketCloseTimeMsc(dayStart, Timeframe.D1, session);
    const existing = byWeek.get(wk);
    if (!existing) {
      byWeek.set(wk, { startMs: dayStart, endMs: dayEnd, bars: [...eligible] });
    } else {
      existing.startMs = Math.min(existing.startMs, dayStart);
      existing.endMs = Math.max(existing.endMs, dayEnd);
      existing.bars.push(...eligible);
    }
  }
  const sortedWeeks = Array.from(byWeek.entries()).sort((a, b) => b[1].startMs - a[1].startMs);
  let previousWeek: ComputedKeyLevels['previousWeek'] = null;
  if (sortedWeeks.length > 0) {
    const [weekId, wkData] = sortedWeeks[0];
    if (wkData.endMs <= currentDayStartMs) {
      wkData.bars.sort((a, b) => a.time - b.time);
      const hl = getHighLowOpen(wkData.bars);
      previousWeek = {
        weekId,
        startUtc: new Date(wkData.startMs).toISOString(),
        endUtc: new Date(wkData.endMs).toISOString(),
        high: toPriceNumber(hl.high, digits),
        low: toPriceNumber(hl.low, digits),
        candleCount: wkData.bars.length,
      };
    }
  }

  // Optional explicitly configured intraday session windows for the current session day.
  const computedSessions: ComputedKeyLevels['configuredSessions'] = [];
  for (const win of configuredSessions) {
    const windowBars = currentBars.filter((b) => {
      const h = new Date(b.time * 1000).getUTCHours();
      if (win.startHourUtc <= win.endHourUtc) {
        return h >= win.startHourUtc && h < win.endHourUtc;
      }
      return h >= win.startHourUtc || h < win.endHourUtc;
    });
    if (windowBars.length === 0) continue;
    const hl = getHighLowOpen(windowBars);
    computedSessions.push({
      name: win.name,
      startUtc: new Date(windowBars[0].time * 1000).toISOString(),
      endUtc: new Date(windowBars[windowBars.length - 1].time * 1000).toISOString(),
      high: toPriceNumber(hl.high, digits),
      low: toPriceNumber(hl.low, digits),
      candleCount: windowBars.length,
    });
  }

  const levels: KeyLevelEntryDto[] = [];
  if (previousSession && dataStatus === DataQualityStatus.COMPLETE) {
    levels.push(
      { type: KeyLevelType.PDH, label: 'Previous Day High', price: previousSession.high, sessionId: previousSession.sessionId },
      { type: KeyLevelType.PDL, label: 'Previous Day Low', price: previousSession.low, sessionId: previousSession.sessionId },
      { type: KeyLevelType.MLP, label: 'Previous Day Mid-Level', price: previousSession.midLevel, sessionId: previousSession.sessionId },
    );
  }
  if (currentSession) {
    levels.push(
      { type: KeyLevelType.DAILY_OPEN, label: 'Daily Open', price: currentSession.open, sessionId: currentSession.sessionId },
      { type: KeyLevelType.CURRENT_DAY_HIGH, label: 'Current Day High', price: currentSession.high, sessionId: currentSession.sessionId },
      { type: KeyLevelType.CURRENT_DAY_LOW, label: 'Current Day Low', price: currentSession.low, sessionId: currentSession.sessionId },
    );
  }
  if (previousWeek) {
    levels.push(
      { type: KeyLevelType.PWH, label: 'Previous Week High', price: previousWeek.high, sessionId: previousWeek.weekId },
      { type: KeyLevelType.PWL, label: 'Previous Week Low', price: previousWeek.low, sessionId: previousWeek.weekId },
    );
  }
  for (const s of computedSessions) {
    levels.push(
      { type: KeyLevelType.SESSION_HIGH, label: `${s.name} Session High`, price: s.high, sessionId: s.name },
      { type: KeyLevelType.SESSION_LOW, label: `${s.name} Session Low`, price: s.low, sessionId: s.name },
    );
  }

  return {
    dataStatus,
    previousSession,
    currentSession,
    previousWeek,
    configuredSessions: computedSessions,
    levels,
    warning,
  };
}
