import { Module } from '@nestjs/common';
import { MarketDataModule } from '../market-data/market-data.module';
import { KeyLevelsController } from './key-levels.controller';
import { KeyLevelsService } from './key-levels.service';

@Module({
  imports: [MarketDataModule],
  controllers: [KeyLevelsController],
  providers: [KeyLevelsService],
  exports: [KeyLevelsService],
})
export class KeyLevelsModule {}
