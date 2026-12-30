import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { AppConfigService } from '../config/app-config.service';
import { EmergencyStopModule } from '../trading/emergency-stop.module';
import { EaAuthGuard } from './ea-auth.guard';
import {
  AdminEaController,
  EaGatewayController,
  EaTradingController,
} from './ea-bridge.controller';
import { EA_BRIDGE_REPOSITORY } from './ea-bridge-repository.interface';
import { EaBridgeConnector } from './ea-bridge.connector';
import { EaBridgeService } from './ea-bridge.service';
import { EaValidationService } from './ea-validation.service';
import { MemoryEaBridgeRepository } from './memory-ea-bridge.repository';
import { PrismaEaBridgeRepository } from './prisma-ea-bridge.repository';

@Module({
  imports: [AccountsModule, EmergencyStopModule],
  controllers: [EaGatewayController, EaTradingController, AdminEaController],
  providers: [
    MemoryEaBridgeRepository,
    PrismaEaBridgeRepository,
    {
      provide: EA_BRIDGE_REPOSITORY,
      inject: [AppConfigService, MemoryEaBridgeRepository, PrismaEaBridgeRepository],
      useFactory: (
        config: AppConfigService,
        mem: MemoryEaBridgeRepository,
        prisma: PrismaEaBridgeRepository,
      ) => (config.marketStoreDriver === 'memory' ? mem : prisma),
    },
    EaValidationService,
    EaAuthGuard,
    EaBridgeService,
    EaBridgeConnector,
  ],
  exports: [EA_BRIDGE_REPOSITORY, EaBridgeService, EaValidationService],
})
export class EaBridgeModule {}
