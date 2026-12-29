import { ErrorCode, MarketDataProviderType } from '@bui-help/shared-types';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';

export const METARPC_CLIENT_ADAPTER = Symbol('METARPC_CLIENT_ADAPTER');

export type MetaRpcTradeMode = 'DEMO' | 'CONTEST' | 'REAL' | 'UNKNOWN';

export interface MetaRpcConnectOptions {
  user: number;
  investorPassword: string;
  server: string;
  host: string;
  port: number;
  timeoutSeconds: number;
  name: string;
  /** Stable deterministic UUID v5 or pre-existing authorized terminal GUID. */
  terminalId: string;
  /** Finite lifetime in minutes (never 0 / infinite during POC). */
  expirationMinutes: number;
  /** Always true in Phase 6.1; trading commands are never exposed. */
  readOnly: true;
}

export interface MetaRpcAccountInfo {
  login: number;
  currency: string;
  balance: number;
  equity: number;
  credit: number;
  margin: number;
  freeMargin: number;
  marginLevel: number;
  leverage: number;
  name: string;
  server: string;
  company: string;
  tradeMode: MetaRpcTradeMode;
  tradeModeCode: number;
  /** Broker server time in Unix seconds (server timezone). */
  serverTime: number;
  /** Optional explicit UTC server time in Unix seconds. */
  serverTimeUtc?: number;
  /** Current offset reported by broker: server_time = utc + utcServerShiftMinutes * 60. */
  utcServerShiftMinutes?: number;
  /** Raw account-level trading permission from AccountSummary. */
  accountTradeAllowed?: boolean;
  /** Raw Expert Advisor trading permission from AccountSummary. */
  accountTradeExpert?: boolean;
  /** Whether the MT5 terminal reports connection to the broker trade server. */
  terminalConnected?: boolean;
  /** Raw terminal-level AutoTrading/trading permission from AccountSummary. */
  terminalTradeAllowed?: boolean;
  /** Optional read-only investor indicator when provided by upstream API. */
  isInvestor?: boolean;
  /** Broker margin accounting mode (e.g. MRPC_ACCOUNT_MARGIN_MODE_RETAIL_HEDGING). */
  marginMode?: string;
}

export interface MetaRpcHealthCheck {
  isAlive: boolean;
  hasAuthorizationError: boolean;
  apiIsAlive: boolean;
  terminalConnected: boolean;
}

export interface MetaRpcConnectState {
  state: string;
  isConnected: boolean;
  isAlive: boolean;
  apiIsAlive: boolean;
  server: string;
  account: number;
  sessionChangedDuringCall: boolean;
  commandQueues?: number;
  commandQueuesRunning?: number;
  connectionSession?: number;
  connectedSince?: string;
  timestamp?: string;
  errorMessage?: string;
}

export interface MetaRpcAttachResult {
  connectState: MetaRpcConnectState;
  health: MetaRpcHealthCheck;
  account: MetaRpcAccountInfo;
}

export interface MetaRpcQuote {
  symbol: string;
  bid: number;
  ask: number;
  last?: number;
  volume?: number;
  /** Tick timestamp in Unix milliseconds (UTC when reported). */
  time: number;
  flags?: number;
}

export interface MetaRpcBar {
  /** Bar open time in Unix seconds (broker server timezone). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume: number;
  spread: number;
  realVolume?: number;
  /** Explicit bar open time in Unix seconds (UTC); preferred over `time`. */
  timeUtc?: number;
}

export interface MetaRpcSymbolParams {
  name: string;
  digits: number;
  point: number;
  bid: number;
  ask: number;
  spread: number;
  contractSize: number;
  tickSize: number;
  tickValue: number;
  volumeMin: number;
  volumeMax: number;
  volumeStep: number;
  volumeLimit?: number;
  swapLong?: number;
  swapShort?: number;
  stopsLevel?: number;
  freezeLevel?: number;
  currencyBase?: string;
  currencyProfit?: string;
  currencyMargin?: string;
  description?: string;
  visible?: boolean;
  selected?: boolean;
  exists?: boolean;
}

export interface MetaRpcPosition {
  ticket: string;
  symbol: string;
  /** 0 = BUY, 1 = SELL */
  type: number;
  volume: number;
  priceOpen: number;
  priceCurrent: number;
  stopLoss: number;
  takeProfit: number;
  swap: number;
  profit: number;
  commission: number;
  magic: string | null;
  comment: string | null;
  openTime: number;
  openTimeUtc?: number;
}

export interface MetaRpcPendingOrder {
  ticket: string;
  symbol: string;
  type: number;
  state: number;
  volumeInitial: number;
  volumeCurrent: number;
  priceOpen: number;
  priceCurrent: number;
  stopLoss: number;
  takeProfit: number;
  magic: string | null;
  comment: string | null;
  timeSetup: number;
  timeSetupUtc?: number;
  timeExpiration: number;
  timeExpirationUtc?: number;
}

export interface MetaRpcHistoryPosition {
  ticket: string;
  symbol: string;
  /** 0 = BUY, 1 = SELL */
  type: number;
  volume: number;
  openTime: number;
  closeTime: number;
  openTimeUtc?: number;
  closeTimeUtc?: number;
  openPrice: number;
  closePrice: number;
  stopLoss: number;
  takeProfit: number;
  profit: number;
  commission: number;
  swap: number;
  fee: number;
  magic: string | null;
  comment: string | null;
}

export interface MetaRpcHistoryDeal {
  ticket: string;
  symbol: string;
  /** 0 = BUY, 1 = SELL, 2 = BALANCE, ... */
  type: number;
  /** 0 = IN, 1 = OUT, 2 = INOUT, 3 = OUT_BY */
  entry: number;
  volume: number;
  price: number;
  profit: number;
  commission: number;
  swap: number;
  fee: number;
  positionId: string;
  comment: string | null;
  time: number;
  timeUtc?: number;
}

export interface MetaRpcSubscription {
  unsubscribe(): void;
}

export type MetaRpcTimeframeCode = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1';

/**
 * Restricted read-only facade contract for the MetaRPC NodeMT5 SDK.
 *
 * Security & Architecture Guarantees:
 *  - Intentionally omits placeOrder, modifyOrder, closeOrder, checkOrder,
 *    and openDemoAccount so controllers, workers, and strategy modules can
 *    never mutate broker state or provision billable demo accounts.
 *  - Decoupled from @metarpc/nodemt5 so Phase 6.1 builds and tests cleanly
 *    until the upstream repository LICENSE discrepancy is resolved.
 */
export interface MetaRpcReadOnlyClient {
  readonly adapterKind:
    | 'UNAVAILABLE_LICENSE_GATE'
    | 'MOCK'
    | 'OFFICIAL_SDK'
    | 'OFFICIAL_REST_API';
  connect(options: MetaRpcConnectOptions): Promise<boolean>;
  /** Attaches to an already-running terminal via read-only GET endpoints without calling ConnectEx. */
  attachExistingTerminal?(terminalId: string): Promise<MetaRpcAttachResult>;
  disconnect(deleteOnDisconnect: boolean): Promise<void>;
  closeChannelOnly(): void;
  getAccountSummary(): Promise<MetaRpcAccountInfo>;
  getSymbolParamsMany(): Promise<MetaRpcSymbolParams[]>;
  getSymbolParams(brokerSymbol: string): Promise<MetaRpcSymbolParams | null>;
  getSymbolSessionQuote?(
    brokerSymbol: string,
    dayOfWeek: number,
    sessionIndex?: number,
  ): Promise<{ from: string; to: string } | null>;
  ensureSymbol(brokerSymbol: string, waitMs?: number): Promise<MetaRpcQuote>;
  getSymbolTick(brokerSymbol: string): Promise<MetaRpcQuote>;
  priceHistory(
    brokerSymbol: string,
    timeframe: MetaRpcTimeframeCode,
    opts: { fromUtcSec?: number; toUtcSec?: number; maxBars?: number },
  ): Promise<MetaRpcBar[]>;
  streamTicks(
    brokerSymbols: string[],
    onTick: (quote: MetaRpcQuote) => void,
    onError: (err: Error) => void,
  ): MetaRpcSubscription;
  getOpenedOrders(): Promise<{
    positions: MetaRpcPosition[];
    orders: MetaRpcPendingOrder[];
  }>;
  getPositionsHistory(
    fromUtcOrServer: Date,
    toUtcOrServer: Date,
    opts?: { page?: number; perPage?: number },
  ): Promise<MetaRpcHistoryPosition[]>;
  getOrderHistory(
    fromUtcOrServer: Date,
    toUtcOrServer: Date,
    opts?: { page?: number; perPage?: number },
  ): Promise<{ deals: MetaRpcHistoryDeal[] }>;
}

/**
 * Default fail-closed adapter used while the MetaRPC/NodeMT5 root LICENSE file
 * discrepancy (package.json states MIT; repo root has no LICENSE file) remains unresolved.
 */
export class MetaRpcSdkUnavailableAdapter implements MetaRpcReadOnlyClient {
  public readonly adapterKind = 'UNAVAILABLE_LICENSE_GATE' as const;

  private fail(): never {
    throw new AppException(
      ErrorCode.PROVIDER_NOT_CONFIGURED,
      'MetaRPC official SDK (@metarpc/nodemt5) is not installed yet: awaiting upstream LICENSE clarification and owner approval.',
      HttpStatus.SERVICE_UNAVAILABLE,
      {
        provider: MarketDataProviderType.METARPC,
        blocker: 'SDK_LICENSE_REVIEW_REQUIRED',
      },
    );
  }

  public async connect(): Promise<boolean> {
    this.fail();
  }
  public async disconnect(): Promise<void> {
    // No active connection.
  }
  public closeChannelOnly(): void {
    // No active channel.
  }
  public async getAccountSummary(): Promise<MetaRpcAccountInfo> {
    this.fail();
  }
  public async getSymbolParamsMany(): Promise<MetaRpcSymbolParams[]> {
    this.fail();
  }
  public async getSymbolParams(): Promise<MetaRpcSymbolParams | null> {
    this.fail();
  }
  public async ensureSymbol(): Promise<MetaRpcQuote> {
    this.fail();
  }
  public async getSymbolTick(): Promise<MetaRpcQuote> {
    this.fail();
  }
  public async priceHistory(): Promise<MetaRpcBar[]> {
    this.fail();
  }
  public streamTicks(): MetaRpcSubscription {
    this.fail();
  }
  public async getOpenedOrders(): Promise<{
    positions: MetaRpcPosition[];
    orders: MetaRpcPendingOrder[];
  }> {
    this.fail();
  }
  public async getPositionsHistory(): Promise<MetaRpcHistoryPosition[]> {
    this.fail();
  }
  public async getOrderHistory(): Promise<{ deals: MetaRpcHistoryDeal[] }> {
    this.fail();
  }
}

export function redactMetaRpcSecretText(raw: string, secrets: Array<string | undefined>): string {
  let out = raw;
  for (const s of secrets) {
    const trimmed = s?.trim();
    if (trimmed && trimmed.length >= 4) {
      out = out.split(trimmed).join('[REDACTED]');
    }
  }
  return out;
}
