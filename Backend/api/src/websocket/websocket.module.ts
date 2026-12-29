import { Module } from '@nestjs/common';
import { CandlesModule } from '../candles/candles.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { SignalsModule } from '../signals/signals.module';
import { MarketGateway } from './market.gateway';
import {
  AccountGateway,
  NotificationsGateway,
} from './private-namespaces.gateway';
import { SignalsGateway } from './signals.gateway';
import { WsAuthService } from './ws-auth.service';

@Module({
  imports: [CandlesModule, MarketDataModule, SignalsModule],
  providers: [
    WsAuthService,
    MarketGateway,
    AccountGateway,
    SignalsGateway,
    NotificationsGateway,
  ],
  exports: [WsAuthService, MarketGateway, SignalsGateway],
})
export class WebsocketModule {}
