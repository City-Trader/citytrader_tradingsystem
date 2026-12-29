import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';
import { CANDLE_REPOSITORY } from './candle-repository.interface';
import { CandlesService } from './candles.service';
import { MemoryCandleRepository } from './memory-candle.repository';
import { PrismaCandleRepository } from './prisma-candle.repository';

@Module({
  providers: [
    {
      provide: CANDLE_REPOSITORY,
      inject: [AppConfigService, PrismaService],
      useFactory: (config: AppConfigService, prisma: PrismaService) => {
        if (config.marketStoreDriver === 'memory') {
          return new MemoryCandleRepository();
        }
        return new PrismaCandleRepository(prisma);
      },
    },
    CandlesService,
  ],
  exports: [CANDLE_REPOSITORY, CandlesService],
})
export class CandlesModule {}
