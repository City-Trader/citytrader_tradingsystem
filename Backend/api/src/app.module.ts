import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AccountsModule } from './accounts/accounts.module';
import { AdminModule } from './admin/admin.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { BrokerModule } from './broker/broker.module';
import { CandlesModule } from './candles/candles.module';
import { CommonModule } from './common/common.module';
import { RequestIdMiddleware, RequestWithId } from './common/middleware/request-id.middleware';
import { SharedThrottlerStorage } from './common/throttler/redis-throttler.storage';
import { AppConfigModule } from './config/app-config.module';
import { AppConfigService } from './config/app-config.service';
import { DatabaseModule } from './database/database.module';
import { EconomicCalendarModule } from './economic-calendar/economic-calendar.module';
import { EmailModule } from './email/email.module';
import { HealthModule } from './health/health.module';
import { IbVerificationModule } from './ib-verification/ib-verification.module';
import { IndicatorsModule } from './indicators/indicators.module';
import { JobsModule } from './jobs/jobs.module';
import { JournalModule } from './journal/journal.module';
import { KeyLevelsModule } from './key-levels/key-levels.module';
import { MarketDataModule } from './market-data/market-data.module';
import { MembershipModule } from './membership/membership.module';
import { NewsAlertsModule } from './news-alerts/news-alerts.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PermissionsModule } from './permissions/permissions.module';
import { PositionsModule } from './positions/positions.module';
import { CACHE_EVENT_BUS, CacheAndEventBus } from './redis/event-bus.interface';
import { RedisModule } from './redis/redis.module';
import { RiskModule } from './risk/risk.module';
import { SignalsModule } from './signals/signals.module';
import { StrategiesModule } from './strategies/strategies.module';
import { SymbolsModule } from './symbols/symbols.module';
import { TelegramModule } from './telegram/telegram.module';
import { TradingModule } from './trading/trading.module';
import { UsersModule } from './users/users.module';
import { WebsocketModule } from './websocket/websocket.module';

@Module({
  imports: [
    AppConfigModule,
    LoggerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        pinoHttp: {
          level: config.logLevel,
          genReqId: (req) => (req as RequestWithId).requestId ?? 'unknown',
          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'res.headers["set-cookie"]',
              '*.password',
              '*.passwordHash',
              '*.currentPassword',
              '*.newPassword',
              '*.token',
              '*.refreshToken',
              '*.accessToken',
              '*.secret',
              '*.apiKey',
              '*.brokerPassword',
              '*.credentialSecret',
              '*.encryptedCredentials',
              '*.externalSecretRef',
              '*.smtpPassword',
              '*.telegramBotToken',
              '*.telegramWebhookSecret',
              '*.tradingEconomicsApiKey',
              '*.verificationCode',
              '*.secretHash',
              'req.headers["x-telegram-bot-api-secret-token"]',
            ],
            censor: '[REDACTED]',
          },
          transport: config.logPretty
            ? { target: 'pino-pretty', options: { singleLine: true, translateTime: 'SYS:standard' } }
            : undefined,
        },
      }),
    }),
    RedisModule,
    ThrottlerModule.forRootAsync({
      inject: [AppConfigService, CACHE_EVENT_BUS],
      useFactory: (config: AppConfigService, bus: CacheAndEventBus) => ({
        storage: new SharedThrottlerStorage(bus),
        throttlers: [
          {
            ttl: config.throttleTtlMs,
            limit: config.throttleLimit,
          },
        ],
      }),
    }),
    CommonModule,
    DatabaseModule,
    AuditModule,
    EmailModule,
    PermissionsModule,
    UsersModule,
    AuthModule,
    BrokerModule,
    IbVerificationModule,
    AdminModule,
    SymbolsModule,
    CandlesModule,
    MarketDataModule,
    KeyLevelsModule,
    IndicatorsModule,
    StrategiesModule,
    SignalsModule,
    RiskModule,
    AccountsModule,
    PositionsModule,
    TradingModule,
    JobsModule,
    EconomicCalendarModule,
    NotificationsModule,
    NewsAlertsModule,
    TelegramModule,
    MembershipModule,
    JournalModule,
    AnalyticsModule,
    WebsocketModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule implements NestModule {
  public configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('{*path}');
  }
}
