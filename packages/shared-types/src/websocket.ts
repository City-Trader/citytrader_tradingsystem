import {
  ConnectionState,
  MarketDataProviderType,
  MarketStatus,
  PriceBasis,
  Timeframe,
} from './enums';
import { NormalizedQuote, OhlcCandle } from './market';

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
  MARKET_STATUS: 'market:status',
  MARKET_ERROR: 'market:error',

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
