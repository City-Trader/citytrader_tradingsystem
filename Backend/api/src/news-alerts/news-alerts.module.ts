import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { EconomicCalendarModule } from '../economic-calendar/economic-calendar.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MemoryNewsAlertRuleRepository } from './memory-news-alert-rule.repository';
import { NEWS_ALERT_RULE_REPOSITORY } from './news-alert-rule-repository.interface';
import { NewsAlertsController } from './news-alerts.controller';
import { NewsAlertsService } from './news-alerts.service';
import { PrismaNewsAlertRuleRepository } from './prisma-news-alert-rule.repository';

@Module({
  imports: [NotificationsModule, EconomicCalendarModule],
  controllers: [NewsAlertsController],
  providers: [
    MemoryNewsAlertRuleRepository,
    PrismaNewsAlertRuleRepository,
    {
      provide: NEWS_ALERT_RULE_REPOSITORY,
      inject: [AppConfigService, PrismaNewsAlertRuleRepository, MemoryNewsAlertRuleRepository],
      useFactory: (
        config: AppConfigService,
        prismaRepo: PrismaNewsAlertRuleRepository,
        memoryRepo: MemoryNewsAlertRuleRepository,
      ) => (config.marketStoreDriver === 'prisma' ? prismaRepo : memoryRepo),
    },
    NewsAlertsService,
  ],
  exports: [NEWS_ALERT_RULE_REPOSITORY, NewsAlertsService],
})
export class NewsAlertsModule {}
