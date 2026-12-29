import { OhlcCandle } from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import {
  CandleRecordInput,
  CandleRepository,
  FindCandlesParams,
} from './candle-repository.interface';

/**
 * Explicit non-production in-memory candle repository.
 * Allowed ONLY when MARKET_STORE_DRIVER=memory and NODE_ENV != production.
 */
@Injectable()
export class MemoryCandleRepository implements CandleRepository {
  public readonly mode = 'memory' as const;
  private readonly maxPerSeries = 3000;
  private readonly series = new Map<string, Map<number, OhlcCandle>>();

  public async upsertCandles(records: CandleRecordInput[]): Promise<number> {
    for (const rec of records) {
      const key = `${rec.provider}|${rec.brokerServer}|${rec.symbol.toUpperCase()}|${rec.timeframe}`;
      let map = this.series.get(key);
      if (!map) {
        map = new Map<number, OhlcCandle>();
        this.series.set(key, map);
      }
      map.set(rec.candle.time, { ...rec.candle });

      if (map.size > this.maxPerSeries) {
        const sortedTimes = Array.from(map.keys()).sort((a, b) => a - b);
        const excess = sortedTimes.length - this.maxPerSeries;
        for (let i = 0; i < excess; i += 1) {
          map.delete(sortedTimes[i]);
        }
      }
    }
    return records.length;
  }

  public async findCandles(params: FindCandlesParams): Promise<OhlcCandle[]> {
    const key = `${params.provider}|${params.brokerServer}|${params.symbol.toUpperCase()}|${params.timeframe}`;
    const map = this.series.get(key);
    if (!map) {
      return [];
    }
    let bars = Array.from(map.values()).sort((a, b) => a.time - b.time);
    if (params.fromSec !== undefined) {
      const from = params.fromSec;
      bars = bars.filter((c) => c.time >= from);
    }
    if (params.toSec !== undefined) {
      const to = params.toSec;
      bars = bars.filter((c) => c.time < to);
    }
    if (bars.length > params.limit) {
      bars = bars.slice(bars.length - params.limit);
    }
    return bars.map((b) => ({ ...b }));
  }
}
