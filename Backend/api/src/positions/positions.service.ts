import {
  AccountExposureDto,
  AccountExposureSymbolDto,
  AccountHistoryItemDto,
  AccountPositionsResponseDto,
  BrokerPositionDto,
  MarketDataProviderType,
  PendingOrderDto,
  PositionSide,
  isAuthorizedGoldSymbol,
} from '@bui-help/shared-types';
import { calculateWeightedAverageEntry } from '@bui-help/trading-core';
import { Inject, Injectable, Optional } from '@nestjs/common';
import Decimal from 'decimal.js';
import { AccountsService } from '../accounts/accounts.service';
import {
  BROKER_ACCOUNT_REPOSITORY,
  BrokerAccountRepository,
} from '../accounts/broker-account-repository.interface';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import {
  TRADING_ACCOUNT_PROVIDER,
  TradingAccountProvider,
} from '../broker/interfaces/trading-account-provider.interface';
import {
  EA_BRIDGE_REPOSITORY,
  EaBridgeRepository,
} from '../ea-bridge/ea-bridge-repository.interface';
import { SymbolsService } from '../symbols/symbols.service';

@Injectable()
export class PositionsService {
  constructor(
    private readonly accounts: AccountsService,
    @Inject(BROKER_ACCOUNT_REPOSITORY) private readonly repo: BrokerAccountRepository,
    @Inject(TRADING_ACCOUNT_PROVIDER) private readonly provider: TradingAccountProvider,
    private readonly symbolsService: SymbolsService,
    @Optional() @Inject(EA_BRIDGE_REPOSITORY) private readonly eaRepo?: EaBridgeRepository,
  ) {}

  public async getPositions(
    principal: AuthenticatedPrincipal,
    accountId: string,
    correlationId: string,
    options?: { refresh?: boolean; symbol?: string; side?: PositionSide },
  ): Promise<AccountPositionsResponseDto> {
    let acc = await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    if (options?.refresh && acc.isSimulated) {
      await this.accounts.syncAccount(principal, accountId, correlationId);
      acc = await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    }

    const eaConn =
      acc.provider === MarketDataProviderType.EA_BRIDGE && this.eaRepo
        ? await this.eaRepo.getConnection(acc.id)
        : null;
    const verifiedBrokerSymbol = eaConn?.brokerSymbol ?? null;

    const snapshots = await this.repo.getOpenPositions(acc.id, acc.userId);
    let positions: BrokerPositionDto[] = snapshots.map((s) => ({
      positionTicket: s.positionTicket,
      symbol: s.symbol,
      side: s.side,
      volume: s.volume,
      openPrice: s.openPrice,
      currentPrice: s.currentPrice,
      stopLoss: s.stopLoss,
      takeProfit: s.takeProfit,
      swap: s.swap,
      commission: s.commission,
      profit: s.profit,
      magicNumber: s.magicNumber,
      comment: s.comment,
      openedAtUtc: s.openedAt.toISOString(),
      capturedAtUtc: s.capturedAt.toISOString(),
      isSimulated: acc.isSimulated,
    }));

    if (options?.symbol) {
      const sym = options.symbol.trim().toUpperCase();
      positions = positions.filter((p) =>
        sym === 'XAUUSD'
          ? isAuthorizedGoldSymbol(p.symbol, verifiedBrokerSymbol)
          : p.symbol.trim().toUpperCase() === sym,
      );
    }
    if (options?.side) {
      positions = positions.filter((p) => p.side === options.side);
    }

    let pendingOrders: PendingOrderDto[] = [];
    if (acc.isSimulated && acc.credentialRef && this.provider.isSimulated) {
      pendingOrders = await this.provider.getPendingOrders(acc.credentialRef);
    } else if (acc.provider === MarketDataProviderType.EA_BRIDGE && this.eaRepo) {
      pendingOrders = await this.eaRepo.getPendingOrders(acc.id, acc.userId);
    }

    const avgGroups =
      positions.length > 0
        ? calculateWeightedAverageEntry(
            positions.map((p) => ({
              symbol: isAuthorizedGoldSymbol(p.symbol, verifiedBrokerSymbol) ? 'XAUUSD' : p.symbol,
              direction: p.side,
              volume: p.volume,
              entryPrice: p.openPrice,
            })),
          )
        : [];

    const buyGroup = avgGroups.find((g) => g.direction === 'BUY');
    const sellGroup = avgGroups.find((g) => g.direction === 'SELL');
    const totalProfit = positions.reduce((s, p) => s.plus(p.profit), new Decimal(0));
    const totalSwap = positions.reduce((s, p) => s.plus(p.swap), new Decimal(0));
    const totalCommission = positions.reduce((s, p) => s.plus(p.commission), new Decimal(0));
    const buyPositions = positions.filter((p) => p.side === PositionSide.BUY);
    const sellPositions = positions.filter((p) => p.side === PositionSide.SELL);

    return {
      accountId: acc.id,
      accountLogin: acc.accountLogin,
      brokerServerCode: acc.brokerServerCode,
      currency: acc.currency,
      isSimulated: acc.isSimulated,
      lastSyncedAt: acc.lastSyncedAt?.toISOString() ?? null,
      balance: acc.lastBalance,
      equity: acc.lastEquity,
      margin: acc.lastMargin,
      freeMargin: acc.lastFreeMargin,
      positions,
      pendingOrders,
      summary: {
        totalOpenPositions: positions.length,
        buyCount: buyPositions.length,
        sellCount: sellPositions.length,
        totalBuyVolume: buyPositions.reduce((s, p) => s.plus(p.volume), new Decimal(0)).toFixed(2),
        totalSellVolume: sellPositions.reduce((s, p) => s.plus(p.volume), new Decimal(0)).toFixed(2),
        averageBuyEntry: buyGroup?.weightedAverageEntry ?? null,
        averageSellEntry: sellGroup?.weightedAverageEntry ?? null,
        totalFloatingProfit: totalProfit.toFixed(2),
        totalSwap: totalSwap.toFixed(2),
        totalCommission: totalCommission.toFixed(2),
        currency: acc.currency,
        isSimulated: acc.isSimulated,
      },
      dataWarning: acc.isSimulated
        ? 'SIMULATED MOCK demo positions — NOT live Lirunex MT5 account data.'
        : acc.provider === MarketDataProviderType.EA_BRIDGE
          ? `DEMO data synchronized via user-owned MT5 EA Bridge${verifiedBrokerSymbol ? ` (canonical XAUUSD mapped to ${verifiedBrokerSymbol})` : ''}. Live trading remains strictly disabled.`
          : acc.provider === 'METARPC' && acc.lastSyncedAt
            ? 'Read-only DEMO data synchronized from MetaRPC (trading disabled; upstream terminal-level read-only status NOT_VERIFIED).'
            : 'Real broker synchronization is not yet configured.',
    };
  }

  public async getHistory(
    principal: AuthenticatedPrincipal,
    accountId: string,
    page: number,
    limit: number,
  ): Promise<{ items: AccountHistoryItemDto[]; total: number; page: number; limit: number }> {
    const acc = await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    const result = await this.repo.getHistory(acc.id, acc.userId, page, limit);
    return {
      items: result.items.map((h) => ({
        positionTicket: h.positionTicket,
        symbol: h.symbol,
        side: h.side,
        volume: h.volume,
        openPrice: h.openPrice,
        closePrice: h.closePrice ?? h.currentPrice,
        stopLoss: h.stopLoss,
        takeProfit: h.takeProfit,
        swap: h.swap,
        commission: h.commission,
        profit: h.profit,
        exitReason: h.exitReason,
        openedAtUtc: h.openedAt.toISOString(),
        closedAtUtc: (h.closedAt ?? h.capturedAt).toISOString(),
        isSimulated: acc.isSimulated,
      })),
      total: result.total,
      page,
      limit,
    };
  }

  public async getExposure(
    principal: AuthenticatedPrincipal,
    accountId: string,
    correlationId: string,
    refresh?: boolean,
  ): Promise<AccountExposureDto> {
    const acc = await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    const eaConn =
      acc.provider === MarketDataProviderType.EA_BRIDGE && this.eaRepo
        ? await this.eaRepo.getConnection(acc.id)
        : null;
    const verifiedBrokerSymbol = eaConn?.brokerSymbol ?? null;

    const posData = await this.getPositions(principal, accountId, correlationId, { refresh });
    const bySym = new Map<string, BrokerPositionDto[]>();
    for (const p of posData.positions) {
      const canonicalKey = isAuthorizedGoldSymbol(p.symbol, verifiedBrokerSymbol)
        ? 'XAUUSD'
        : p.symbol;
      const list = bySym.get(canonicalKey) ?? [];
      list.push(p);
      bySym.set(canonicalKey, list);
    }

    const bySymbol: AccountExposureSymbolDto[] = [];
    const warnings: string[] = [];
    const profitCurrencies = new Set<string>();
    let totalBuy = new Decimal(0);
    let totalSell = new Decimal(0);
    let totalHedged = new Decimal(0);
    let totalGrossNotional = new Decimal(0);
    let totalProfit = new Decimal(0);
    let allComplete = true;

    for (const [symbol, list] of bySym.entries()) {
      let contractSize: Decimal | null = null;
      let profitCurrency: string | null = null;
      if (symbol === 'XAUUSD' && eaConn?.symbolSpec?.contractSize) {
        try {
          const eaCs = new Decimal(eaConn.symbolSpec.contractSize);
          if (eaCs.gt(0)) {
            contractSize = eaCs;
            profitCurrency = 'USD';
            profitCurrencies.add('USD');
          }
        } catch {
          // Fall through to canonical symbol spec lookup
        }
      }
      if (!contractSize) {
        try {
          const spec = await this.symbolsService.getSymbolOrThrow(symbol);
          if (spec.contractSize && new Decimal(spec.contractSize).gt(0)) {
            contractSize = new Decimal(spec.contractSize);
            profitCurrency = spec.quoteCurrency;
            profitCurrencies.add(spec.quoteCurrency);
          }
        } catch {
          // Never invent universal contract sizes when specs are unavailable.
        }
      }

      const buys = list.filter((p) => p.side === PositionSide.BUY);
      const sells = list.filter((p) => p.side === PositionSide.SELL);
      const buyVol = buys.reduce((s, p) => s.plus(p.volume), new Decimal(0));
      const sellVol = sells.reduce((s, p) => s.plus(p.volume), new Decimal(0));
      const netVol = buyVol.minus(sellVol);
      const hedgedVol = Decimal.min(buyVol, sellVol);
      const profit = list.reduce((s, p) => s.plus(p.profit), new Decimal(0));

      let grossNotional: Decimal | null = null;
      let symStatus: 'COMPLETE' | 'INCOMPLETE' = 'COMPLETE';
      if (contractSize) {
        grossNotional = list.reduce(
          (s, p) => s.plus(new Decimal(p.volume).times(contractSize!).times(p.currentPrice)),
          new Decimal(0),
        );
        totalGrossNotional = totalGrossNotional.plus(grossNotional);
      } else {
        symStatus = 'INCOMPLETE';
        allComplete = false;
        warnings.push(`Missing contract specification for '${symbol}'; notional exposure marked unavailable.`);
      }

      const avg = contractSize
        ? calculateWeightedAverageEntry(
            list.map((p) => ({
              symbol,
              direction: p.side,
              volume: p.volume,
              entryPrice: p.openPrice,
              contractSize: contractSize!.toString(),
            })),
          )
        : [];
      const avgBuy = avg.find((g) => g.direction === 'BUY')?.weightedAverageEntry ?? null;
      const avgSell = avg.find((g) => g.direction === 'SELL')?.weightedAverageEntry ?? null;

      totalBuy = totalBuy.plus(buyVol);
      totalSell = totalSell.plus(sellVol);
      totalHedged = totalHedged.plus(hedgedVol);
      totalProfit = totalProfit.plus(profit);

      bySymbol.push({
        symbol,
        profitCurrency,
        contractSize: contractSize ? contractSize.toString() : null,
        buyCount: buys.length,
        sellCount: sells.length,
        buyVolume: buyVol.toFixed(2),
        sellVolume: sellVol.toFixed(2),
        netVolume: netVol.toFixed(2),
        hedgedVolume: hedgedVol.toFixed(2),
        netDirection: netVol.gt(0) ? 'LONG' : netVol.lt(0) ? 'SHORT' : 'FLAT',
        averageBuyEntry: avgBuy,
        averageSellEntry: avgSell,
        grossExposureNotional: grossNotional ? grossNotional.toFixed(2) : null,
        floatingProfit: profit.toFixed(2),
        dataStatus: symStatus,
      });
    }

    let accountGrossNotional: string | null = totalGrossNotional.toFixed(2);
    let grossExposureCurrency: string | null =
      profitCurrencies.size === 1 ? Array.from(profitCurrencies)[0] : null;
    if (!allComplete) {
      accountGrossNotional = null;
      grossExposureCurrency = null;
    } else if (profitCurrencies.size > 1) {
      accountGrossNotional = null;
      grossExposureCurrency = null;
      warnings.push(
        `Cannot sum gross notional exposure across incompatible currencies (${Array.from(profitCurrencies).join(', ')}) without verified FX rates.`,
      );
    }

    const netAll = totalBuy.minus(totalSell);
    const marginUsed = posData.margin ? new Decimal(posData.margin) : null;
    const equity = posData.equity ? new Decimal(posData.equity) : null;
    const marginLevelPercent =
      marginUsed && equity && marginUsed.gt(0)
        ? equity.div(marginUsed).times(100).toFixed(2)
        : null;

    if (posData.isSimulated) {
      warnings.push('SIMULATED exposure metrics derived from MOCK positions and symbol specs.');
    } else if (verifiedBrokerSymbol && verifiedBrokerSymbol.toUpperCase() !== 'XAUUSD') {
      warnings.push(`Canonical XAUUSD exposure includes verified broker symbol mapping '${verifiedBrokerSymbol}'.`);
    }

    return {
      accountId: posData.accountId,
      accountLogin: posData.accountLogin,
      brokerServerCode: posData.brokerServerCode,
      currency: posData.currency,
      isSimulated: posData.isSimulated,
      dataStatus: allComplete && profitCurrencies.size <= 1 ? 'COMPLETE' : 'INCOMPLETE',
      totalBuyVolume: totalBuy.toFixed(2),
      totalSellVolume: totalSell.toFixed(2),
      netVolume: netAll.toFixed(2),
      hedgedVolume: totalHedged.toFixed(2),
      netDirection: netAll.gt(0) ? 'LONG' : netAll.lt(0) ? 'SHORT' : 'FLAT',
      grossExposureNotional: accountGrossNotional,
      grossExposureCurrency,
      balance: posData.balance,
      equity: posData.equity,
      marginUsed: posData.margin,
      freeMargin: posData.freeMargin,
      marginLevelPercent,
      floatingProfit: totalProfit.toFixed(2),
      bySymbol,
      warnings,
      lastSyncedAt: posData.lastSyncedAt,
      note: posData.isSimulated
        ? 'SIMULATED exposure metrics derived from MOCK positions and symbol specs. Account margin/equity are in account currency (USD or USC).'
        : acc.provider === MarketDataProviderType.EA_BRIDGE
          ? 'DEMO exposure synchronized via user-owned MT5 EA Bridge. Account margin/equity are in account currency (USD or USC).'
          : posData.dataWarning?.includes('MetaRPC')
            ? 'Read-only DEMO exposure synchronized from MetaRPC (trading disabled). Account margin/equity are in account currency (USD or USC).'
            : 'Real broker exposure requires authorized provider connectivity.',
    };
  }
}
