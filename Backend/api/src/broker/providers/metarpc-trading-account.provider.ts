import {
  AccountHistoryItemDto,
  AccountType,
  ErrorCode,
  MarketDataProviderType,
  PendingOrderDto,
  PositionSide,
} from '@bui-help/shared-types';
import { HttpStatus } from '@nestjs/common';
import Decimal from 'decimal.js';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import {
  BrokerAccountSummary,
  BrokerPosition,
  ExecutionOutcome,
  TradingAccountProvider,
  TradingProviderHealth,
} from '../interfaces/trading-account-provider.interface';
import { assertDemoReadOnlyAccount } from '../metarpc/metarpc-account-guard.util';
import { MetaRpcReadOnlyClient } from '../metarpc/metarpc-client.interface';
import {
  buildOverlappingHistoryWindow,
  normalizeMetaRpcClosedPositions,
} from '../metarpc/metarpc-history.util';
import { normalizeMetaRpcUtcSec } from '../metarpc/metarpc-time.util';

/**
 * Extensible read-only MetaRPC TradingAccountProvider contract (Phase 6.1).
 *
 * Guarantees:
 *  - Does NOT automatically create per-user terminals.
 *  - Strictly read-only: modifyPositionTpSl() and closePosition() ALWAYS reject with 403 LIVE_TRADING_BLOCKED.
 *  - Rejects REAL, CONTEST, and UNKNOWN account classifications.
 *  - Remains unavailable/unconfigured until upstream SDK LICENSE review & explicit owner approval.
 */
export class MetaRpcTradingAccountProvider implements TradingAccountProvider {
  public readonly providerType = MarketDataProviderType.METARPC;
  public readonly isSimulated = false;
  public readonly supportsLiveTrading = false;

  constructor(
    private readonly config?: AppConfigService,
    private readonly client?: MetaRpcReadOnlyClient,
  ) {}

  public getHealth(): TradingProviderHealth {
    const adapterAvailable =
      Boolean(this.client) && this.client?.adapterKind !== 'UNAVAILABLE_LICENSE_GATE';
    const configured = Boolean(this.config?.metarpcConfigured && adapterAvailable);
    return {
      provider: this.providerType,
      configured,
      isSimulated: false,
      supportsLiveTrading: false,
      message: configured
        ? 'MetaRPC read-only DEMO account interface configured (trading disabled; per-user auto-provisioning disabled).'
        : 'MetaRPC read-only provider is unconfigured: awaiting upstream SDK LICENSE review, explicit terminal approval, and authorized DEMO credentials.',
    };
  }

  public async getAccountSummary(): Promise<BrokerAccountSummary> {
    const client = await this.ensureAttachedReadOnlyClient();
    const info = await client.getAccountSummary();
    assertDemoReadOnlyAccount(info, {
      login: this.config?.metarpcLogin,
      server: this.config?.metarpcServer,
      demoOnly: this.config?.metarpcDemoOnly ?? true,
      readOnly: this.config?.metarpcReadOnly ?? true,
    });
    const ts = normalizeMetaRpcUtcSec({
      explicitUtcSec: info.serverTimeUtc,
      serverLocalSec: info.serverTime,
      utcServerShiftMinutes: info.utcServerShiftMinutes,
      verifiedOffsetWindow: { referenceServerTimeSec: info.serverTime, maxAgeSeconds: 300 },
    });
    const marginLevel =
      info.margin > 0 && Number.isFinite(info.marginLevel)
        ? new Decimal(info.marginLevel).toFixed(2)
        : null;
    return {
      accountLogin: String(info.login),
      brokerServer: info.server,
      accountType: info.currency.toUpperCase() === 'USC' ? AccountType.CENT_DEMO : AccountType.DEMO,
      currency: info.currency.toUpperCase(),
      balance: new Decimal(info.balance).toFixed(2),
      equity: new Decimal(info.equity).toFixed(2),
      margin: new Decimal(info.margin).toFixed(2),
      freeMargin: new Decimal(info.freeMargin).toFixed(2),
      marginLevel,
      leverage: info.leverage,
      isSimulated: false,
      capturedAtUtc: ts.ok && ts.utcMs ? new Date(ts.utcMs).toISOString() : new Date().toISOString(),
    };
  }

  public async getOpenPositions(): Promise<BrokerPosition[]> {
    const client = await this.ensureAttachedReadOnlyClient();
    const info = await client.getAccountSummary();
    assertDemoReadOnlyAccount(info, {
      demoOnly: this.config?.metarpcDemoOnly ?? true,
      readOnly: this.config?.metarpcReadOnly ?? true,
    });
    const { positions } = await client.getOpenedOrders();
    const out: BrokerPosition[] = [];
    for (const p of positions) {
      const opened = normalizeMetaRpcUtcSec({
        explicitUtcSec: p.openTimeUtc,
        serverLocalSec: p.openTime,
      });
      out.push({
        positionTicket: String(p.ticket),
        symbol: p.symbol.toUpperCase(),
        side: p.type === 1 ? PositionSide.SELL : PositionSide.BUY,
        volume: new Decimal(p.volume).toFixed(4),
        openPrice: new Decimal(p.priceOpen).toFixed(8),
        currentPrice: new Decimal(p.priceCurrent).toFixed(8),
        stopLoss: p.stopLoss > 0 ? new Decimal(p.stopLoss).toFixed(8) : null,
        takeProfit: p.takeProfit > 0 ? new Decimal(p.takeProfit).toFixed(8) : null,
        swap: new Decimal(p.swap).toFixed(4),
        commission: new Decimal(p.commission).toFixed(4),
        profit: new Decimal(p.profit).toFixed(4),
        magicNumber: p.magic,
        comment: p.comment,
        openedAtUtc:
          opened.ok && opened.utcMs ? new Date(opened.utcMs).toISOString() : new Date(0).toISOString(),
        isSimulated: false,
      });
    }
    return out;
  }

  public async getPendingOrders(): Promise<PendingOrderDto[]> {
    const client = await this.ensureAttachedReadOnlyClient();
    const { orders } = await client.getOpenedOrders();
    const mapOrderType = (mt5Type: number): PendingOrderDto['orderType'] => {
      switch (mt5Type) {
        case 3:
          return 'SELL_LIMIT';
        case 4:
          return 'BUY_STOP';
        case 5:
          return 'SELL_STOP';
        case 2:
        default:
          return 'BUY_LIMIT';
      }
    };
    return orders.map((o) => {
      const setup = normalizeMetaRpcUtcSec({
        explicitUtcSec: o.timeSetupUtc,
        serverLocalSec: o.timeSetup,
      });
      const exp =
        o.timeExpirationUtc || o.timeExpiration
          ? normalizeMetaRpcUtcSec({
              explicitUtcSec: o.timeExpirationUtc,
              serverLocalSec: o.timeExpiration,
            })
          : null;
      return {
        orderTicket: String(o.ticket),
        symbol: o.symbol.toUpperCase(),
        orderType: mapOrderType(o.type),
        volume: new Decimal(o.volumeCurrent).toFixed(4),
        price: new Decimal(o.priceOpen).toFixed(8),
        stopLoss: o.stopLoss > 0 ? new Decimal(o.stopLoss).toFixed(8) : null,
        takeProfit: o.takeProfit > 0 ? new Decimal(o.takeProfit).toFixed(8) : null,
        comment: o.comment,
        placedAtUtc:
          setup.ok && setup.utcMs ? new Date(setup.utcMs).toISOString() : new Date(0).toISOString(),
        expiresAtUtc: exp && exp.ok && exp.utcMs ? new Date(exp.utcMs).toISOString() : null,
        isSimulated: false,
      };
    });
  }

  public async getTradeHistory(): Promise<AccountHistoryItemDto[]> {
    const normalized = await this.getNormalizedClosedHistory();
    return normalized.records.map((r) => ({
      positionTicket: r.externalTradeId,
      symbol: r.symbol,
      side: r.direction === 'SELL' ? PositionSide.SELL : PositionSide.BUY,
      volume: r.volume,
      openPrice: r.entryPrice,
      closePrice: r.exitPrice,
      stopLoss: r.stopLoss,
      takeProfit: r.takeProfit,
      swap: r.swap,
      commission: r.commission,
      profit: r.netProfit,
      exitReason: null,
      openedAtUtc: r.openedAtUtc,
      closedAtUtc: r.closedAtUtc,
      isSimulated: false,
    }));
  }

  public async getNormalizedClosedHistory(options?: {
    fromUtc?: Date;
    toUtc?: Date;
    existingExternalIds?: ReadonlySet<string>;
  }) {
    const client = await this.ensureAttachedReadOnlyClient();
    const info = await client.getAccountSummary();
    assertDemoReadOnlyAccount(info, {
      demoOnly: this.config?.metarpcDemoOnly ?? true,
      readOnly: this.config?.metarpcReadOnly ?? true,
    });

    const requestedTo = options?.toUtc ?? new Date();
    const requestedFrom = options?.fromUtc ?? new Date(requestedTo.getTime() - 30 * 86_400_000);
    const window = buildOverlappingHistoryWindow({
      requestedFromUtc: requestedFrom,
      requestedToUtc: requestedTo,
      filterBasis: 'OPEN_TIME',
      maxLookbackDays: this.config?.metarpcHistoryMaxLookbackDays ?? 90,
      openTimeOverlapDays: 30,
    });

    const [positions, orderHistory] = await Promise.all([
      client.getPositionsHistory(window.queryFromUtc, window.queryToUtc),
      client.getOrderHistory(window.queryFromUtc, window.queryToUtc),
    ]);

    const normalized = normalizeMetaRpcClosedPositions({
      positions,
      deals: orderHistory.deals,
      brokerServer: info.server,
      login: info.login,
      accountCurrency: info.currency,
      requestedFromUtc: window.requestedFromUtc,
      requestedToUtc: window.requestedToUtc,
      existingExternalIds: options?.existingExternalIds,
    });

    return {
      ...normalized,
      totalPositionsFetched: positions.length,
      totalDealsFetched: orderHistory.deals.length,
      accountCurrency: info.currency.toUpperCase(),
      brokerServer: info.server,
    };
  }

  public async modifyPositionTpSl(
    _credentialRef: string,
    _positionTicket: string,
    _stopLoss: string | null,
    _takeProfit: string | null,
    _idempotencyKey: string,
  ): Promise<ExecutionOutcome> {
    throw new AppException(
      ErrorCode.LIVE_TRADING_BLOCKED,
      'MetaRPC provider is strictly read-only in Phase 6.1. Order modification is disabled.',
      HttpStatus.FORBIDDEN,
      { provider: this.providerType, readOnly: true },
    );
  }

  public async closePosition(
    _credentialRef: string,
    _positionTicket: string,
    _volume: string | null,
    _idempotencyKey: string,
  ): Promise<ExecutionOutcome> {
    throw new AppException(
      ErrorCode.LIVE_TRADING_BLOCKED,
      'MetaRPC provider is strictly read-only in Phase 6.1. Position closing is disabled.',
      HttpStatus.FORBIDDEN,
      { provider: this.providerType, readOnly: true },
    );
  }

  public async reconcileTicket(_credentialRef: string, positionTicket: string): Promise<BrokerPosition | null> {
    const positions = await this.getOpenPositions();
    return positions.find((p) => p.positionTicket === positionTicket) ?? null;
  }

  private async ensureAttachedReadOnlyClient(): Promise<MetaRpcReadOnlyClient> {
    const client = this.requireConfiguredReadOnlyClient();
    const tid = this.config?.metarpcTerminalId?.trim();
    if (tid && typeof client.attachExistingTerminal === 'function') {
      await client.attachExistingTerminal(tid);
    }
    return client;
  }

  private requireConfiguredReadOnlyClient(): MetaRpcReadOnlyClient {
    if (!this.client || this.client.adapterKind === 'UNAVAILABLE_LICENSE_GATE') {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        'MetaRPC official SDK (@metarpc/nodemt5) is blocked pending upstream LICENSE review and owner approval.',
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: this.providerType, blocker: 'SDK_LICENSE_REVIEW_REQUIRED' },
      );
    }
    if (!this.config?.metarpcConfigured) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        'MetaRPC read-only provider is not configured.',
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: this.providerType },
      );
    }
    return this.client;
  }
}
