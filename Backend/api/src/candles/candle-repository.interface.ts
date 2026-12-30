import { MarketDataProviderType, OhlcCandle, PriceBasis, Timeframe, TradingSessionConfig } from '@bui-help/shared-types';

export const CANDLE_REPOSITORY = Symbol('CANDLE_REPOSITORY');

export interface CandleRecordInput {
  provider: MarketDataProviderType;
  brokerServer: string;
  symbol: string;
  timeframe: Timeframe;
  priceBasis: PriceBasis;
  digits: number;
  session: TradingSessionConfig;
  candle: OhlcCandle;
  sourceTimestampMsc?: number;
  ingestionSource: 'AGGREGATED' | 'HISTORICAL_SYNC' | 'RECONCILED';
}

export interface FindCandlesParams {
  provider: MarketDataProviderType;
  brokerServer: string;
  symbol: string;
  timeframe: Timeframe;
  fromSec?: number;
  toSec?: number;
  limit: number;
}

export interface CandleRepository {
  readonly mode: 'prisma' | 'memory';
  upsertCandles(records: CandleRecordInput[]): Promise<number>;
  findCandles(params: FindCandlesParams): Promise<OhlcCandle[]>;
}
