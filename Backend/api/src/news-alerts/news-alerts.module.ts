import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { NewsAlertsService } from './news-alerts.service';

@Module({
  imports: [NotificationsModule],
  providers: [NewsAlertsService],
  exports: [NewsAlertsService],
})
export class NewsAlertsModule {}
