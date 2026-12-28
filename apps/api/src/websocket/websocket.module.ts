import { Module } from '@nestjs/common';
import { CandlesModule } from '../candles/candles.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { MarketGateway } from './market.gateway';
import {
  AccountGateway,
  NotificationsGateway,
  SignalsGateway,
} from './private-namespaces.gateway';
import { WsAuthService } from './ws-auth.service';

@Module({
  imports: [CandlesModule, MarketDataModule],
  providers: [
    WsAuthService,
    MarketGateway,
    AccountGateway,
    SignalsGateway,
    NotificationsGateway,
  ],
  exports: [WsAuthService, MarketGateway],
})
export class WebsocketModule {}
