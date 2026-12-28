import { MarketDataProviderType } from '@bui-help/shared-types';
import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { IB_VERIFICATION_PROVIDER } from './interfaces/ib-verification-provider.interface';
import { MARKET_DATA_PROVIDER } from './interfaces/market-data-provider.interface';
import { ManualIBVerificationProvider } from './providers/manual-ib-verification.provider';
import { MockMarketDataProvider } from './providers/mock-market-data.provider';
import {
  LirunexMarketDataProvider,
  MT5BridgeMarketDataProvider,
  MetaApiMarketDataProvider,
} from './providers/unconfigured-market-data.providers';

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
            return new MT5BridgeMarketDataProvider(config.marketBrokerServer);
          case MarketDataProviderType.MOCK:
          default:
            return new MockMarketDataProvider(config);
        }
      },
    },
    {
      provide: IB_VERIFICATION_PROVIDER,
      useClass: ManualIBVerificationProvider,
    },
  ],
  exports: [MARKET_DATA_PROVIDER, IB_VERIFICATION_PROVIDER],
})
export class BrokerModule {}
