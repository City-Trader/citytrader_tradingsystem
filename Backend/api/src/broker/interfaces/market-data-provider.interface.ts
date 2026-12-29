import {
  ConnectionState,
  MarketDataProviderType,
  OhlcCandle,
  ProviderCapabilities,
  SymbolSpecDto,
  Timeframe,
  TradingSessionConfig,
} from '@bui-help/shared-types';
import { RawTickInput } from '@bui-help/trading-core';

export const MARKET_DATA_PROVIDER = Symbol('MARKET_DATA_PROVIDER');

export type ProviderConnectionEvent = {
  connected: boolean;
  reason?: string;
  reconnected?: boolean;
};

export type TickListener = (tick: RawTickInput) => void;
export type ConnectionListener = (event: ProviderConnectionEvent) => void;

export interface ProviderHealth {
  connected: boolean;
  isSimulated: boolean;
  provider: MarketDataProviderType;
  brokerServer: string;
  capabilities: ProviderCapabilities;
  message: string;
  connectionState?: ConnectionState;
}

export interface MarketDataProvider {
  readonly providerType: MarketDataProviderType;
  readonly brokerServer: string;
  readonly isSimulated: boolean;
  readonly capabilities: ProviderCapabilities;

  connect(): Promise<void>;
  disconnect(): Promise<void>;
  getHealth(): ProviderHealth;

  getSymbols(): Promise<SymbolSpecDto[]>;
  getSymbol(canonicalSymbol: string): Promise<SymbolSpecDto | null>;
  getTradingSession(canonicalSymbol: string): Promise<TradingSessionConfig | null>;
  getHistoricalCandles(
    canonicalSymbol: string,
    timeframe: Timeframe,
    limit: number,
  ): Promise<OhlcCandle[]>;
  getLatestQuote(canonicalSymbol: string): Promise<RawTickInput | null>;

  subscribeTicks(canonicalSymbols: string[]): Promise<void>;
  unsubscribeTicks(canonicalSymbols: string[]): Promise<void>;
  onTick(listener: TickListener): () => void;
  onConnectionChange(listener: ConnectionListener): () => void;
}
