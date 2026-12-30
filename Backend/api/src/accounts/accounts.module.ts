import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { MarketDataModule } from '../market-data/market-data.module';
import { EmergencyStopModule } from '../trading/emergency-stop.module';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { BROKER_ACCOUNT_REPOSITORY } from './broker-account-repository.interface';
import { MemoryBrokerAccountRepository } from './memory-broker-account.repository';
import { PrismaBrokerAccountRepository } from './prisma-broker-account.repository';

@Module({
  imports: [MarketDataModule, EmergencyStopModule],
  controllers: [AccountsController],
  providers: [
    MemoryBrokerAccountRepository,
    PrismaBrokerAccountRepository,
    {
      provide: BROKER_ACCOUNT_REPOSITORY,
      inject: [AppConfigService, MemoryBrokerAccountRepository, PrismaBrokerAccountRepository],
      useFactory: (
        config: AppConfigService,
        mem: MemoryBrokerAccountRepository,
        prisma: PrismaBrokerAccountRepository,
      ) => (config.marketStoreDriver === 'memory' ? mem : prisma),
    },
    AccountsService,
  ],
  exports: [BROKER_ACCOUNT_REPOSITORY, AccountsService],
})
export class AccountsModule {}
