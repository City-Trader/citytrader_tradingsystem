import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { MEMBERSHIP_REPOSITORY } from './membership-repository.interface';
import { MembershipController } from './membership.controller';
import { MembershipService } from './membership.service';
import { MemoryMembershipRepository } from './memory-membership.repository';
import { PrismaMembershipRepository } from './prisma-membership.repository';

@Module({
  imports: [NotificationsModule],
  controllers: [MembershipController],
  providers: [
    MemoryMembershipRepository,
    PrismaMembershipRepository,
    {
      provide: MEMBERSHIP_REPOSITORY,
      inject: [AppConfigService, PrismaMembershipRepository, MemoryMembershipRepository],
      useFactory: (
        config: AppConfigService,
        prismaRepo: PrismaMembershipRepository,
        memoryRepo: MemoryMembershipRepository,
      ) => (config.marketStoreDriver === 'prisma' ? prismaRepo : memoryRepo),
    },
    MembershipService,
  ],
  exports: [MEMBERSHIP_REPOSITORY, MembershipService],
})
export class MembershipModule {}
