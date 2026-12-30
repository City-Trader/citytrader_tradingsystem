import type { GoldFrame } from '@/lib/constants';
import type { CandleView } from '@/types/domain';

export type DisplayTimeframe =
  | 'M1'
  | 'M2'
  | 'M3'
  | 'M5'
  | 'M10'
  | 'M15'
  | 'M30'
  | 'M45'
  | 'H1'
  | 'H2'
  | 'H3'
  | 'H4'
  | 'D1'
  | 'W1'
  | 'MN1'
  | 'MN3'
  | 'MN6'
  | 'MN12';

export type TimeframeGroup = 'MINUTES' | 'HOURS' | 'DAYS';

export interface DisplayTimeframeMeta {
  id: DisplayTimeframe;
  label: string;
  group: TimeframeGroup;
  baseFrame: GoldFrame;
  derived: boolean;
  /** Fixed bucket width in seconds for intraday aggregations; omitted for calendar buckets. */
  bucketSec?: number;
}

export const DISPLAY_TIMEFRAMES: readonly DisplayTimeframe[] = [
  'M1',
  'M2',
  'M3',
  'M5',
  'M10',
  'M15',
  'M30',
  'M45',
  'H1',
  'H2',
  'H3',
  'H4',
  'D1',
  'W1',
  'MN1',
  'MN3',
  'MN6',
  'MN12',
] as const;

export const DISPLAY_FRAME_META: Record<DisplayTimeframe, DisplayTimeframeMeta> = {
  M1: { id: 'M1', label: '1m', group: 'MINUTES', baseFrame: 'M1', derived: false },
  M2: { id: 'M2', label: '2m', group: 'MINUTES', baseFrame: 'M1', derived: true, bucketSec: 120 },
  M3: { id: 'M3', label: '3m', group: 'MINUTES', baseFrame: 'M1', derived: true, bucketSec: 180 },
  M5: { id: 'M5', label: '5m', group: 'MINUTES', baseFrame: 'M5', derived: false },
  M10: { id: 'M10', label: '10m', group: 'MINUTES', baseFrame: 'M5', derived: true, bucketSec: 600 },
  M15: { id: 'M15', label: '15m', group: 'MINUTES', baseFrame: 'M15', derived: false },
  M30: { id: 'M30', label: '30m', group: 'MINUTES', baseFrame: 'M30', derived: false },
  M45: { id: 'M45', label: '45m', group: 'MINUTES', baseFrame: 'M15', derived: true, bucketSec: 2700 },
  H1: { id: 'H1', label: '1h', group: 'HOURS', baseFrame: 'H1', derived: false },
  H2: { id: 'H2', label: '2h', group: 'HOURS', baseFrame: 'H1', derived: true, bucketSec: 7200 },
  H3: { id: 'H3', label: '3h', group: 'HOURS', baseFrame: 'H1', derived: true, bucketSec: 10800 },
  H4: { id: 'H4', label: '4h', group: 'HOURS', baseFrame: 'H4', derived: false },
  D1: { id: 'D1', label: '1D', group: 'DAYS', baseFrame: 'D1', derived: false },
  W1: { id: 'W1', label: '1W', group: 'DAYS', baseFrame: 'D1', derived: true },
  MN1: { id: 'MN1', label: '1M', group: 'DAYS', baseFrame: 'D1', derived: true },
  MN3: { id: 'MN3', label: '3M', group: 'DAYS', baseFrame: 'D1', derived: true },
  MN6: { id: 'MN6', label: '6M', group: 'DAYS', baseFrame: 'D1', derived: true },
  MN12: { id: 'MN12', label: '12M', group: 'DAYS', baseFrame: 'D1', derived: true },
};

export const TIMEFRAME_GROUPS: ReadonlyArray<{
  id: TimeframeGroup;
  label: string;
  frames: readonly DisplayTimeframe[];
}> = [
  { id: 'MINUTES', label: 'Minutes', frames: ['M1', 'M2', 'M3', 'M5', 'M10', 'M15', 'M30', 'M45'] },
  { id: 'HOURS', label: 'Hours', frames: ['H1', 'H2', 'H3', 'H4'] },
  { id: 'DAYS', label: 'Days', frames: ['D1', 'W1', 'MN1', 'MN3', 'MN6', 'MN12'] },
];

export function getBucketStartUtc(timeSec: number, tf: DisplayTimeframe): number {
  const meta = DISPLAY_FRAME_META[tf];
  if (meta.bucketSec) {
    return Math.floor(timeSec / meta.bucketSec) * meta.bucketSec;
  }

  const d = new Date(timeSec * 1000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth(); // 0..11

  if (tf === 'W1') {
    const day = d.getUTCDay(); // 0=Sun..6=Sat
    const offsetDays = (day + 6) % 7; // Monday start
    return Math.floor(Date.UTC(year, month, d.getUTCDate() - offsetDays) / 1000);
  }
  if (tf === 'MN1') {
    return Math.floor(Date.UTC(year, month, 1) / 1000);
  }
  if (tf === 'MN3') {
    return Math.floor(Date.UTC(year, Math.floor(month / 3) * 3, 1) / 1000);
  }
  if (tf === 'MN6') {
    return Math.floor(Date.UTC(year, month < 6 ? 0 : 6, 1) / 1000);
  }
  if (tf === 'MN12') {
    return Math.floor(Date.UTC(year, 0, 1) / 1000);
  }
  return timeSec;
}

/**
 * Pure UTC-aligned OHLCV aggregation strictly from real broker candles.
 * Never fabricates missing prices or bars.
 */
export function aggregateCandlesForTimeframe(
  candles: CandleView[],
  tf: DisplayTimeframe,
): CandleView[] {
  const meta = DISPLAY_FRAME_META[tf];
  if (!meta.derived || candles.length === 0) return candles;

  const out: CandleView[] = [];
  for (const c of candles) {
    const bucket = getBucketStartUtc(c.time, tf);
    const prev = out[out.length - 1];
    if (prev && prev.time === bucket) {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += c.volume;
      prev.isClosed = prev.isClosed && c.isClosed;
      if (c.isIncomplete) prev.isIncomplete = true;
    } else {
      out.push({
        time: bucket,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
        isClosed: c.isClosed,
        isIncomplete: c.isIncomplete,
        isSeededFromHistory: c.isSeededFromHistory,
        isReconciled: c.isReconciled,
      });
    }
  }
  return out;
}
