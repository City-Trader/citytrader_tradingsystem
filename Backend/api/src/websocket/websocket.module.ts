import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { CandlesModule } from '../candles/candles.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { PositionsModule } from '../positions/positions.module';
import { SignalsModule } from '../signals/signals.module';
import { AccountGateway } from './account.gateway';
import { MarketGateway } from './market.gateway';
import { NotificationsGateway } from './notifications.gateway';
import { SignalsGateway } from './signals.gateway';
import { WsAuthService } from './ws-auth.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    AccountsModule,
    PositionsModule,
    CandlesModule,
    MarketDataModule,
    SignalsModule,
    NotificationsModule,
  ],
  providers: [
    WsAuthService,
    MarketGateway,
    AccountGateway,
    SignalsGateway,
    NotificationsGateway,
  ],
  exports: [WsAuthService, MarketGateway, SignalsGateway, AccountGateway, NotificationsGateway],
})
export class WebsocketModule {}
