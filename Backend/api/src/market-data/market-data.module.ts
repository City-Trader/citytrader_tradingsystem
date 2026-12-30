import { Module } from '@nestjs/common';
import { CandlesModule } from '../candles/candles.module';
import { GoldHistoricalService } from './gold-historical.service';
import { MarketDataController } from './market-data.controller';
import { MarketDataService } from './market-data.service';

@Module({
  imports: [CandlesModule],
  controllers: [MarketDataController],
  providers: [MarketDataService, GoldHistoricalService],
  exports: [MarketDataService, GoldHistoricalService],
})
export class MarketDataModule {}
