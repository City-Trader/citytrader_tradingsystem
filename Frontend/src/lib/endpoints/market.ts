import { apiFetch, buildQueryString } from '@/lib/api';
import { GOLD_SYMBOL, type ConnectionState, type GoldFrame } from '@/lib/constants';
import type { ApiEnvelope, CandleView } from '@/types/domain';

export interface BackendTradingSessionConfig {
  timezone: string;
  dailyRolloverHour: number;
  weeklyCloseDayUtc: number;
  weeklyCloseHourUtc: number;
  weeklyOpenDayUtc: number;
  weeklyOpenHourUtc: number;
  dailyBreakStartHourUtc?: number;
  dailyBreakEndHourUtc?: number;
  description?: string;
}

export interface BackendSymbolSpecDto {
  canonicalSymbol: string;
  brokerSymbol: string;
  brokerServer: string;
  provider: string;
  description: string;
  category: string;
  baseCurrency: string;
  quoteCurrency: string;
  digits: number;
  point: string;
  tickSize: string;
  tickValue: string;
  contractSize: string;
  minLot: string;
  maxLot: string;
  lotStep: string;
  stopsLevelPoints: number;
  freezeLevelPoints: number;
  defaultSpreadPoints: string;
  commissionPerLot: string;
  priceBasis: string;
  isMockSpec: boolean;
  isStaleSpec?: boolean;
  specFetchedAt?: string;
  tradingSessions: BackendTradingSessionConfig;
}

export interface BackendQuoteSnapshotDto {
  symbol: string;
  brokerSymbol: string;
  brokerServer: string;
  bid: number;
  ask: number;
  spread: number;
  digits: number;
  time_msc: number;
  source: string;
  marketStatus: string;
  connectionState: ConnectionState;
  isSimulated: boolean;
  ageMs: number;
  sequence: number;
  last?: number;
}

export interface BackendMarketStatusDto {
  provider: string;
  brokerServer: string;
  connectionState: ConnectionState;
  marketStatus: string;
  isSimulated: boolean;
  priceBasis: string;
  quoteAgeMs: number | null;
  avgFeedLatencyMs?: number;
  lastFeedLatencyMs?: number;
  p95FeedLatencyMs?: number;
  reconnectCount?: number;
  serverEpoch: string;
  dataWarning: string | null;
  serverTimeMsc: number;
  updatedAt: string;
}

export interface BackendCandleQueryMeta {
  symbol: string;
  brokerSymbol: string;
  brokerServer: string;
  timeframe: GoldFrame;
  priceBasis: string;
  source: string;
  isSimulated: boolean;
  connectionState: ConnectionState;
  marketStatus: string;
  count: number;
  cacheHit: boolean;
  serverTimeMsc: number;
  lastUpdatedMsc: number | null;
  latestSequence: number;
}

export interface BackendKeyLevelEntryDto {
  type:
    | 'PDH'
    | 'PDL'
    | 'MLP'
    | 'DAILY_OPEN'
    | 'CURRENT_DAY_HIGH'
    | 'CURRENT_DAY_LOW'
    | 'PWH'
    | 'PWL'
    | 'SESSION_HIGH'
    | 'SESSION_LOW'
    | (string & {});
  label: string;
  price: number;
  sessionId?: string;
}

export interface BackendKeyLevelsDto {
  symbol: string;
  brokerSymbol: string;
  brokerServer: string;
  source: string;
  isSimulated: boolean;
  priceBasis: string;
  dataStatus: string;
  digits: number;
  levels: BackendKeyLevelEntryDto[];
  warning: string | null;
  computedAt: string;
  lastUpdatedAt: string | null;
}

export interface BackendIndicatorValueDto {
  indicator: 'SMA' | 'EMA' | 'ATR' | 'RSI' | 'SESSION_HIGH_LOW' | 'ROLLING_HIGH_LOW' | (string & {});
  period: number;
  priceBasis: string;
  status: string;
  warmupRequired: number;
  barsAvailable: number;
  value: number | null;
  extra?: Record<string, number | string | null>;
  candleTime: number | null;
  formula: string;
}

export interface BackendIndicatorsResponseDto {
  symbol: string;
  brokerSymbol: string;
  brokerServer: string;
  timeframe: GoldFrame;
  source: string;
  isSimulated: boolean;
  priceBasis: string;
  indicators: BackendIndicatorValueDto[];
  computedAt: string;
}

export async function fetchGoldSymbolSpec(signal?: AbortSignal): Promise<BackendSymbolSpecDto> {
  const res = await apiFetch<ApiEnvelope<BackendSymbolSpecDto>>(`/symbols/${GOLD_SYMBOL}`, {
    method: 'GET',
    signal,
  });
  return res.data;
}

export async function fetchMarketStatus(signal?: AbortSignal): Promise<BackendMarketStatusDto> {
  const res = await apiFetch<ApiEnvelope<BackendMarketStatusDto>>('/market/status', {
    method: 'GET',
    signal,
  });
  return res.data;
}

export async function fetchGoldQuote(signal?: AbortSignal): Promise<BackendQuoteSnapshotDto | null> {
  const qs = buildQueryString({ symbol: GOLD_SYMBOL });
  const res = await apiFetch<ApiEnvelope<BackendQuoteSnapshotDto | null>>(`/quotes${qs}`, {
    method: 'GET',
    signal,
  });
  return res.data;
}

export async function fetchGoldCandles(
  timeframe: GoldFrame,
  options: number | { limit?: number; toSec?: number } = 1000,
  signal?: AbortSignal,
): Promise<{ candles: CandleView[]; meta: BackendCandleQueryMeta | undefined }> {
  const limit = typeof options === 'number' ? options : (options.limit ?? 1000);
  const toSec = typeof options === 'number' ? undefined : options.toSec;
  const qs = buildQueryString({
    symbol: GOLD_SYMBOL,
    tf: timeframe,
    limit: Math.min(Math.max(limit, 1), 1000),
    to: toSec,
  });
  const res = await apiFetch<ApiEnvelope<CandleView[], BackendCandleQueryMeta>>(`/candles${qs}`, {
    method: 'GET',
    signal,
  });
  return { candles: res.data, meta: res.meta };
}

export async function fetchGoldKeyLevels(
  timeframe: GoldFrame,
  signal?: AbortSignal,
): Promise<BackendKeyLevelsDto> {
  const qs = buildQueryString({ timeframe });
  const res = await apiFetch<ApiEnvelope<BackendKeyLevelsDto>>(
    `/key-levels/${GOLD_SYMBOL}${qs}`,
    {
      method: 'GET',
      signal,
    },
  );
  return res.data;
}

export async function fetchGoldIndicators(
  timeframe: GoldFrame,
  signal?: AbortSignal,
): Promise<BackendIndicatorsResponseDto> {
  const qs = buildQueryString({
    timeframe,
    emaPeriod: 20,
    smaPeriod: 30,
    rsiPeriod: 14,
    atrPeriod: 14,
  });
  const res = await apiFetch<ApiEnvelope<BackendIndicatorsResponseDto>>(
    `/indicators/${GOLD_SYMBOL}${qs}`,
    {
      method: 'GET',
      signal,
    },
  );
  return res.data;
}
