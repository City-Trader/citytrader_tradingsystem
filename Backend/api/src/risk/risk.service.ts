import {
  AverageEntryResponseDto,
  ConnectionState,
  ErrorCode,
  RiskEstimateResponseDto,
  SymbolRiskSpecDto,
} from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { AppException } from '../common/exceptions/app.exception';
import { MarketDataService } from '../market-data/market-data.service';
import { SymbolsService } from '../symbols/symbols.service';
import { CurrencyConversionService } from './currency-conversion.service';
import { AverageEntryRequestDto, RiskEstimateDto } from './dto/risk.dto';
import { PositionSizingService } from './position-sizing.service';

@Injectable()
export class RiskService {
  constructor(
    private readonly symbolsService: SymbolsService,
    private readonly marketData: MarketDataService,
    private readonly conversion: CurrencyConversionService,
    private readonly sizing: PositionSizingService,
  ) {}

  public async getSymbolRiskSpec(symbol: string): Promise<SymbolRiskSpecDto> {
    const spec = await this.symbolsService.getSymbolOrThrow(symbol);
    return {
      symbol: spec.canonicalSymbol,
      brokerSymbol: spec.brokerSymbol,
      brokerServer: spec.brokerServer,
      provider: spec.provider,
      baseCurrency: spec.baseCurrency,
      quoteCurrency: spec.quoteCurrency,
      profitCurrency: spec.quoteCurrency,
      digits: spec.digits,
      point: spec.point,
      tickSize: spec.tickSize,
      tickValue: spec.tickValue,
      lossTickValue: spec.tickValue,
      contractSize: spec.contractSize,
      minLot: spec.minLot,
      maxLot: spec.maxLot,
      lotStep: spec.lotStep,
      defaultSpreadPoints: spec.defaultSpreadPoints,
      commissionPerLot: spec.commissionPerLot,
      isMockSpec: spec.isMockSpec,
      specFreshness: spec.isMockSpec ? 'MOCK' : spec.isStaleSpec ? 'STALE' : 'FRESH',
      updatedAt: spec.specFetchedAt ?? new Date().toISOString(),
    };
  }

  public async estimate(dto: RiskEstimateDto): Promise<RiskEstimateResponseDto> {
    const spec = await this.getSymbolRiskSpec(dto.symbol);
    if (spec.specFreshness === 'STALE') {
      throw new AppException(
        ErrorCode.RISK_SPEC_UNAVAILABLE,
        `Symbol specifications for '${spec.symbol}' are stale and could not be refreshed from broker; refusing risk calculation.`,
        HttpStatus.SERVICE_UNAVAILABLE,
        { symbol: spec.symbol, specFreshness: 'STALE' },
      );
    }
    if (!spec.tickSize || !spec.tickValue || !spec.contractSize) {
      throw new AppException(
        ErrorCode.RISK_SPEC_UNAVAILABLE,
        `Incomplete symbol specifications for '${spec.symbol}'.`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const conv = this.conversion.resolveOrThrow({
      profitCurrency: spec.profitCurrency,
      accountCurrency: dto.accountCurrency,
      accountCurrencyConfirmed: dto.accountCurrencyConfirmed,
      conversionRateToAccount: dto.conversionRateToAccount,
      conversionRateSource: dto.conversionRateSource,
    });

    const marketStatus = this.marketData.getStatus();
    const quote = this.marketData.getLatestQuoteSync(spec.symbol);

    const commissionInAccount =
      dto.includeCommission && spec.commissionPerLot
        ? new Decimal(spec.commissionPerLot).times(new Decimal(conv.quoteToAccountRate)).toFixed(4)
        : undefined;

    const calc = this.sizing.estimate({
      direction: dto.direction,
      mode: dto.mode,
      entryPrice: dto.entryPrice,
      stopLossPrice: dto.stopLossPrice,
      tp1Price: dto.tp1Price,
      tp2Price: dto.tp2Price,
      accountEquity: dto.accountEquity,
      accountCurrency: dto.accountCurrency,
      riskPercentage: dto.riskPercentage,
      fixedRiskAmount: dto.fixedRiskAmount,
      lotSize: dto.lotSize,
      tickSize: spec.tickSize,
      lossTickValueInQuote: spec.lossTickValue,
      quoteToAccountRate: conv.quoteToAccountRate,
      accountToUsdRate: conv.accountToUsdRate,
      minLot: spec.minLot,
      maxLot: spec.maxLot,
      lotStep: spec.lotStep,
      spreadPoints: spec.defaultSpreadPoints,
      pointSize: spec.point,
      commissionPerLotInAccount: commissionInAccount,
      includeSpreadCost: dto.includeSpreadCost,
      includeCommission: dto.includeCommission,
    });

    const warnings = [...calc.warnings];
    if (spec.isMockSpec) {
      warnings.push(
        'Symbol specifications are MOCK development specs — NOT verified official Lirunex specifications.',
      );
    }
    if (
      marketStatus.connectionState === ConnectionState.STALE ||
      marketStatus.connectionState === ConnectionState.DISCONNECTED
    ) {
      warnings.push(
        `Market feed state is ${marketStatus.connectionState}. Entry/spread assumptions may be outdated.`,
      );
    }

    return {
      symbol: spec.symbol,
      brokerSymbol: spec.brokerSymbol,
      brokerServer: spec.brokerServer,
      direction: dto.direction,
      mode: dto.mode,
      accountCurrency: dto.accountCurrency,
      accountEquitySource: dto.accountEquitySource ?? 'MANUAL',
      accountEquity: new Decimal(dto.accountEquity).toFixed(2),
      riskPercentage: calc.riskPercentage,
      riskBudget: calc.riskBudget,
      stopDistance: calc.stopDistance,
      tickDistance: calc.tickDistance,
      spreadCostPerLot: calc.spreadCostPerLot,
      commissionPerLot: calc.commissionPerLot,
      estimatedTotalLossPerLot: calc.estimatedTotalLossPerLot,
      rawLotSize: calc.rawLotSize,
      normalizedLotSize: calc.normalizedLotSize,
      estimatedRisk: calc.estimatedRisk,
      estimatedRiskUsd: calc.estimatedRiskUsd,
      riskRewardRatio: {
        tp1: calc.riskRewardTp1,
        tp2: calc.riskRewardTp2,
      },
      conversion: {
        rateUsed: conv.rateUsed,
        source: conv.source,
        timestamp: conv.timestamp,
      },
      spec: {
        tickSize: spec.tickSize,
        tickValue: spec.tickValue,
        contractSize: spec.contractSize,
        minLot: spec.minLot,
        maxLot: spec.maxLot,
        lotStep: spec.lotStep,
        isMockSpec: spec.isMockSpec,
      },
      quoteStatus: {
        bid: quote?.bid ?? null,
        ask: quote?.ask ?? null,
        spread: quote?.spread ?? null,
        connectionState: marketStatus.connectionState,
        source: marketStatus.provider,
      },
      isSimulated: spec.isMockSpec || marketStatus.isSimulated,
      calculationStatus: calc.status,
      assumptions: calc.assumptions,
      warnings,
      disclaimer:
        'Estimated risk is NOT a guaranteed maximum loss due to market gaps, execution slippage, liquidity, and broker execution conditions. No order is placed by this endpoint.',
    };
  }

  public averageEntry(dto: AverageEntryRequestDto): AverageEntryResponseDto {
    const groups = this.sizing.averageEntry(dto.positions);
    return {
      groups,
      isSimulated: true,
      note: 'Calculated from supplied positions only. Live MT5 positions are deferred to Phase 5.',
    };
  }
}
