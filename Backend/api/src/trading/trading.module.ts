import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { AppConfigService } from '../config/app-config.service';
import { SymbolsModule } from '../symbols/symbols.module';
import { BreakevenPolicyService } from './breakeven-policy.service';
import { EmergencyStopModule } from './emergency-stop.module';
import { MemoryTradeActionRepository } from './memory-trade-action.repository';
import { PrismaTradeActionRepository } from './prisma-trade-action.repository';
import { TRADE_ACTION_REPOSITORY } from './trade-action-repository.interface';
import { TradeSafetyService } from './trade-safety.service';
import { TradeValidationService } from './trade-validation.service';
import { TradingController } from './trading.controller';
import { TradingService } from './trading.service';

@Module({
  imports: [AccountsModule, SymbolsModule, EmergencyStopModule],
  controllers: [TradingController],
  providers: [
    MemoryTradeActionRepository,
    PrismaTradeActionRepository,
    {
      provide: TRADE_ACTION_REPOSITORY,
      inject: [AppConfigService, MemoryTradeActionRepository, PrismaTradeActionRepository],
      useFactory: (
        config: AppConfigService,
        mem: MemoryTradeActionRepository,
        prisma: PrismaTradeActionRepository,
      ) => (config.marketStoreDriver === 'memory' ? mem : prisma),
    },
    BreakevenPolicyService,
    TradeSafetyService,
    TradeValidationService,
    TradingService,
  ],
  exports: [
    TRADE_ACTION_REPOSITORY,
    EmergencyStopModule,
    BreakevenPolicyService,
    TradeSafetyService,
    TradeValidationService,
    TradingService,
  ],
})
export class TradingModule {}
