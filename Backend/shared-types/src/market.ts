import {
  ConnectionState,
  EntitlementTier,
  MarketDataProviderType,
  MarketStatus,
  PriceBasis,
  SymbolCategory,
  Timeframe,
} from './enums';

export interface TradingSessionConfig {
  /** IANA timezone representing the broker server clock (e.g. "Etc/GMT-2" or "Europe/Athens"). */
  timezone: string;
  /** Daily rollover hour (0-23) in broker server timezone (0 for standard MT5 midnight). */
  dailyRolloverHour: number;
  /** Weekly close day in UTC (0=Sun..6=Sat; 5=Fri). */
  weeklyCloseDayUtc: number;
  /** Weekly close hour in UTC (0-23; e.g. 22). */
  weeklyCloseHourUtc: number;
  /** Weekly open day in UTC (0=Sun..6=Sat; 0=Sun). */
  weeklyOpenDayUtc: number;
  /** Weekly open hour in UTC (0-23; e.g. 22). */
  weeklyOpenHourUtc: number;
  /** Optional daily break start/end hours in UTC (exclusive end; e.g. 22 to 23). */
  dailyBreakStartHourUtc?: number;
  dailyBreakEndHourUtc?: number;
  /** Optional human-readable description for frontend display. */
  description?: string;
}

export interface ProviderCapabilities {
  realtimeTicks: boolean;
  historicalCandles: boolean;
  symbolSpecs: boolean;
  tradingSessions: boolean;
  ibApiVerification: boolean;
  liveTrading: boolean;
}

export interface SymbolSpecDto {
  canonicalSymbol: string;
  brokerSymbol: string;
  brokerServer: string;
  provider: MarketDataProviderType;
  description: string;
  category: SymbolCategory;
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
  priceBasis: PriceBasis;
  isMockSpec: boolean;
  /** True when serving an expired cached spec because upstream refresh failed. */
  isStaleSpec?: boolean;
  /** ISO UTC timestamp of when this specification was last freshly fetched from upstream. */
  specFetchedAt?: string;
  isEnabled: boolean;
  minEntitlementTier: EntitlementTier;
  tradingSessions: TradingSessionConfig;
}

export interface NormalizedQuote {
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  time_msc: number;
  source: MarketDataProviderType;
  marketStatus: MarketStatus;
}

export interface QuoteSnapshotDto extends NormalizedQuote {
  brokerSymbol: string;
  brokerServer: string;
  digits: number;
  connectionState: ConnectionState;
  isSimulated: boolean;
  ageMs: number;
  sequence: number;
  last?: number;
}

export interface OhlcCandle {
  /** Candle open time in Unix epoch seconds (UTC) — Lightweight Charts format. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isClosed: boolean;
  /** True when the forming bar started mid-interval without broker opening history. */
  isIncomplete?: boolean;
  /** True when the forming bar was seeded from authoritative broker history. */
  isSeededFromHistory?: boolean;
  /** True when the closed bar has been reconciled/confirmed against authoritative broker history. */
  isReconciled?: boolean;
}

export interface CandleQueryMeta {
  symbol: string;
  brokerSymbol: string;
  brokerServer: string;
  timeframe: Timeframe;
  priceBasis: PriceBasis;
  source: MarketDataProviderType;
  isSimulated: boolean;
  connectionState: ConnectionState;
  marketStatus: MarketStatus;
  count: number;
  cacheHit: boolean;
  serverTimeMsc: number;
  lastUpdatedMsc: number | null;
  latestSequence: number;
}

export interface MarketStatusDto {
  provider: MarketDataProviderType;
  brokerServer: string;
  connectionState: ConnectionState;
  marketStatus: MarketStatus;
  isSimulated: boolean;
  priceBasis: PriceBasis;
  quoteAgeMs: number | null;
  avgFeedLatencyMs: number;
  lastFeedLatencyMs: number;
  p95FeedLatencyMs: number;
  acceptedTicks: number;
  duplicateTicks: number;
  outOfOrderAcceptedTicks: number;
  droppedOutOfOrderTicks: number;
  invalidTicks: number;
  lateClosedBarTicks: number;
  reconnectCount: number;
  activeSubscriptions: number;
  connectedClients: number;
  serverEpoch: string;
  capabilities: ProviderCapabilities;
  dataWarning: string | null;
  serverTimeMsc: number;
  updatedAt: string;
}

export interface HealthDriverStatus {
  persistence: 'prisma' | 'memory';
  cache: 'redis' | 'memory';
  marketProvider: MarketDataProviderType;
  wsPublicMockAllowed: boolean;
}
