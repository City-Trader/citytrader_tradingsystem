import {
  EconomicImpact,
  NotificationCategory,
  NotificationChannel,
  NotificationType,
  RoleName,
} from '@bui-help/shared-types';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { QueuesService } from '../src/jobs/queues.service';
import {
  NEWS_ALERT_RULE_REPOSITORY,
  NewsAlertRuleRepository,
} from '../src/news-alerts/news-alert-rule-repository.interface';
import { NotificationsService } from '../src/notifications/notifications.service';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../src/users/identity-repository.interface';

const IS_LIVE_INFRA =
  process.env.MARKET_STORE_DRIVER === 'prisma' && process.env.CACHE_DRIVER === 'redis';

const describeLive = IS_LIVE_INFRA ? describe : describe.skip;

describeLive('Phase 7 Live Infrastructure Integration (PostgreSQL 16 + Redis 7 + BullMQ)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let identityRepo: IdentityRepository;
  let rulesRepo: NewsAlertRuleRepository;
  let queues: QueuesService;
  let notifications: NotificationsService;
  const createdUserIds: string[] = [];
  const createdJobPrefixes: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    identityRepo = moduleRef.get<IdentityRepository>(IDENTITY_REPOSITORY);
    rulesRepo = moduleRef.get<NewsAlertRuleRepository>(NEWS_ALERT_RULE_REPOSITORY);
    queues = moduleRef.get(QueuesService);
    notifications = moduleRef.get(NotificationsService);
  });

  afterAll(async () => {
    for (const prefix of createdJobPrefixes) {
      await queues.cancelJobsMatching('news-alerts', prefix);
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await moduleRef.close();
  });

  it('enforces concurrent per-user NewsAlertRule cap atomically via PostgreSQL advisory lock', async () => {
    const user = await identityRepo.createUserWithDefaultRole({
      email: `p7-cap-${randomUUID()}@citytrader.ci`,
      passwordHash: 'ci-only-placeholder-hash',
      displayName: 'CI Cap User',
      defaultRole: RoleName.USER,
    });
    createdUserIds.push(user.id);

    const attempts = Array.from({ length: 8 }, (_, idx) =>
      rulesRepo.createIfUnderLimit(
        {
          userId: user.id,
          name: `PG Concurrent Rule ${idx + 1}`,
          currencies: ['USD'],
          categories: [],
          minimumImpact: EconomicImpact.HIGH,
          reminderOffsetsMinutes: [30],
          channels: ['IN_APP'],
          isEnabled: true,
        },
        3,
      ),
    );
    const results = await Promise.all(attempts);
    expect(results.filter((r) => r !== null)).toHaveLength(3);
    expect(results.filter((r) => r === null)).toHaveLength(5);
    expect(await rulesRepo.countByUser(user.id)).toBe(3);
  });

  it('deduplicates BullMQ news-alerts scheduling and cancels strictly targeted rule jobs', async () => {
    expect(queues.activeDriver).toBe('bullmq');
    const runTag = randomUUID();
    const ruleA = randomUUID();
    const ruleB = randomUUID();
    createdJobPrefixes.push(`:r:${ruleA}:`, `:r:${ruleB}:`);

    const jobA1Id = `news:ev-${runTag}:v1:u:u1:r:${ruleA}:o:60:IN_APP`;
    const jobA2Id = `news:ev-${runTag}:v1:u:u1:r:${ruleA}:o:15:IN_APP`;
    const jobA3Id = `news:ev-${runTag}:v1:u:u1:r:${ruleA}:o:0:IN_APP`;
    const jobB1Id = `news:ev-${runTag}:v1:u:u1:r:${ruleB}:o:30:IN_APP`;

    const first = await queues.enqueue('news-alerts', 'deliver-news-alert', { runTag }, { jobId: jobA1Id, delayMs: 300_000 });
    const dup = await queues.enqueue('news-alerts', 'deliver-news-alert', { runTag }, { jobId: jobA1Id, delayMs: 300_000 });
    expect(first.deduplicated).toBe(false);
    expect(dup.deduplicated).toBe(true);

    await queues.enqueue('news-alerts', 'deliver-news-alert', { runTag }, { jobId: jobA2Id, delayMs: 300_000 });
    await queues.enqueue('news-alerts', 'deliver-news-alert', { runTag }, { jobId: jobA3Id, delayMs: 300_000 });
    await queues.enqueue('news-alerts', 'deliver-news-alert', { runTag }, { jobId: jobB1Id, delayMs: 300_000 });

    const cancelledA = await queues.cancelJobsMatching('news-alerts', `:r:${ruleA}:`);
    expect(cancelledA).toBe(3);

    const cancelledB = await queues.cancelJobsMatching('news-alerts', `:r:${ruleB}:`);
    expect(cancelledB).toBe(1);
  });

  it('deduplicates repeated notification delivery attempts in PostgreSQL', async () => {
    const user = await identityRepo.createUserWithDefaultRole({
      email: `p7-notif-${randomUUID()}@citytrader.ci`,
      passwordHash: 'ci-only-placeholder-hash',
      displayName: 'CI Notif User',
      defaultRole: RoleName.USER,
    });
    createdUserIds.push(user.id);

    const dedupeKey = `news:ci-${randomUUID()}:v1:u:${user.id}:r:default:o:30:IN_APP`;
    const first = await notifications.createAndBroadcast({
      userId: user.id,
      channel: NotificationChannel.IN_APP,
      category: NotificationCategory.ECONOMIC_NEWS,
      type: NotificationType.NEWS_ALERT_30M,
      title: 'CI Retry Dedupe Test',
      body: 'Informational test alert.',
      dedupeKey,
    });
    const retry = await notifications.createAndBroadcast({
      userId: user.id,
      channel: NotificationChannel.IN_APP,
      category: NotificationCategory.ECONOMIC_NEWS,
      type: NotificationType.NEWS_ALERT_30M,
      title: 'CI Retry Dedupe Test',
      body: 'Informational test alert.',
      dedupeKey,
    });
    expect(first.created).toBe(true);
    expect(retry.created).toBe(false);
    expect(retry.notification.id).toBe(first.notification.id);
    const count = await prisma.notification.count({ where: { dedupeKey } });
    expect(count).toBe(1);
  });
});
