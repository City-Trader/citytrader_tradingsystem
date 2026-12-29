import { MarketDataProviderType } from '@bui-help/shared-types';
import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { IB_VERIFICATION_PROVIDER } from './interfaces/ib-verification-provider.interface';
import { MARKET_DATA_PROVIDER } from './interfaces/market-data-provider.interface';
import { TRADING_ACCOUNT_PROVIDER } from './interfaces/trading-account-provider.interface';
import {
  LirunexIBVerificationProvider,
  MockIBVerificationProvider,
} from './providers/ib-verification.providers';
import { ManualIBVerificationProvider } from './providers/manual-ib-verification.provider';
import { MockMarketDataProvider } from './providers/mock-market-data.provider';
import { MockTradingAccountProvider } from './providers/mock-trading-account.provider';
import { MT5BridgeMarketDataProvider as LiveMT5BridgeMarketDataProvider } from './providers/mt5-bridge-market-data.provider';
import {
  LirunexMarketDataProvider,
  MT5BridgeMarketDataProvider,
  MetaApiMarketDataProvider,
} from './providers/unconfigured-market-data.providers';
import {
  LirunexTradingAccountProvider,
  MT5BridgeTradingAccountProvider,
  MetaApiTradingAccountProvider,
} from './providers/unconfigured-trading-account.providers';
import { CredentialVaultService } from './services/credential-vault.service';

@Global()
@Module({
  providers: [
    {
      provide: MARKET_DATA_PROVIDER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        switch (config.marketDataProvider) {
          case MarketDataProviderType.LIRUNEX_OFFICIAL:
            return new LirunexMarketDataProvider(config.marketBrokerServer);
          case MarketDataProviderType.METAAPI:
            return new MetaApiMarketDataProvider(config.marketBrokerServer);
          case MarketDataProviderType.MT5_BRIDGE:
            return config.mt5BridgeConfigured
              ? new LiveMT5BridgeMarketDataProvider(config)
              : new MT5BridgeMarketDataProvider(config.marketBrokerServer);
          case MarketDataProviderType.MOCK:
          default:
            return new MockMarketDataProvider(config);
        }
      },
    },
    {
      provide: IB_VERIFICATION_PROVIDER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        if (config.ibVerificationProvider === 'LIRUNEX_PARTNER_API') {
          return new LirunexIBVerificationProvider();
        }
        if (config.ibVerificationProvider === 'MOCK') {
          if (config.isProduction) {
            throw new Error('MockIBVerificationProvider is strictly forbidden in production.');
          }
          return new MockIBVerificationProvider();
        }
        return new ManualIBVerificationProvider();
      },
    },
    CredentialVaultService,
    MockTradingAccountProvider,
    {
      provide: TRADING_ACCOUNT_PROVIDER,
      inject: [AppConfigService, MockTradingAccountProvider],
      useFactory: (config: AppConfigService, mockProvider: MockTradingAccountProvider) => {
        switch (config.tradingAccountProvider) {
          case MarketDataProviderType.LIRUNEX_OFFICIAL:
            return new LirunexTradingAccountProvider();
          case MarketDataProviderType.METAAPI:
            return new MetaApiTradingAccountProvider();
          case MarketDataProviderType.MT5_BRIDGE:
            return new MT5BridgeTradingAccountProvider();
          case MarketDataProviderType.MOCK:
          default:
            return mockProvider;
        }
      },
    },
  ],
  exports: [
    MARKET_DATA_PROVIDER,
    IB_VERIFICATION_PROVIDER,
    TRADING_ACCOUNT_PROVIDER,
    CredentialVaultService,
    MockTradingAccountProvider,
  ],
})
export class BrokerModule {}
