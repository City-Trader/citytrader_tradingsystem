import {
  AccountConnectionMethod,
  EaCommandType,
  EaExecutionStatus,
  Mt5AccountMode,
  PositionSide,
} from './enums';

export type EaPendingOrderType =
  | 'BUY_LIMIT'
  | 'SELL_LIMIT'
  | 'BUY_STOP'
  | 'SELL_STOP'
  | 'BUY_STOP_LIMIT'
  | 'SELL_STOP_LIMIT';

export interface EaSymbolSpecDto {
  canonicalSymbol: 'XAUUSD';
  brokerSymbol: string;
  digits: number;
  point: string;
  tickSize: string;
  tickValue: string;
  minVolume: string;
  maxVolume: string;
  volumeStep: string;
  stopsLevel: number;
  freezeLevel: number;
  contractSize: string;
  tradeMode: string;
  executionMode: string;
  fillingMode: string;
  supportedOrderModes?: string[];
  bid: string;
  ask: string;
  spreadPoints: string;
  marketOpen: boolean;
  capturedAtUtc: string;
}

export interface EaEnrollmentCreatedDto {
  enrollmentId: string;
  enrollmentToken: string;
  expiresAt: string;
  demoOnly: true;
  canonicalSymbol: 'XAUUSD';
  expectedBrokerSymbol: string;
  expectedLogin: string | null;
  expectedServer: string | null;
  instructions: string;
}

export interface EaCredentialIssuedDto {
  accountId: string;
  connectionId: string;
  eaTokenId: string;
  /** Shown ONCE during EA enrollment completion; stored only as SHA-256 hash on server. */
  eaToken: string;
  /** Shown ONCE during EA enrollment completion; stored AES-256-GCM encrypted on server for HMAC check. */
  signingSecret: string;
  expiresAt: string;
  accountType: 'DEMO' | 'CENT_DEMO';
  canonicalSymbol: 'XAUUSD';
  brokerSymbol: string;
  commandPollIntervalMs: number;
  heartbeatIntervalMs: number;
  demoExecutionAuthorized: boolean;
}

export interface AccountConnectionDto {
  id: string;
  brokerAccountId: string;
  connectionMethod: AccountConnectionMethod;
  canonicalSymbol: 'XAUUSD';
  brokerSymbol: string | null;
  mt5TradeMode: Mt5AccountMode;
  demoVerifiedAt: string | null;
  connected: boolean;
  lastHeartbeatAt: string | null;
  lastSyncAt: string | null;
  terminalCompany: string | null;
  terminalBuild: string | null;
  lastBid: string | null;
  lastAsk: string | null;
  lastSpreadPoints: string | null;
  marketOpen: boolean | null;
  symbolSpec: EaSymbolSpecDto | null;
  demoExecutionAuthorized: boolean;
  lastError: string | null;
  updatedAt: string;
}

/**
 * Strict exact-match gold symbol compatibility helper.
 * Accepts canonical XAUUSD, or an exact match to the account's explicitly
 * configured and verified broker symbol mapping (e.g. XAUUSDm, or GOLD ONLY
 * when explicitly configured on that account). Never performs substring matching.
 */
export function isAuthorizedGoldSymbol(
  rawSymbol: string | null | undefined,
  authorizedBrokerSymbol?: string | null,
): boolean {
  if (typeof rawSymbol !== 'string') return false;
  const candidate = rawSymbol.trim().toUpperCase();
  if (!candidate) return false;
  if (candidate === 'XAUUSD') return true;
  if (typeof authorizedBrokerSymbol === 'string') {
    const mapped = authorizedBrokerSymbol.trim().toUpperCase();
    if (mapped && /^[A-Z0-9._-]{3,32}$/.test(mapped) && candidate === mapped) {
      return true;
    }
  }
  return false;
}

export interface TradingRiskLimitDto {
  brokerAccountId: string;
  defaultVolume: string;
  maxVolume: string;
  maxOpenPositions: number;
  maxPendingOrders: number;
  requireStopLoss: boolean;
  requireTakeProfit: boolean;
  maxDeviationPoints: number;
  perAccountEmergencyStop: boolean;
  perAccountStopReason: string | null;
  updatedAt: string;
}

export interface EaCommandDto {
  commandId: string;
  executionRequestId: string;
  accountId: string;
  commandType: EaCommandType;
  canonicalSymbol: 'XAUUSD';
  brokerSymbol: string;
  side: PositionSide | null;
  orderType: EaPendingOrderType | null;
  volume: string | null;
  requestedPrice: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  deviationPoints: number;
  positionTicket: string | null;
  orderTicket: string | null;
  clientRequestId: string;
  expiresAt: string;
  createdAt: string;
}

export interface EaExecutionEventDto {
  id: string;
  fromStatus: EaExecutionStatus | null;
  toStatus: EaExecutionStatus;
  source: string;
  message: string | null;
  createdAt: string;
}

export interface EaExecutionRequestDto {
  id: string;
  eaCommandId: string;
  brokerAccountId: string;
  idempotencyKey: string;
  commandType: EaCommandType;
  canonicalSymbol: 'XAUUSD';
  brokerSymbol: string;
  side: PositionSide | null;
  orderType: EaPendingOrderType | null;
  volume: string | null;
  remainingVolume: string | null;
  requestedPrice: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  deviationPoints: number;
  positionTicket: string | null;
  orderTicket: string | null;
  dealTicket: string | null;
  executionPrice: string | null;
  brokerRetcode: number | null;
  brokerMessage: string | null;
  status: EaExecutionStatus;
  isDemo: boolean;
  verifiedDemoAt: string | null;
  sentAt: string | null;
  acknowledgedAt: string | null;
  executedAt: string | null;
  reconciledAt: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  events?: EaExecutionEventDto[];
}
