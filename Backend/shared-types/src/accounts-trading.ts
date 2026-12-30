import {
  AccountType,
  BrokerAccountStatus,
  MarketDataProviderType,
  PositionSide,
  TradeActionItemStatus,
  TradeActionStatus,
  TradeActionType,
} from './enums';

export interface BrokerAccountDto {
  id: string;
  userId: string;
  brokerServerId: string;
  brokerServerCode: string;
  brokerServerName: string;
  provider: MarketDataProviderType;
  accountLogin: string;
  accountLabel: string | null;
  accountType: AccountType;
  currency: string;
  isCentAccount: boolean;
  isSimulated: boolean;
  leverage: number | null;
  status: BrokerAccountStatus;
  hasCredentialsStored: boolean;
  credentialRefPresent: boolean;
  encryptionKeyVersion: number | null;
  /** Always false in Phase 5 for real/live accounts. */
  tradingEnabled: boolean;
  /** Explicit opt-in for MOCK simulated demo accounts only. */
  demoSimulatedTrading: boolean;
  syncVersion: number;
  lastBalance: string | null;
  lastEquity: string | null;
  lastMargin: string | null;
  lastFreeMargin: string | null;
  lastMarginLevel?: string | null;
  lastPendingOrderCount?: number;
  lastSyncedAt: string | null;
  lastErrorCode: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BrokerPositionDto {
  positionTicket: string;
  symbol: string;
  side: PositionSide;
  volume: string;
  openPrice: string;
  currentPrice: string;
  stopLoss: string | null;
  takeProfit: string | null;
  swap: string;
  commission: string;
  profit: string;
  magicNumber: string | null;
  comment: string | null;
  openedAtUtc: string;
  capturedAtUtc: string;
  isSimulated: boolean;
}

export interface PendingOrderDto {
  orderTicket: string;
  symbol: string;
  orderType:
    | 'BUY_LIMIT'
    | 'SELL_LIMIT'
    | 'BUY_STOP'
    | 'SELL_STOP'
    | 'BUY_STOP_LIMIT'
    | 'SELL_STOP_LIMIT';
  volume: string;
  price: string;
  stopLoss: string | null;
  takeProfit: string | null;
  comment: string | null;
  placedAtUtc: string;
  expiresAtUtc: string | null;
  isSimulated: boolean;
}

export interface AccountHistoryItemDto {
  positionTicket: string;
  symbol: string;
  side: PositionSide;
  volume: string;
  openPrice: string;
  closePrice: string;
  stopLoss: string | null;
  takeProfit: string | null;
  swap: string;
  commission: string;
  profit: string;
  exitReason: string | null;
  openedAtUtc: string;
  closedAtUtc: string;
  isSimulated: boolean;
}

export interface AccountPositionsSummaryDto {
  totalOpenPositions: number;
  buyCount: number;
  sellCount: number;
  totalBuyVolume: string;
  totalSellVolume: string;
  averageBuyEntry: string | null;
  averageSellEntry: string | null;
  totalFloatingProfit: string;
  totalSwap: string;
  totalCommission: string;
  currency: string;
  isSimulated: boolean;
}

export interface AccountPositionsResponseDto {
  accountId: string;
  accountLogin: string;
  brokerServerCode: string;
  currency: string;
  isSimulated: boolean;
  lastSyncedAt: string | null;
  balance: string | null;
  equity: string | null;
  margin: string | null;
  freeMargin: string | null;
  positions: BrokerPositionDto[];
  pendingOrders: PendingOrderDto[];
  summary: AccountPositionsSummaryDto;
  dataWarning: string | null;
}

export interface TradeActionItemDto {
  id: string;
  positionTicket: string;
  symbol: string;
  side: PositionSide;
  previousStopLoss: string | null;
  previousTakeProfit: string | null;
  requestedStopLoss: string | null;
  requestedTakeProfit: string | null;
  requestedVolume: string | null;
  status: TradeActionItemStatus;
  brokerRetcode: number | null;
  brokerDealTicket: string | null;
  brokerMessage: string | null;
  errorCode: string | null;
  attemptCount: number;
  executedAt: string | null;
  reconciledAt: string | null;
  validationErrors?: string[];
  skipReason?: string | null;
}

export interface TradeActionDto {
  id: string;
  brokerAccountId: string;
  previewId: string;
  idempotencyKey: string;
  actionType: TradeActionType;
  status: TradeActionStatus;
  isDemo: boolean;
  isSimulated: boolean;
  version: number;
  correlationId: string;
  previewExpiresAt: string;
  confirmedAt: string | null;
  executedAt: string | null;
  completedAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  summary: {
    totalCandidates: number;
    eligibleCount: number;
    skippedCount: number;
    succeededCount: number;
    failedCount: number;
    unknownReconcileCount: number;
    warnings: string[];
  };
  items: TradeActionItemDto[];
  createdAt: string;
  updatedAt: string;
}

export interface EmergencyStopStateDto {
  active: boolean;
  reason: string | null;
  triggeredByUserId: string | null;
  triggeredAt: string | null;
}

export interface TradingSafetyStatusDto {
  globalTradingEnabled: boolean;
  liveTradingEnabled: boolean;
  demoSimulatedTradingAllowed: boolean;
  emergencyStopActive: boolean;
  emergencyStopReason: string | null;
  activeTradingAccountProvider: MarketDataProviderType;
  isSimulatedProvider: boolean;
  providers: Array<{
    provider: MarketDataProviderType;
    configured: boolean;
    isSimulated: boolean;
    supportsLiveTrading: boolean;
    message: string;
  }>;
  disclaimer: string;
}

export interface AccountExposureSymbolDto {
  symbol: string;
  profitCurrency: string | null;
  contractSize: string | null;
  buyCount: number;
  sellCount: number;
  buyVolume: string;
  sellVolume: string;
  netVolume: string;
  hedgedVolume: string;
  netDirection: 'LONG' | 'SHORT' | 'FLAT';
  averageBuyEntry: string | null;
  averageSellEntry: string | null;
  grossExposureNotional: string | null;
  floatingProfit: string;
  dataStatus: 'COMPLETE' | 'INCOMPLETE';
}

export interface AccountExposureDto {
  accountId: string;
  accountLogin: string;
  brokerServerCode: string;
  currency: string;
  isSimulated: boolean;
  dataStatus: 'COMPLETE' | 'INCOMPLETE';
  totalBuyVolume: string;
  totalSellVolume: string;
  netVolume: string;
  hedgedVolume: string;
  netDirection: 'LONG' | 'SHORT' | 'FLAT';
  grossExposureNotional: string | null;
  grossExposureCurrency: string | null;
  balance: string | null;
  equity: string | null;
  marginUsed: string | null;
  freeMargin: string | null;
  marginLevelPercent: string | null;
  floatingProfit: string;
  bySymbol: AccountExposureSymbolDto[];
  warnings: string[];
  lastSyncedAt: string | null;
  note: string;
}

export type BreakevenDecisionCode =
  | 'MOVE_TO_BREAKEVEN'
  | 'ALREADY_PROTECTED'
  | 'TRIGGER_NOT_REACHED'
  | 'INSUFFICIENT_STOPS_DISTANCE'
  | 'NOT_IN_PROFIT';

export interface BreakevenPolicyItemDecisionDto {
  positionTicket: string;
  symbol: string;
  side: PositionSide;
  openPrice: string;
  currentPrice: string;
  currentStopLoss: string | null;
  proposedStopLoss: string | null;
  profitPoints: string;
  decision: BreakevenDecisionCode;
  reason: string;
}

export interface BreakevenPolicyEvaluationDto {
  accountId: string;
  isSimulated: boolean;
  autonomousExecutionEnabled: false;
  triggerMode: 'PROFIT_POINTS' | 'TP1_PRICE';
  triggerPoints: number | null;
  tp1Price: string | null;
  offsetPoints: number;
  eligibleTickets: string[];
  items: BreakevenPolicyItemDecisionDto[];
  note: string;
}
