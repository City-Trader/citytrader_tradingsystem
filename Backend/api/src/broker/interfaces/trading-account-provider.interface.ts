import {
  AccountHistoryItemDto,
  AccountType,
  MarketDataProviderType,
  PendingOrderDto,
  PositionSide,
} from '@bui-help/shared-types';

export const TRADING_ACCOUNT_PROVIDER = Symbol('TRADING_ACCOUNT_PROVIDER');

export interface QuoteHint {
  bid: number;
  ask: number;
  digits?: number;
  timeMsc?: number;
}

export interface BrokerAccountSummary {
  accountLogin: string;
  brokerServer: string;
  accountType: AccountType;
  currency: string;
  balance: string;
  equity: string;
  margin: string;
  freeMargin: string;
  marginLevel?: string | null;
  leverage: number;
  isSimulated: boolean;
  capturedAtUtc: string;
}

export interface BrokerPosition {
  positionTicket: string; // Preserved as string to avoid JS precision loss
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
  isSimulated: boolean;
}

export interface ExecutionOutcome {
  positionTicket: string;
  status: 'SUCCEEDED' | 'FAILED' | 'UNKNOWN_RECONCILE';
  brokerRetcode?: number;
  brokerDealTicket?: string;
  message?: string;
}

export interface TradingProviderHealth {
  provider: MarketDataProviderType;
  configured: boolean;
  isSimulated: boolean;
  supportsLiveTrading: boolean;
  message: string;
}

/**
 * Separated Trading Account Provider contract (Phase 5).
 * Live execution is disabled by default and requires explicit authorization,
 * demo validation, ownership checks, preview/confirm, and idempotency.
 */
export interface TradingAccountProvider {
  readonly providerType: MarketDataProviderType;
  readonly isSimulated: boolean;
  readonly supportsLiveTrading: boolean;

  getHealth(): TradingProviderHealth;

  getAccountSummary(
    credentialRef: string,
    options?: {
      accountLogin?: string;
      brokerServer?: string;
      accountType?: AccountType;
      currency?: string;
      quoteHint?: QuoteHint | null;
    },
  ): Promise<BrokerAccountSummary>;

  getOpenPositions(
    credentialRef: string,
    options?: {
      accountLogin?: string;
      currency?: string;
      quoteHint?: QuoteHint | null;
    },
  ): Promise<BrokerPosition[]>;

  getPendingOrders(credentialRef: string): Promise<PendingOrderDto[]>;

  getTradeHistory(credentialRef: string): Promise<AccountHistoryItemDto[]>;

  modifyPositionTpSl(
    credentialRef: string,
    positionTicket: string,
    stopLoss: string | null,
    takeProfit: string | null,
    idempotencyKey: string,
    options?: { quoteHint?: QuoteHint | null },
  ): Promise<ExecutionOutcome>;

  closePosition(
    credentialRef: string,
    positionTicket: string,
    volume: string | null,
    idempotencyKey: string,
    options?: { quoteHint?: QuoteHint | null },
  ): Promise<ExecutionOutcome>;

  reconcileTicket(credentialRef: string, positionTicket: string): Promise<BrokerPosition | null>;
}
