import {
  IndicatorValueDto,
  IndicatorsResponseDto,
  Timeframe,
} from '@bui-help/shared-types';
import {
  calculateAtr,
  calculateEma,
  calculateRollingHighLow,
  calculateRsi,
  calculateSma,
} from '@bui-help/trading-core';
import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { MarketDataService } from '../market-data/market-data.service';
import { SymbolsService } from '../symbols/symbols.service';

export interface IndicatorRequestParams {
  symbol?: string;
  timeframe?: Timeframe;
  smaPeriod?: number;
  emaPeriod?: number;
  atrPeriod?: number;
  rsiPeriod?: number;
  rollingPeriod?: number;
}

@Injectable()
export class IndicatorsService {
  constructor(
    private readonly config: AppConfigService,
    private readonly symbolsService: SymbolsService,
    private readonly marketData: MarketDataService,
  ) {}

  public async listIndicators(params: IndicatorRequestParams): Promise<IndicatorsResponseDto[]> {
    const specs = params.symbol
      ? [await this.symbolsService.getSymbolOrThrow(params.symbol)]
      : await this.symbolsService.listSymbols({ enabled: true });

    const out: IndicatorsResponseDto[] = [];
    for (const spec of specs) {
      out.push(await this.getIndicatorsForSymbol(spec.canonicalSymbol, params));
    }
    return out;
  }

  public async getIndicatorsForSymbol(
    symbol: string,
    params: IndicatorRequestParams = {},
  ): Promise<IndicatorsResponseDto> {
    const spec = await this.symbolsService.getSymbolOrThrow(symbol);
    const timeframe = params.timeframe ?? Timeframe.M5;
    const snapshot = await this.marketData.getCandlesWithMeta({
      symbol: spec.canonicalSymbol,
      timeframe,
      limit: this.config.candleMaxLimit,
    });

    const priceBasis = snapshot.meta.priceBasis;
    const digits = spec.digits;
    const rawResults = [
      calculateSma(snapshot.candles, params.smaPeriod ?? 20, digits, false),
      calculateEma(snapshot.candles, params.emaPeriod ?? 20, digits, false),
      calculateAtr(snapshot.candles, params.atrPeriod ?? 14, digits, false),
      calculateRsi(snapshot.candles, params.rsiPeriod ?? 14, false),
      calculateRollingHighLow(snapshot.candles, params.rollingPeriod ?? 20, digits, false),
    ];

    const indicators: IndicatorValueDto[] = rawResults.map((r) => ({
      indicator: r.indicator,
      period: r.period,
      priceBasis,
      status: r.status,
      warmupRequired: r.warmupRequired,
      barsAvailable: r.barsAvailable,
      value: r.value !== null ? Number(r.value.toString()) : null,
      ...(r.extra ? { extra: r.extra } : {}),
      candleTime: r.candleTime,
      formula: r.formula,
    }));

    return {
      symbol: spec.canonicalSymbol,
      brokerSymbol: spec.brokerSymbol,
      brokerServer: spec.brokerServer,
      timeframe,
      source: snapshot.meta.source,
      isSimulated: snapshot.meta.isSimulated,
      priceBasis,
      indicators,
      computedAt: new Date().toISOString(),
    };
  }
}
