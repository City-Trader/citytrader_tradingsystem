import {
  ConnectionState,
  MarketDataProviderType,
  MarketStatus,
  PriceBasis,
  SignalStatus,
  Timeframe,
} from './enums';
import {
  AccountPositionsResponseDto,
  BrokerAccountDto,
  TradeActionDto,
} from './accounts-trading';
import { NormalizedQuote, OhlcCandle } from './market';
import { KeyLevelsDto, SignalDto } from './signals-risk';

export const WS_NAMESPACES = {
  MARKET: '/market',
  ACCOUNT: '/account',
  SIGNALS: '/signals',
  NOTIFICATIONS: '/notifications',
} as const;

export const WS_EVENTS = {
  // Client -> Server (/market)
  MARKET_SUBSCRIBE: 'market:subscribe',
  MARKET_UNSUBSCRIBE: 'market:unsubscribe',
  MARKET_SYNC: 'market:sync',
  MARKET_HEARTBEAT: 'market:heartbeat',

  // Server -> Client (/market)
  MARKET_QUOTE: 'market:quote',
  MARKET_CANDLE: 'market:candle',
  MARKET_CANDLE_CORRECTED: 'market:candle-corrected',
  MARKET_KEY_LEVELS: 'market:key-levels',
  MARKET_STATUS: 'market:status',
  MARKET_ERROR: 'market:error',

  // Client -> Server (/signals)
  SIGNALS_SUBSCRIBE: 'signals:subscribe',
  SIGNALS_UNSUBSCRIBE: 'signals:unsubscribe',
  SIGNALS_SYNC: 'signals:sync',
  SIGNALS_HEARTBEAT: 'signals:heartbeat',

  // Server -> Client (/signals)
  SIGNALS_CREATED: 'signals:created',
  SIGNALS_UPDATED: 'signals:updated',
  SIGNALS_CANCELLED: 'signals:cancelled',
  SIGNALS_EXPIRED: 'signals:expired',
  SIGNALS_STATUS: 'signals:status',
  SIGNALS_ERROR: 'signals:error',

  // Client -> Server (/account)
  ACCOUNT_SUBSCRIBE: 'account:subscribe',
  ACCOUNT_UNSUBSCRIBE: 'account:unsubscribe',
  ACCOUNT_SYNC_REQUEST: 'account:sync',
  ACCOUNT_HEARTBEAT: 'account:heartbeat',

  // Server -> Client (/account)
  ACCOUNT_UPDATED: 'account:updated',
  ACCOUNT_POSITIONS_UPDATED: 'account:positions',
  ACCOUNT_TRADE_ACTION_UPDATED: 'account:trade-action',
  ACCOUNT_DELETED: 'account:deleted',
  ACCOUNT_STATUS: 'account:status',
  ACCOUNT_ERROR: 'account:error',

  // Client -> Server (/notifications)
  NOTIFICATIONS_SYNC_REQUEST: 'notifications:sync',
  NOTIFICATIONS_HEARTBEAT: 'notifications:heartbeat',

  // Server -> Client (/notifications)
  NOTIFICATIONS_CREATED: 'notifications:created',
  NOTIFICATIONS_UPDATED: 'notifications:updated',
  NOTIFICATIONS_UNREAD_COUNT: 'notifications:unread-count',
  NOTIFICATIONS_SYNC: 'notifications:sync',
  NEWS_UPCOMING: 'news:upcoming',
  NEWS_RELEASED: 'news:released',
  MEMBERSHIP_UPDATED: 'membership:updated',
  SYSTEM_STATUS: 'system:status',

  // Auth-gated future namespace status
  NAMESPACE_STATUS: 'namespace:status',
} as const;

export interface MarketSubscribeRequest {
  symbol: string;
  timeframe: Timeframe;
  lastSequence?: number;
}

export interface MarketUnsubscribeRequest {
  symbol: string;
  timeframe: Timeframe;
}

export interface MarketSyncRequest {
  symbol: string;
  timeframe: Timeframe;
  sinceSequence?: number;
  sinceCandleTime?: number;
}

export interface MarketHeartbeatRequest {
  clientTimeMsc?: number;
}

export interface MarketQuoteEvent extends NormalizedQuote {
  brokerSymbol: string;
  brokerServer: string;
  digits: number;
  connectionState: ConnectionState;
  isSimulated: boolean;
  sequence: number;
}

export interface MarketCandleEvent {
  symbol: string;
  timeframe: Timeframe;
  sequence: number;
  isClosed: boolean;
  source: MarketDataProviderType;
  marketStatus: MarketStatus;
  connectionState: ConnectionState;
  isSimulated: boolean;
  priceBasis: PriceBasis;
  candle: OhlcCandle;
  /** Set true on post-close correction metadata so strategy evaluators never re-fire duplicate signals. */
  isReconciliation?: boolean;
}

export interface MarketCandleCorrectionDiff {
  field: 'open' | 'high' | 'low' | 'close' | 'volume';
  generated: number;
  reference: number;
  diff: number;
}

export interface MarketCandleCorrectedEvent {
  symbol: string;
  timeframe: Timeframe;
  source: MarketDataProviderType;
  brokerServer: string;
  priceBasis: PriceBasis;
  reason: 'BROKER_HISTORY_RECONCILIATION';
  previous: OhlcCandle;
  corrected: OhlcCandle;
  diffs: MarketCandleCorrectionDiff[];
  reconciledAt: string;
}

export interface MarketStatusEvent {
  provider: MarketDataProviderType;
  brokerServer: string;
  connectionState: ConnectionState;
  marketStatus: MarketStatus;
  isSimulated: boolean;
  quoteAgeMs: number | null;
  feedLatencyMs: number;
  serverEpoch: string;
  updatedAt: string;
  message: string;
}

export interface WsAckError {
  ok: false;
  error: {
    code: string;
    message: string;
  };
}

export interface MarketSubscribeAckSuccess {
  ok: true;
  subscriptionKey: string;
  symbol: string;
  timeframe: Timeframe;
  source: MarketDataProviderType;
  isSimulated: boolean;
  connectionState: ConnectionState;
  marketStatus: MarketStatus;
  priceBasis: PriceBasis;
  serverEpoch: string;
  latestSequence: number;
  snapshotRequired: boolean;
  latestQuote: NormalizedQuote | null;
  latestCandle: OhlcCandle | null;
  replayedEvents: MarketCandleEvent[];
}

export type MarketSubscribeAck = MarketSubscribeAckSuccess | WsAckError;

export interface MarketUnsubscribeAckSuccess {
  ok: true;
  subscriptionKey: string;
}

export type MarketUnsubscribeAck = MarketUnsubscribeAckSuccess | WsAckError;

export interface MarketSyncAckSuccess {
  ok: true;
  symbol: string;
  timeframe: Timeframe;
  serverEpoch: string;
  latestSequence: number;
  snapshotRequired: boolean;
  connectionState: ConnectionState;
  marketStatus: MarketStatus;
  source: MarketDataProviderType;
  isSimulated: boolean;
  events: MarketCandleEvent[];
  missedCandles: OhlcCandle[];
  latestCandle: OhlcCandle | null;
}

export type MarketSyncAck = MarketSyncAckSuccess | WsAckError;

export interface MarketHeartbeatAck {
  ok: true;
  serverTimeMsc: number;
  clientTimeMsc: number | null;
  connectionState: ConnectionState;
  marketStatus: MarketStatus;
  source: MarketDataProviderType;
  activeSubscriptions: number;
}

export interface MarketKeyLevelsEvent {
  reason: 'SESSION_ROLLOVER' | 'NEW_HIGH' | 'NEW_LOW' | 'RECONCILIATION' | 'STATUS_CHANGE';
  keyLevels: KeyLevelsDto;
}

export interface SignalsSubscribeRequest {
  symbol: string;
  timeframe?: Timeframe;
  strategyId?: string;
  lastSequence?: number;
}

export interface SignalsUnsubscribeRequest {
  symbol: string;
  timeframe?: Timeframe;
  strategyId?: string;
}

export interface SignalsSyncRequest {
  symbol: string;
  timeframe?: Timeframe;
  strategyId?: string;
  sinceSequence?: number;
}

export interface SignalStreamEvent {
  type:
    | 'signals:created'
    | 'signals:updated'
    | 'signals:cancelled'
    | 'signals:expired';
  eventId: string;
  sequence: number;
  cursor: string;
  source: MarketDataProviderType;
  isSimulated: boolean;
  fromStatus: SignalStatus | null;
  toStatus: SignalStatus;
  reason: string;
  signal: SignalDto;
  emittedAt: string;
}

export interface SignalsSubscribeAckSuccess {
  ok: true;
  subscriptionKey: string;
  symbol: string;
  timeframe: Timeframe | null;
  strategyId: string | null;
  serverEpoch: string;
  latestSequence: number;
  snapshotRequired: boolean;
  isSimulated: boolean;
  activeSignals: SignalDto[];
  replayedEvents: SignalStreamEvent[];
}

export type SignalsSubscribeAck = SignalsSubscribeAckSuccess | WsAckError;

export interface SignalsSyncAckSuccess {
  ok: true;
  symbol: string;
  serverEpoch: string;
  latestSequence: number;
  snapshotRequired: boolean;
  isSimulated: boolean;
  events: SignalStreamEvent[];
}

export type SignalsSyncAck = SignalsSyncAckSuccess | WsAckError;

export interface AccountSubscribeRequest {
  accountId: string;
}

export interface AccountUnsubscribeRequest {
  accountId: string;
}

export interface AccountStreamEvent {
  type:
    | 'account:updated'
    | 'account:positions'
    | 'account:trade-action'
    | 'account:deleted';
  accountId: string;
  userId: string;
  sequence: number;
  isSimulated: boolean;
  emittedAt: string;
  account?: BrokerAccountDto;
  positions?: AccountPositionsResponseDto;
  tradeAction?: TradeActionDto;
}

export interface AccountSubscribeAckSuccess {
  ok: true;
  subscriptionKey: string;
  accountId: string;
  serverEpoch: string;
  latestSequence: number;
  isSimulated: boolean;
  account: BrokerAccountDto;
  positions: AccountPositionsResponseDto;
}

export type AccountSubscribeAck = AccountSubscribeAckSuccess | WsAckError;
