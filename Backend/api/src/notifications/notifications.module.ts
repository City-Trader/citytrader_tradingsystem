import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { MemoryNotificationsRepository } from './memory-notifications.repository';
import { NOTIFICATIONS_REPOSITORY } from './notifications-repository.interface';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PrismaNotificationsRepository } from './prisma-notifications.repository';

@Module({
  controllers: [NotificationsController],
  providers: [
    MemoryNotificationsRepository,
    PrismaNotificationsRepository,
    {
      provide: NOTIFICATIONS_REPOSITORY,
      inject: [AppConfigService, PrismaNotificationsRepository, MemoryNotificationsRepository],
      useFactory: (
        config: AppConfigService,
        prismaRepo: PrismaNotificationsRepository,
        memoryRepo: MemoryNotificationsRepository,
      ) => (config.marketStoreDriver === 'prisma' ? prismaRepo : memoryRepo),
    },
    NotificationsService,
  ],
  exports: [NOTIFICATIONS_REPOSITORY, NotificationsService],
})
export class NotificationsModule {}
