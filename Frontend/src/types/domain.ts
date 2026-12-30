/**
 * Typed frontend domain models aligned with Backend/shared-types and controllers.
 *
 * Contract gap note (OpenAPI v0.5.3):
 * - Many response envelopes in openapi.v1.json omit response schemas.
 * - Several DTOs (MembershipDecisionDto, UpdateNotificationPreferencesDto,
 *   CreateManualJournalEntryDto, UpdateJournalEntryDto) have empty properties.
 * - GET /analytics/overview and GET /economic-calendar/events omit query definitions.
 * - GET /journal/entries erroneously marks optional query params as required.
 * - QuoteSnapshotDto / MarketStatusDto do NOT expose high24h/low24h/change24h.
 * - GET /accounts/{id}/history and GET /journal/export lack symbol filter params.
 * - No user self-service VIP membership request endpoint exists.
 *
 * Never hand-edit src/types/api-schema.d.ts; keep runtime DTO bridges here.
 */

import type { ConnectionState, GoldFrame, GoldSymbol } from '@/lib/constants';

export type ApiEnvelope<T, TMeta = Record<string, unknown>> = {
  success: true;
  data: T;
  meta?: TMeta;
  requestId?: string;
};

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages?: number;
}

export type RoleName = 'USER' | 'VIP_MEMBER' | 'ADMIN' | 'SUPER_ADMIN' | 'IB_VERIFIED_MEMBER';

export interface UserEntitlements {
  basicChartAccess?: boolean;
  memberChartAccess?: boolean;
  riskCalculator?: boolean;
  customSignals?: boolean;
  telegramVip?: boolean;
  tradeExecution?: boolean;
}

export type UserStatus = 'ACTIVE' | 'SUSPENDED' | 'DISABLED' | (string & {});

export interface UserProfile {
  id: string;
  fullName: string | null;
  email: string;
  status?: UserStatus;
  emailVerified: boolean;
  emailVerifiedAt?: string | null;
  timezone?: string;
  preferredLocale?: string;
  roles: string[];
  permissions?: string[];
  ibStatus?: string;
  entitlements?: UserEntitlements;
  lastLoginAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateProfileInput {
  fullName?: string;
  timezone?: string;
  preferredLocale?: string;
}

export interface UserSessionDto {
  id: string;
  familyId?: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  isCurrent: boolean;
}

export interface AuthTokenResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: UserProfile;
}

export interface RegisterResponse {
  user: UserProfile;
  emailVerificationRequired: true;
}

export interface VerifyEmailResponse {
  verified: true;
  user: UserProfile;
}

export interface MessageResponse {
  message: string;
}

export interface LogoutResponse {
  loggedOut: true;
}

export interface LogoutAllResponse {
  revokedCount: number;
}

export interface PasswordResetResponse {
  passwordReset: true;
}

export interface PasswordChangedResponse {
  passwordChanged: true;
}

export interface RevokeSessionResponse {
  revoked: boolean;
}

export interface MarketStatusView {
  provider: string;
  brokerServer: string;
  connectionState: ConnectionState;
  marketStatus: 'OPEN' | 'CLOSED' | string;
  isSimulated: boolean;
  priceBasis: string;
  quoteAgeMs: number | null;
  dataWarning: string | null;
  serverTimeMsc: number | null;
  updatedAt: string | null;
}

export interface QuoteSnapshotView {
  symbol: GoldSymbol;
  brokerSymbol: string;
  brokerServer: string;
  bid: string;
  ask: string;
  spread: string;
  digits: number;
  timeMsc: number;
  source: string;
  marketStatus: string;
  connectionState: ConnectionState;
  isSimulated: boolean;
  ageMs: number;
  sequence: number;
  last: string | null;
  /** Backend does not currently supply 24h stats; keep null and display N/A. */
  high24h: string | null;
  low24h: string | null;
  change24h: string | null;
  changePercent24h: string | null;
}

export interface CandleView {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isClosed: boolean;
  isIncomplete?: boolean;
  isSeededFromHistory?: boolean;
  isReconciled?: boolean;
}

export interface KeyLevelItem {
  type: 'PDH' | 'PDL' | 'MLP' | 'DAILY_OPEN' | (string & {});
  label: string;
  price: string;
}

export interface KeyLevelsView {
  symbol: GoldSymbol;
  source: string;
  isSimulated: boolean;
  dataStatus: string;
  levels: KeyLevelItem[];
  warning: string | null;
  computedAt: string;
}

export interface GoldSnapshotView {
  symbol: GoldSymbol;
  last: string | null;
  change: string | null;
  direction: 'up' | 'down' | 'flat';
  bid: string | null;
  ask: string | null;
  high24: string | null;
  low24: string | null;
  spread: string | null;
  /** Visual position in [0, 100]; omit/null when verified 24h interval is absent or flat. */
  markerPercent: number | null;
  levels: Partial<Record<'pdh' | 'mlp' | 'open' | 'pdl', string | null>>;
}

export type BrokerProviderType =
  | 'MOCK'
  | 'LIRUNEX_OFFICIAL'
  | 'METAAPI'
  | 'MT5_BRIDGE'
  | 'METARPC'
  | (string & {});

export type BrokerAccountType = 'DEMO' | 'CENT_DEMO' | 'LIVE' | 'CENT_LIVE' | (string & {});

export type BrokerAccountStatus =
  | 'PENDING'
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'ERROR'
  | 'DISABLED'
  | (string & {});

export interface TradingProviderHealthDto {
  provider: BrokerProviderType;
  configured: boolean;
  isSimulated: boolean;
  supportsLiveTrading: boolean;
  message: string;
}

export interface TradingSafetyStatusDto {
  globalTradingEnabled: boolean;
  liveTradingEnabled: boolean;
  demoSimulatedTradingAllowed: boolean;
  emergencyStopActive: boolean;
  emergencyStopReason: string | null;
  activeTradingAccountProvider: BrokerProviderType;
  isSimulatedProvider: boolean;
  providers: TradingProviderHealthDto[];
  disclaimer: string;
}

export interface ConnectAccountPayload {
  accountLogin: string;
  brokerServerCode?: string;
  provider?: BrokerProviderType;
  accountLabel?: string;
  accountType?: 'DEMO' | 'CENT_DEMO';
  currency?: 'USD' | 'USC';
  credentialSecret?: string;
  externalSecretRef?: string;
  enableDemoSimulation?: boolean;
}

export interface BrokerAccountDto {
  id: string;
  userId: string;
  brokerServerId: string;
  brokerServerCode: string;
  brokerServerName: string;
  provider: BrokerProviderType;
  accountLogin: string;
  accountLabel: string | null;
  accountType: BrokerAccountType;
  currency: 'USD' | 'USC' | (string & {});
  isCentAccount: boolean;
  isSimulated: boolean;
  leverage: number | null;
  status: BrokerAccountStatus;
  hasCredentialsStored: boolean;
  credentialRefPresent: boolean;
  encryptionKeyVersion: number | null;
  tradingEnabled: boolean;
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
  /** Strictly keep 64-bit MT5 ticket IDs as strings. */
  positionTicket: string;
  symbol: string;
  side: 'BUY' | 'SELL';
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
  orderType: 'BUY_LIMIT' | 'SELL_LIMIT' | 'BUY_STOP' | 'SELL_STOP';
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
  side: 'BUY' | 'SELL';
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
  currency: 'USD' | 'USC' | (string & {});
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
  currency: 'USD' | 'USC' | (string & {});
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

export interface DisconnectAccountResponse {
  disconnected: true;
  accountId: string;
}

export interface BrokerAccountView {
  id: string;
  provider: string;
  brokerServerCode: string;
  accountLogin: string;
  accountLabel: string | null;
  accountType: 'DEMO' | 'CENT_DEMO' | (string & {});
  currency: 'USD' | 'USC' | (string & {});
  isSimulated: boolean;
  lastBalance: string | null;
  lastEquity: string | null;
  lastMargin: string | null;
  lastFreeMargin: string | null;
  lastMarginLevel: string | null;
  lastPendingOrderCount: number | null;
  lastSyncedAt: string | null;
  dataWarning?: string | null;
}

export interface PositionView {
  /** Strictly keep 64-bit MT5 ticket IDs as strings. */
  ticket: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  volume: string;
  openPrice: string;
  currentPrice: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  profit: string | null;
  openedAt: string | null;
  isSimulated: boolean;
}

export interface EconomicEventView {
  id: string;
  provider: string;
  title: string;
  country: string;
  currency: string;
  category: string;
  impact: 'HIGH' | 'MEDIUM' | 'LOW' | (string & {});
  status: string;
  scheduledAt: string;
  actual: string | null;
  forecast: string | null;
  previous: string | null;
  revisedPrevious: string | null;
  unit: string | null;
  isSimulated: boolean;
}

export interface JournalEntryView {
  id: string;
  brokerAccountId: string | null;
  source: string;
  externalTradeId: string | null;
  symbol: string | null;
  direction: 'BUY' | 'SELL' | null;
  volume: string | null;
  entryPrice: string | null;
  exitPrice: string | null;
  grossProfit: string | null;
  commission: string | null;
  swap: string | null;
  otherFees: string | null;
  netProfit: string | null;
  accountCurrency: string;
  realizedRMultiple: string | null;
  entryDate: string;
  closedAt: string | null;
  title: string;
  notes: string;
  emotion: string | null;
  tags: string[];
  isSimulated: boolean;
}

export interface AnalyticsOverviewView {
  asOf: string;
  currency: string;
  completeness: 'COMPLETE' | 'PARTIAL' | 'EMPTY';
  isSimulated: boolean;
  totalClosedTrades: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  winRatePercent: string | null;
  totalGrossProfit: string;
  totalGrossLoss: string;
  totalNetProfit: string;
  totalCommission: string;
  totalSwap: string;
  totalOtherFees: string;
  profitFactor: string | null;
  profitFactorReason: string | null;
  rExpectancy: string | null;
  monetaryExpectancy: string | null;
  maxRealizedPnlDrawdown: string;
  maxBalanceDrawdownAmount: string | null;
  maxBalanceDrawdownPercent: string | null;
  trueEquityDrawdown: null;
  equityDrawdownNote: string;
  disclaimer: string;
}

export interface MembershipView {
  id: string;
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'NONE' | (string & {});
  source: string;
  telegramSyncStatus: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastSyncedAt: string | null;
}

export interface SignalView {
  id: string;
  symbol: string;
  timeframe: GoldFrame;
  direction: 'BUY' | 'SELL';
  status: string;
  entryPrice: string | null;
  entryLow: string | null;
  entryHigh: string | null;
  stopLoss: string | null;
  tp1: string | null;
  tp2: string | null;
  closedAt: string | null;
  isSimulated: boolean;
  createdAt: string;
}

export interface NotificationView {
  id: string;
  sequence: string;
  category: string;
  type: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export interface NewsAlertRuleView {
  id: string;
  name: string;
  currencies: string[];
  categories: string[];
  minimumImpact: 'LOW' | 'MEDIUM' | 'HIGH';
  reminderOffsetsMinutes: number[];
  channels: Array<'IN_APP' | 'TELEGRAM'>;
  isEnabled: boolean;
}
