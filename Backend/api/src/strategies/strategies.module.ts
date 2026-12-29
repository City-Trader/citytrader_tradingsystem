import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';
import { AdminStrategiesController } from './admin-strategies.controller';
import { MemoryStrategyRepository } from './memory-strategy.repository';
import { PrismaStrategyRepository } from './prisma-strategy.repository';
import { DeterministicFixtureStrategy } from './providers/deterministic-fixture.strategy';
import { StrategyRegistryService } from './strategy-registry.service';
import { STRATEGY_REPOSITORY } from './strategy-repository.interface';

@Module({
  controllers: [AdminStrategiesController],
  providers: [
    DeterministicFixtureStrategy,
    {
      provide: STRATEGY_REPOSITORY,
      inject: [AppConfigService, PrismaService],
      useFactory: (config: AppConfigService, prisma: PrismaService) =>
        config.marketStoreDriver === 'prisma'
          ? new PrismaStrategyRepository(prisma)
          : new MemoryStrategyRepository(),
    },
    StrategyRegistryService,
  ],
  exports: [StrategyRegistryService, STRATEGY_REPOSITORY, DeterministicFixtureStrategy],
})
export class StrategiesModule {}
