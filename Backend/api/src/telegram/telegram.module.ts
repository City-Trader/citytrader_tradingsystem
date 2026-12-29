import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { MemoryTelegramRepository } from './memory-telegram.repository';
import { PrismaTelegramRepository } from './prisma-telegram.repository';
import {
  MockTelegramProvider,
  TELEGRAM_PROVIDER,
  TelegramBotApiProvider,
} from './telegram-providers';
import { TELEGRAM_REPOSITORY } from './telegram-repository.interface';
import { TelegramController } from './telegram.controller';
import { TelegramService } from './telegram.service';

@Global()
@Module({
  controllers: [TelegramController],
  providers: [
    MemoryTelegramRepository,
    PrismaTelegramRepository,
    MockTelegramProvider,
    TelegramBotApiProvider,
    {
      provide: TELEGRAM_REPOSITORY,
      inject: [AppConfigService, PrismaTelegramRepository, MemoryTelegramRepository],
      useFactory: (
        config: AppConfigService,
        prismaRepo: PrismaTelegramRepository,
        memoryRepo: MemoryTelegramRepository,
      ) => (config.marketStoreDriver === 'prisma' ? prismaRepo : memoryRepo),
    },
    {
      provide: TELEGRAM_PROVIDER,
      inject: [AppConfigService, MockTelegramProvider, TelegramBotApiProvider],
      useFactory: (
        config: AppConfigService,
        mockP: MockTelegramProvider,
        realP: TelegramBotApiProvider,
      ) => (config.telegramEnabled && config.telegramDeliveryMode !== 'MOCK' ? realP : mockP),
    },
    TelegramService,
  ],
  exports: [TELEGRAM_REPOSITORY, TELEGRAM_PROVIDER, TelegramService],
})
export class TelegramModule {}
