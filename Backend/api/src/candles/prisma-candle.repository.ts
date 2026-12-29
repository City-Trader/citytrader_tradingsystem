import {
  MarketDataProviderType,
  OhlcCandle,
  PriceBasis,
  Timeframe,
} from '@bui-help/shared-types';
import { getBucketCloseTimeMsc } from '@bui-help/trading-core';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  CandleRecordInput,
  CandleRepository,
  FindCandlesParams,
} from './candle-repository.interface';

@Injectable()
export class PrismaCandleRepository implements CandleRepository {
  public readonly mode = 'prisma' as const;
  private readonly logger = new Logger(PrismaCandleRepository.name);
  private readonly serverIdCache = new Map<string, string>();
  private readonly symbolIdCache = new Map<string, string>();

  constructor(private readonly prisma: PrismaService) {}

  public async upsertCandles(records: CandleRecordInput[]): Promise<number> {
    if (records.length === 0) {
      return 0;
    }

    const first = records[0];
    const brokerServerId = await this.resolveBrokerServerId(first.brokerServer);
    if (!brokerServerId) {
      this.logger.warn(
        { brokerServer: first.brokerServer, symbol: first.symbol, provider: first.provider },
        'Skipping candle persistence because BrokerServer record is not seeded yet.',
      );
      return 0;
    }

    const symbolId = await this.resolveSymbolId(first.provider, brokerServerId, first.symbol);
    if (!symbolId) {
      this.logger.warn(
        { brokerServer: first.brokerServer, symbol: first.symbol, provider: first.provider },
        'Skipping candle persistence because Symbol record is not seeded yet.',
      );
      return 0;
    }

    const operations = records.map((rec) => {
      const openTimeMsc = rec.candle.time * 1000;
      const closeTimeMsc = getBucketCloseTimeMsc(openTimeMsc, rec.timeframe, rec.session);
      const openTime = new Date(openTimeMsc);
      const closeTime = new Date(closeTimeMsc);
      const digits = rec.digits;

      return this.prisma.candle.upsert({
        where: {
          provider_brokerServerId_symbol_timeframe_openTime: {
            provider: rec.provider,
            brokerServerId,
            symbol: rec.symbol,
            timeframe: rec.timeframe,
            openTime,
          },
        },
        update: {
          open: rec.candle.open.toFixed(digits),
          high: rec.candle.high.toFixed(digits),
          low: rec.candle.low.toFixed(digits),
          close: rec.candle.close.toFixed(digits),
          tickVolume: rec.candle.volume,
          isFinal: rec.candle.isClosed,
          sourceTimestampMsc:
            rec.sourceTimestampMsc !== undefined ? BigInt(rec.sourceTimestampMsc) : undefined,
          ingestionSource: rec.ingestionSource,
        },
        create: {
          provider: rec.provider,
          brokerServerId,
          symbolId,
          symbol: rec.symbol,
          timeframe: rec.timeframe as Timeframe,
          priceBasis: rec.priceBasis as PriceBasis,
          openTime,
          closeTime,
          open: rec.candle.open.toFixed(digits),
          high: rec.candle.high.toFixed(digits),
          low: rec.candle.low.toFixed(digits),
          close: rec.candle.close.toFixed(digits),
          tickVolume: rec.candle.volume,
          isFinal: rec.candle.isClosed,
          sourceTimestampMsc:
            rec.sourceTimestampMsc !== undefined ? BigInt(rec.sourceTimestampMsc) : null,
          ingestionSource: rec.ingestionSource,
        },
      });
    });

    await this.prisma.$transaction(operations);
    return records.length;
  }

  public async findCandles(params: FindCandlesParams): Promise<OhlcCandle[]> {
    const brokerServerId = await this.resolveBrokerServerId(params.brokerServer);
    if (!brokerServerId) {
      return [];
    }

    const rows = await this.prisma.candle.findMany({
      where: {
        provider: params.provider,
        brokerServerId,
        symbol: params.symbol.toUpperCase(),
        timeframe: params.timeframe,
        openTime: {
          ...(params.fromSec !== undefined ? { gte: new Date(params.fromSec * 1000) } : {}),
          ...(params.toSec !== undefined ? { lt: new Date(params.toSec * 1000) } : {}),
        },
      },
      orderBy: { openTime: 'desc' },
      take: params.limit,
    });

    return rows
      .reverse()
      .map((row) => ({
        time: Math.floor(row.openTime.getTime() / 1000),
        open: Number(row.open.toString()),
        high: Number(row.high.toString()),
        low: Number(row.low.toString()),
        close: Number(row.close.toString()),
        volume: row.tickVolume,
        isClosed: row.isFinal,
      }));
  }

  private async resolveBrokerServerId(code: string): Promise<string | null> {
    const cached = this.serverIdCache.get(code);
    if (cached) {
      return cached;
    }
    const server = await this.prisma.brokerServer.findUnique({
      where: { code },
      select: { id: true },
    });
    if (server) {
      this.serverIdCache.set(code, server.id);
      return server.id;
    }
    return null;
  }

  private async resolveSymbolId(
    provider: MarketDataProviderType,
    brokerServerId: string,
    canonicalSymbol: string,
  ): Promise<string | null> {
    const key = `${provider}|${brokerServerId}|${canonicalSymbol}`;
    const cached = this.symbolIdCache.get(key);
    if (cached) {
      return cached;
    }
    const sym = await this.prisma.symbol.findUnique({
      where: {
        provider_brokerServerId_canonicalSymbol: {
          provider,
          brokerServerId,
          canonicalSymbol,
        },
      },
      select: { id: true },
    });
    if (sym) {
      this.symbolIdCache.set(key, sym.id);
      return sym.id;
    }
    return null;
  }
}
