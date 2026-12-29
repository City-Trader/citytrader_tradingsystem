import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AppConfigService } from './config/app-config.service';
import { QueuesService } from './jobs/queues.service';

/**
 * Standalone BullMQ worker entrypoint (persistent runtime — NOT Vercel serverless).
 * Started via `pnpm worker:dev` or `pnpm worker:start`.
 */
async function bootstrapWorker(): Promise<void> {
  const logger = new Logger('CityTraderWorker');
  const app = await NestFactory.createApplicationContext(AppModule, {
    bufferLogs: true,
  });
  app.enableShutdownHooks();

  const config = app.get(AppConfigService);
  const queues = app.get(QueuesService);

  await queues.startRegisteredWorkers(2);
  await queues.upsertScheduler(
    'calendar-sync',
    'scheduler:calendar-sync:incremental',
    config.calendarSyncIntervalMs,
    'incremental-sync',
    {},
  );
  await queues.upsertScheduler(
    'news-alerts',
    'scheduler:news-alerts:reconcile',
    config.newsAlertReconcileMs,
    'reconcile-alerts',
    {},
  );
  await queues.upsertScheduler(
    'vip-membership-reconcile',
    'scheduler:vip:reconcile',
    config.vipReconcileIntervalMs,
    'sweep-memberships',
    {},
  );

  logger.log(
    `City Trader BullMQ worker running (driver=${queues.activeDriver}, calendarProvider=${config.economicCalendarProvider}, liveTrading=${config.liveTradingEnabled}).`,
  );
}

void bootstrapWorker();
