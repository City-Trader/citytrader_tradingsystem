import { AccountType } from '@bui-help/shared-types';

export const TRADING_ACCOUNT_PROVIDER = Symbol('TRADING_ACCOUNT_PROVIDER');

export interface BrokerAccountSummary {
  accountLogin: string;
  brokerServer: string;
  accountType: AccountType;
  currency: string;
  balance: string;
  equity: string;
  margin: string;
  freeMargin: string;
  leverage: number;
  capturedAtUtc: string;
}

export interface BrokerPosition {
  positionTicket: string; // Preserved as string to avoid JS precision loss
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
}

export interface ExecutionOutcome {
  positionTicket: string;
  status: 'SUCCEEDED' | 'FAILED' | 'UNKNOWN_RECONCILE';
  brokerRetcode?: number;
  brokerDealTicket?: string;
  message?: string;
}

/**
 * Separated Trading Account Provider contract (Phase 5).
 * Live execution is disabled by default and requires explicit authorization,
 * demo validation, ownership checks, preview/confirm, and idempotency.
 */
export interface TradingAccountProvider {
  readonly supportsLiveTrading: boolean;
  getAccountSummary(credentialRef: string): Promise<BrokerAccountSummary>;
  getOpenPositions(credentialRef: string): Promise<BrokerPosition[]>;
  modifyPositionTpSl(
    credentialRef: string,
    positionTicket: string,
    stopLoss: string | null,
    takeProfit: string | null,
    idempotencyKey: string,
  ): Promise<ExecutionOutcome>;
  closePosition(
    credentialRef: string,
    positionTicket: string,
    volume: string | null,
    idempotencyKey: string,
  ): Promise<ExecutionOutcome>;
  reconcileTicket(credentialRef: string, positionTicket: string): Promise<BrokerPosition | null>;
}
