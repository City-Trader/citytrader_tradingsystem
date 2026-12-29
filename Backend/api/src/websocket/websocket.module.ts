import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { CandlesModule } from '../candles/candles.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { PositionsModule } from '../positions/positions.module';
import { SignalsModule } from '../signals/signals.module';
import { AccountGateway } from './account.gateway';
import { MarketGateway } from './market.gateway';
import { NotificationsGateway } from './private-namespaces.gateway';
import { SignalsGateway } from './signals.gateway';
import { WsAuthService } from './ws-auth.service';

@Module({
  imports: [AccountsModule, PositionsModule, CandlesModule, MarketDataModule, SignalsModule],
  providers: [
    WsAuthService,
    MarketGateway,
    AccountGateway,
    SignalsGateway,
    NotificationsGateway,
  ],
  exports: [WsAuthService, MarketGateway, SignalsGateway, AccountGateway],
})
export class WebsocketModule {}
