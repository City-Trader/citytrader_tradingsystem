import {
  AccountHistoryItemDto,
  ErrorCode,
  MarketDataProviderType,
  PendingOrderDto,
} from '@bui-help/shared-types';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import {
  BrokerAccountSummary,
  BrokerPosition,
  ExecutionOutcome,
  TradingAccountProvider,
  TradingProviderHealth,
} from '../interfaces/trading-account-provider.interface';

/**
 * Unconfigured integration boundary for real MT5 trading account providers.
 * Intentionally does NOT invent undocumented Lirunex endpoints or credentials.
 */
export class UnconfiguredTradingAccountProvider implements TradingAccountProvider {
  public readonly isSimulated = false;
  public readonly supportsLiveTrading = false;

  constructor(
    public readonly providerType: MarketDataProviderType,
    private readonly reason: string,
  ) {}

  public getHealth(): TradingProviderHealth {
    return {
      provider: this.providerType,
      configured: false,
      isSimulated: false,
      supportsLiveTrading: false,
      message: this.reason,
    };
  }

  public async getAccountSummary(): Promise<BrokerAccountSummary> {
    throw this.notConfigured();
  }

  public async getOpenPositions(): Promise<BrokerPosition[]> {
    throw this.notConfigured();
  }

  public async getPendingOrders(): Promise<PendingOrderDto[]> {
    throw this.notConfigured();
  }

  public async getTradeHistory(): Promise<AccountHistoryItemDto[]> {
    throw this.notConfigured();
  }

  public async modifyPositionTpSl(): Promise<ExecutionOutcome> {
    throw this.notConfigured();
  }

  public async closePosition(): Promise<ExecutionOutcome> {
    throw this.notConfigured();
  }

  public async reconcileTicket(): Promise<BrokerPosition | null> {
    throw this.notConfigured();
  }

  private notConfigured(): AppException {
    return new AppException(
      ErrorCode.PROVIDER_NOT_CONFIGURED,
      this.reason,
      HttpStatus.SERVICE_UNAVAILABLE,
      { provider: this.providerType },
    );
  }
}

export class LirunexTradingAccountProvider extends UnconfiguredTradingAccountProvider {
  constructor() {
    super(
      MarketDataProviderType.LIRUNEX_OFFICIAL,
      'Official Lirunex trading API access and documentation are not yet confirmed. No undocumented endpoints are implemented.',
    );
  }
}

export class MetaApiTradingAccountProvider extends UnconfiguredTradingAccountProvider {
  constructor() {
    super(
      MarketDataProviderType.METAAPI,
      'MetaApi Cloud trading provider is not configured. Verify Lirunex server support, API token, streaming credit limits, and licensing before enabling.',
    );
  }
}

export class MT5BridgeTradingAccountProvider extends UnconfiguredTradingAccountProvider {
  constructor() {
    super(
      MarketDataProviderType.MT5_BRIDGE,
      'Optional Windows VPS MT5 Python bridge is not configured. Written broker authorization and HMAC/TLS setup are required.',
    );
  }
}
