import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';
import { IndicatorsModule } from '../indicators/indicators.module';
import { KeyLevelsModule } from '../key-levels/key-levels.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { StrategiesModule } from '../strategies/strategies.module';
import { MemorySignalRepository } from './memory-signal.repository';
import { PrismaSignalRepository } from './prisma-signal.repository';
import { SignalLifecycleService } from './signal-lifecycle.service';
import { SIGNAL_REPOSITORY } from './signal-repository.interface';
import { SignalStreamService } from './signal-stream.service';
import { SignalValidationService } from './signal-validation.service';
import { SignalsController } from './signals.controller';
import { SignalsService } from './signals.service';
import { StrategyExecutorService } from './strategy-executor.service';

@Module({
  imports: [StrategiesModule, MarketDataModule, KeyLevelsModule, IndicatorsModule],
  controllers: [SignalsController],
  providers: [
    {
      provide: SIGNAL_REPOSITORY,
      inject: [AppConfigService, PrismaService],
      useFactory: (config: AppConfigService, prisma: PrismaService) =>
        config.marketStoreDriver === 'prisma'
          ? new PrismaSignalRepository(prisma)
          : new MemorySignalRepository(),
    },
    SignalValidationService,
    SignalLifecycleService,
    SignalStreamService,
    SignalsService,
    StrategyExecutorService,
  ],
  exports: [
    SIGNAL_REPOSITORY,
    SignalValidationService,
    SignalLifecycleService,
    SignalStreamService,
    SignalsService,
    StrategyExecutorService,
  ],
})
export class SignalsModule {}
