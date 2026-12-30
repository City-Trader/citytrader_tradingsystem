import { Module } from '@nestjs/common';
import { ECONOMIC_CALENDAR_PROVIDER } from '../broker/interfaces/economic-calendar-provider.interface';
import { AppConfigService } from '../config/app-config.service';
import { CALENDAR_REPOSITORY } from './calendar-repository.interface';
import { EconomicCalendarController } from './economic-calendar.controller';
import { CalendarSyncService, EconomicCalendarService } from './economic-calendar.service';
import { MemoryCalendarRepository } from './memory-calendar.repository';
import {
  ManualImportCalendarProvider,
  MockEconomicCalendarProvider,
  TradingEconomicsCalendarProvider,
} from './providers/calendar-providers';
import { PrismaCalendarRepository } from './prisma-calendar.repository';

@Module({
  controllers: [EconomicCalendarController],
  providers: [
    MockEconomicCalendarProvider,
    ManualImportCalendarProvider,
    TradingEconomicsCalendarProvider,
    MemoryCalendarRepository,
    PrismaCalendarRepository,
    {
      provide: CALENDAR_REPOSITORY,
      inject: [AppConfigService, PrismaCalendarRepository, MemoryCalendarRepository],
      useFactory: (
        config: AppConfigService,
        prismaRepo: PrismaCalendarRepository,
        memoryRepo: MemoryCalendarRepository,
      ) => (config.marketStoreDriver === 'prisma' ? prismaRepo : memoryRepo),
    },
    {
      provide: ECONOMIC_CALENDAR_PROVIDER,
      inject: [
        AppConfigService,
        MockEconomicCalendarProvider,
        ManualImportCalendarProvider,
        TradingEconomicsCalendarProvider,
      ],
      useFactory: (
        config: AppConfigService,
        mockP: MockEconomicCalendarProvider,
        manualP: ManualImportCalendarProvider,
        teP: TradingEconomicsCalendarProvider,
      ) => {
        if (config.economicCalendarProvider === 'TRADING_ECONOMICS') return teP;
        if (config.economicCalendarProvider === 'MANUAL_IMPORT') return manualP;
        return mockP;
      },
    },
    CalendarSyncService,
    EconomicCalendarService,
  ],
  exports: [CALENDAR_REPOSITORY, ECONOMIC_CALENDAR_PROVIDER, CalendarSyncService, EconomicCalendarService],
})
export class EconomicCalendarModule {}
