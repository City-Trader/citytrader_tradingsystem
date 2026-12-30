import {
  DataQualityStatus,
  IndicatorType,
  KeyLevelType,
  MarketDataProviderType,
  PriceBasis,
  RiskCalculationMode,
  RiskCalculationStatus,
  SignalDirection,
  SignalSource,
  SignalStatus,
  StrategyExecutionMode,
  StrategyStatus,
  Timeframe,
} from './enums';

export interface KeyLevelEntryDto {
  type: KeyLevelType;
  label: string;
  price: number;
  sessionId?: string;
}

export interface SessionBoundsDto {
  sessionId: string;
  startUtc: string;
  endUtc: string;
  timezone: string;
  candleCount: number;
  expectedCandles: number;
  completenessRatio: number;
}

export interface KeyLevelsDto {
  symbol: string;
  brokerSymbol: string;
  brokerServer: string;
  source: MarketDataProviderType;
  isSimulated: boolean;
  priceBasis: PriceBasis;
  dataStatus: DataQualityStatus;
  digits: number;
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
  computedAt: string;
  lastUpdatedAt: string | null;
}

export interface IndicatorValueDto {
  indicator: IndicatorType;
  period: number;
  priceBasis: PriceBasis;
  status: DataQualityStatus;
  warmupRequired: number;
  barsAvailable: number;
  value: number | null;
  extra?: Record<string, number | string | null>;
  candleTime: number | null;
  formula: string;
}

export interface IndicatorsResponseDto {
  symbol: string;
  brokerSymbol: string;
  brokerServer: string;
  timeframe: Timeframe;
  source: MarketDataProviderType;
  isSimulated: boolean;
  priceBasis: PriceBasis;
  indicators: IndicatorValueDto[];
  computedAt: string;
}

export interface StrategyVersionDto {
  id: string;
  code: string;
  version: string;
  name: string;
  description: string | null;
  status: StrategyStatus;
  symbols: string[];
  timeframes: Timeframe[];
  executionMode: StrategyExecutionMode;
  simulationOnly: boolean;
  requiresOwnerRules: boolean;
  isTestFixture: boolean;
  isActive: boolean;
  configJson: Record<string, unknown>;
  approvedById: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SignalLifecycleEventDto {
  id: string;
  signalId: string;
  sequence: number;
  cursor: string;
  fromStatus: SignalStatus | null;
  toStatus: SignalStatus;
  triggerPrice: string | null;
  sourceTimestamp: string;
  sourceEventId: string;
  reason: string;
  isSimulated: boolean;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

export interface SignalDto {
  id: string;
  strategyVersionId: string;
  strategyCode: string;
  strategyVersion: string;
  provider: MarketDataProviderType;
  brokerServer: string;
  symbol: string;
  brokerSymbol: string;
  timeframe: Timeframe;
  direction: SignalDirection;
  status: SignalStatus;
  source: SignalSource;
  entryMode: StrategyExecutionMode;
  priceBasis: PriceBasis;
  entryPrice: string | null;
  entryLow: string | null;
  entryHigh: string | null;
  stopLoss: string | null;
  tp1: string | null;
  tp2: string | null;
  pdh: string | null;
  pdl: string | null;
  mlp: string | null;
  averageEntryRef: string | null;
  sessionDate: string;
  sourceCandleTime: string | null;
  sourceEventId: string | null;
  activatedAt: string | null;
  expiresAt: string | null;
  closedAt: string | null;
  isSimulated: boolean;
  dataQualityStatus: DataQualityStatus;
  dedupeKey: string;
  version: number;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface SymbolRiskSpecDto {
  symbol: string;
  brokerSymbol: string;
  brokerServer: string;
  provider: MarketDataProviderType;
  baseCurrency: string;
  quoteCurrency: string;
  profitCurrency: string;
  digits: number;
  point: string;
  tickSize: string;
  tickValue: string;
  lossTickValue: string;
  contractSize: string;
  minLot: string;
  maxLot: string;
  lotStep: string;
  defaultSpreadPoints: string;
  commissionPerLot: string;
  isMockSpec: boolean;
  specFreshness: 'FRESH' | 'MOCK' | 'STALE';
  updatedAt: string;
}

export interface RiskEstimateRequestDto {
  symbol: string;
  direction: 'BUY' | 'SELL';
  mode: RiskCalculationMode;
  entryPrice: string;
  stopLossPrice: string;
  tp1Price?: string;
  tp2Price?: string;
  accountEquity: string;
  accountCurrency: 'USD' | 'USC';
  accountCurrencyConfirmed: boolean;
  accountEquitySource?: 'MANUAL' | 'SIMULATED_FIXTURE';
  riskPercentage?: string;
  fixedRiskAmount?: string;
  lotSize?: string;
  includeSpreadCost?: boolean;
  includeCommission?: boolean;
  conversionRateToAccount?: string;
  conversionRateSource?: string;
}

export interface RiskEstimateResponseDto {
  symbol: string;
  brokerSymbol: string;
  brokerServer: string;
  direction: 'BUY' | 'SELL';
  mode: RiskCalculationMode;
  accountCurrency: 'USD' | 'USC';
  accountEquitySource: 'MANUAL' | 'SIMULATED_FIXTURE';
  accountEquity: string;
  riskPercentage: string | null;
  riskBudget: string;
  stopDistance: string;
  tickDistance: string;
  spreadCostPerLot: string;
  commissionPerLot: string;
  estimatedTotalLossPerLot: string;
  rawLotSize: string;
  normalizedLotSize: string;
  estimatedRisk: string;
  estimatedRiskUsd: string | null;
  riskRewardRatio: {
    tp1: string | null;
    tp2: string | null;
  };
  conversion: {
    rateUsed: string | null;
    source: string;
    timestamp: string;
  };
  spec: {
    tickSize: string;
    tickValue: string;
    contractSize: string;
    minLot: string;
    maxLot: string;
    lotStep: string;
    isMockSpec: boolean;
  };
  quoteStatus: {
    bid: number | null;
    ask: number | null;
    spread: number | null;
    connectionState: string;
    source: MarketDataProviderType;
  };
  isSimulated: boolean;
  calculationStatus: RiskCalculationStatus;
  assumptions: string[];
  warnings: string[];
  disclaimer: string;
}

export interface AverageEntryPositionInput {
  symbol: string;
  direction: 'BUY' | 'SELL';
  volume: string;
  entryPrice: string;
  contractSize?: string;
}

export interface AverageEntryGroupDto {
  symbol: string;
  direction: 'BUY' | 'SELL';
  contractSize: string;
  positionCount: number;
  totalVolume: string;
  weightedAverageEntry: string;
}

export interface AverageEntryResponseDto {
  groups: AverageEntryGroupDto[];
  isSimulated: boolean;
  note: string;
}
