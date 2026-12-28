import {
  ErrorCode,
  MarketDataProviderType,
  OhlcCandle,
  ProviderCapabilities,
  SymbolSpecDto,
  Timeframe,
  TradingSessionConfig,
} from '@bui-help/shared-types';
import { RawTickInput } from '@bui-help/trading-core';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import {
  ConnectionListener,
  MarketDataProvider,
  ProviderHealth,
  TickListener,
} from '../interfaces/market-data-provider.interface';

/**
 * Integration boundary for future authorized external broker feeds
 * (Lirunex official API, MetaApi, or optional Windows VPS MT5 Python bridge).
 *
 * Intentionally does NOT invent undocumented API endpoints or authentication flows.
 */
export class UnconfiguredMarketDataProvider implements MarketDataProvider {
  public readonly isSimulated = false;
  public readonly capabilities: ProviderCapabilities = {
    realtimeTicks: false,
    historicalCandles: false,
    symbolSpecs: false,
    tradingSessions: false,
    ibApiVerification: false,
    liveTrading: false,
  };

  constructor(
    public readonly providerType: MarketDataProviderType,
    public readonly brokerServer: string,
    private readonly reason: string,
  ) {}

  public async connect(): Promise<void> {
    throw this.notConfiguredError();
  }

  public async disconnect(): Promise<void> {
    // No active upstream session.
  }

  public getHealth(): ProviderHealth {
    return {
      connected: false,
      isSimulated: false,
      provider: this.providerType,
      brokerServer: this.brokerServer,
      capabilities: this.capabilities,
      message: this.reason,
    };
  }

  public async getSymbols(): Promise<SymbolSpecDto[]> {
    return [];
  }

  public async getSymbol(_canonicalSymbol: string): Promise<SymbolSpecDto | null> {
    return null;
  }

  public async getTradingSession(_canonicalSymbol: string): Promise<TradingSessionConfig | null> {
    return null;
  }

  public async getHistoricalCandles(
    _canonicalSymbol: string,
    _timeframe: Timeframe,
    _limit: number,
  ): Promise<OhlcCandle[]> {
    throw this.notConfiguredError();
  }

  public async getLatestQuote(_canonicalSymbol: string): Promise<RawTickInput | null> {
    return null;
  }

  public async subscribeTicks(_canonicalSymbols: string[]): Promise<void> {
    throw this.notConfiguredError();
  }

  public async unsubscribeTicks(_canonicalSymbols: string[]): Promise<void> {
    // No active subscription.
  }

  public onTick(_listener: TickListener): () => void {
    return () => undefined;
  }

  public onConnectionChange(_listener: ConnectionListener): () => void {
    return () => undefined;
  }

  private notConfiguredError(): AppException {
    return new AppException(
      ErrorCode.PROVIDER_NOT_CONFIGURED,
      this.reason,
      HttpStatus.SERVICE_UNAVAILABLE,
      { provider: this.providerType },
    );
  }
}

export class LirunexMarketDataProvider extends UnconfiguredMarketDataProvider {
  constructor(brokerServer: string) {
    super(
      MarketDataProviderType.LIRUNEX_OFFICIAL,
      brokerServer,
      'Official Lirunex API access and documentation are not yet confirmed. No undocumented endpoints are implemented.',
    );
  }
}

export class MetaApiMarketDataProvider extends UnconfiguredMarketDataProvider {
  constructor(brokerServer: string) {
    super(
      MarketDataProviderType.METAAPI,
      brokerServer,
      'MetaApi provider is not configured. Verify Lirunex server compatibility, credentials, and licensing before enabling.',
    );
  }
}

export class MT5BridgeMarketDataProvider extends UnconfiguredMarketDataProvider {
  constructor(brokerServer: string) {
    super(
      MarketDataProviderType.MT5_BRIDGE,
      brokerServer,
      'Optional Windows VPS MT5 Python bridge is not configured. Written redistribution permission is required.',
    );
  }
}
