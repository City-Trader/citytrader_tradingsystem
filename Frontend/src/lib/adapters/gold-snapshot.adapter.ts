import { GOLD_SYMBOL, type ConnectionState } from '@/lib/constants';
import { formatPrice } from '@/lib/format';
import type {
  BackendKeyLevelsDto,
  BackendQuoteSnapshotDto,
} from '@/lib/endpoints/market';
import type { CandleView, GoldSnapshotView } from '@/types/domain';

const VALID_CONNECTION_STATES = new Set<ConnectionState>([
  'MOCK',
  'CONNECTING',
  'LIVE',
  'DELAYED',
  'STALE',
  'DISCONNECTED',
  'UNCONFIGURED',
  'MARKET_CLOSED',
]);

/**
 * Normalizes backend connectionState honestly.
 * Never promotes simulated/MOCK data to LIVE.
 */
export function normalizeConnectionState(
  raw: string | null | undefined,
  isSimulated?: boolean,
): ConnectionState {
  if (!raw) return 'UNCONFIGURED';
  const upper = raw.toUpperCase() as ConnectionState;
  if (!VALID_CONNECTION_STATES.has(upper)) return 'UNCONFIGURED';
  if (isSimulated && upper === 'LIVE') return 'MOCK';
  return upper;
}

/**
 * Builds the XAUUSD-only GoldSnapshotView display model.
 * Owner Decision #4: Backend does not supply rolling 24h high/low/change,
 * so high24, low24, change, and markerPercent stay null (UI renders N/A).
 * Never conflates previous-session PDH/PDL with a 24h range.
 */
export function buildGoldSnapshotView(params: {
  quote: BackendQuoteSnapshotDto | null;
  keyLevels: BackendKeyLevelsDto | null;
  digits: number;
}): GoldSnapshotView | null {
  const { quote, keyLevels, digits } = params;

  const safeQuote = quote && quote.symbol.toUpperCase() === GOLD_SYMBOL ? quote : null;
  const safeLevels =
    keyLevels && keyLevels.symbol.toUpperCase() === GOLD_SYMBOL ? keyLevels : null;

  if (!safeQuote && !safeLevels) return null;

  const effectiveDigits = safeQuote?.digits ?? safeLevels?.digits ?? digits ?? 2;

  const levelMap: GoldSnapshotView['levels'] = {};
  if (safeLevels) {
    for (const entry of safeLevels.levels) {
      if (typeof entry.price !== 'number' || !Number.isFinite(entry.price)) continue;
      if (entry.type === 'PDH') levelMap.pdh = formatPrice(entry.price, effectiveDigits);
      if (entry.type === 'MLP') levelMap.mlp = formatPrice(entry.price, effectiveDigits);
      if (entry.type === 'DAILY_OPEN') levelMap.open = formatPrice(entry.price, effectiveDigits);
      if (entry.type === 'PDL') levelMap.pdl = formatPrice(entry.price, effectiveDigits);
    }
  }

  return {
    symbol: GOLD_SYMBOL,
    last: safeQuote ? formatPrice(safeQuote.last ?? safeQuote.bid, effectiveDigits) : null,
    change: null,
    direction: 'flat',
    bid: safeQuote ? formatPrice(safeQuote.bid, effectiveDigits) : null,
    ask: safeQuote ? formatPrice(safeQuote.ask, effectiveDigits) : null,
    high24: null,
    low24: null,
    spread: safeQuote ? formatPrice(safeQuote.spread, effectiveDigits) : null,
    markerPercent: null,
    levels: levelMap,
  };
}

/**
 * Ensures OHLC candles are strictly sorted ascending by Unix UTC seconds
 * and deduplicated by timestamp (latest entry wins).
 */
export function normalizeAndSortCandles(candles: CandleView[]): CandleView[] {
  const byTime = new Map<number, CandleView>();
  for (const c of candles) {
    if (
      typeof c.time !== 'number' ||
      !Number.isFinite(c.time) ||
      typeof c.open !== 'number' ||
      typeof c.high !== 'number' ||
      typeof c.low !== 'number' ||
      typeof c.close !== 'number'
    ) {
      continue;
    }
    byTime.set(c.time, c);
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

/**
 * Visual-only SMA series computed from loaded chart candles for chart overlay rendering.
 * Official deterministic indicator readings come from GET /api/v1/indicators/XAUUSD.
 */
export function computeOverlaySma(
  candles: CandleView[],
  period: number,
): Array<{ time: number; value: number }> {
  if (period <= 0 || candles.length < period) return [];
  const points: Array<{ time: number; value: number }> = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i += 1) {
    sum += candles[i].close;
    if (i >= period) sum -= candles[i - period].close;
    if (i >= period - 1) {
      points.push({ time: candles[i].time, value: sum / period });
    }
  }
  return points;
}

/**
 * Visual-only EMA series computed from loaded chart candles for chart overlay rendering.
 * Official deterministic indicator readings come from GET /api/v1/indicators/XAUUSD.
 */
export function computeOverlayEma(
  candles: CandleView[],
  period: number,
): Array<{ time: number; value: number }> {
  if (period <= 0 || candles.length < period) return [];
  const k = 2 / (period + 1);
  let seedSum = 0;
  for (let i = 0; i < period; i += 1) seedSum += candles[i].close;
  let ema = seedSum / period;
  const points: Array<{ time: number; value: number }> = [
    { time: candles[period - 1].time, value: ema },
  ];
  for (let i = period; i < candles.length; i += 1) {
    ema = (candles[i].close - ema) * k + ema;
    points.push({ time: candles[i].time, value: ema });
  }
  return points;
}
