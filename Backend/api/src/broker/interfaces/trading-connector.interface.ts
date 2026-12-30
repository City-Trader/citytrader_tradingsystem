import {
  AccountConnectionDto,
  AccountConnectionMethod,
  BrokerAccountDto,
  BrokerPositionDto,
  EaExecutionRequestDto,
  EaPendingOrderType,
  EaSymbolSpecDto,
  MarketDataProviderType,
  PendingOrderDto,
  PositionSide,
} from '@bui-help/shared-types';

export interface ConnectorAccountContext {
  accountId: string;
  userId: string;
  provider: MarketDataProviderType;
  connectionMethod: AccountConnectionMethod;
  accountLogin: string;
  brokerServerCode: string;
  isSimulated: boolean;
}

export interface ConnectorQuoteDto {
  canonicalSymbol: 'XAUUSD';
  brokerSymbol: string;
  bid: string;
  ask: string;
  spreadPoints: string;
  marketOpen: boolean;
  capturedAtUtc: string;
}

export interface MarketOrderCommandInput {
  userId: string;
  accountId: string;
  side: PositionSide;
  volume: string;
  stopLoss?: string | null;
  takeProfit?: string | null;
  deviationPoints?: number;
  idempotencyKey: string;
  correlationId: string;
}

export interface PendingOrderCommandInput {
  userId: string;
  accountId: string;
  orderType: EaPendingOrderType;
  volume: string;
  price: string;
  stopLoss?: string | null;
  takeProfit?: string | null;
  deviationPoints?: number;
  idempotencyKey: string;
  correlationId: string;
}

export interface ModifyPendingOrderInput {
  userId: string;
  accountId: string;
  orderTicket: string;
  price?: string | null;
  stopLoss?: string | null;
  takeProfit?: string | null;
  idempotencyKey: string;
  correlationId: string;
}

export interface ModifyPositionInput {
  userId: string;
  accountId: string;
  positionTicket: string;
  stopLoss?: string | null;
  takeProfit?: string | null;
  idempotencyKey: string;
  correlationId: string;
}

export interface ClosePositionInput {
  userId: string;
  accountId: string;
  positionTicket: string;
  volume?: string | null;
  idempotencyKey: string;
  correlationId: string;
}

/**
 * Provider-independent per-account TradingConnector contract (Phase 1).
 * Cloud connectors remain deferred; EA_BRIDGE implements DEMO-only execution
 * routed through the user's own MT5 terminal.
 */
export interface TradingConnector {
  readonly connectionMethod: AccountConnectionMethod;
  readonly providerType: MarketDataProviderType;

  connect(ctx: ConnectorAccountContext): Promise<AccountConnectionDto | null>;
  disconnect(ctx: ConnectorAccountContext, correlationId: string): Promise<void>;
  getConnectionStatus(ctx: ConnectorAccountContext): Promise<AccountConnectionDto | null>;
  getAccountInfo(ctx: ConnectorAccountContext): Promise<BrokerAccountDto>;
  getPositions(ctx: ConnectorAccountContext): Promise<BrokerPositionDto[]>;
  getPendingOrders(ctx: ConnectorAccountContext): Promise<PendingOrderDto[]>;
  getSymbolSpecification(ctx: ConnectorAccountContext, symbol: string): Promise<EaSymbolSpecDto | null>;
  getQuote(ctx: ConnectorAccountContext, symbol: string): Promise<ConnectorQuoteDto | null>;
  executeMarketOrder(input: MarketOrderCommandInput): Promise<EaExecutionRequestDto>;
  placePendingOrder(input: PendingOrderCommandInput): Promise<EaExecutionRequestDto>;
  cancelPendingOrder(
    userId: string,
    accountId: string,
    orderTicket: string,
    idempotencyKey: string,
    correlationId: string,
  ): Promise<EaExecutionRequestDto>;
  modifyPendingOrder(input: ModifyPendingOrderInput): Promise<EaExecutionRequestDto>;
  modifyPosition(input: ModifyPositionInput): Promise<EaExecutionRequestDto>;
  closePosition(input: ClosePositionInput): Promise<EaExecutionRequestDto>;
  partialClosePosition(input: ClosePositionInput): Promise<EaExecutionRequestDto>;
  reconcileExecution(
    userId: string,
    accountId: string,
    requestId: string,
    correlationId: string,
  ): Promise<EaExecutionRequestDto>;
}
