import { Module } from '@nestjs/common';
import { MarketDataModule } from '../market-data/market-data.module';
import { CurrencyConversionService } from './currency-conversion.service';
import { PositionSizingService } from './position-sizing.service';
import { RiskController } from './risk.controller';
import { RiskService } from './risk.service';

@Module({
  imports: [MarketDataModule],
  controllers: [RiskController],
  providers: [CurrencyConversionService, PositionSizingService, RiskService],
  exports: [CurrencyConversionService, PositionSizingService, RiskService],
})
export class RiskModule {}
