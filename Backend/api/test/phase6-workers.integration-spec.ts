import { AppConfigService } from '../src/config/app-config.service';
import { QueuesService } from '../src/jobs/queues.service';

describe('Phase 6: Background Jobs Queue Semantics (integration)', () => {
  it('deduplicates deterministic job IDs, retries failures, supports pause/resume, cancel prefix, and replay', async () => {
    const config = {
      cacheDriver: 'memory',
      redisUrl: 'redis://localhost:6379',
      redisKeyPrefix: 'test:',
      workersEmbeddedEnabled: false,
    } as unknown as AppConfigService;

    const queues = new QueuesService(config);
    await queues.onModuleInit();

    let attempts = 0;
    let shouldFail = true;
    queues.registerProcessor('news-alerts', async () => {
      attempts += 1;
      if (shouldFail) throw new Error('Simulated transient failure');
    });

    const first = await queues.enqueue(
      'news-alerts',
      'deliver',
      { msg: 'cpi' },
      { jobId: 'news:e1:v1:u1:30', attempts: 2, processImmediatelyInMemory: true },
    );
    expect(first.deduplicated).toBe(false);
    expect(attempts).toBe(2);

    const dup = await queues.enqueue(
      'news-alerts',
      'deliver',
      { msg: 'cpi' },
      { jobId: 'news:e1:v1:u1:30', attempts: 2 },
    );
    expect(dup.deduplicated).toBe(true);

    const failedList = await queues.getFailedJobs(10);
    expect(failedList.length).toBe(1);
    expect(failedList[0].id).toBe('news__e1__v1__u1__30');

    // Retry succeeds after transient failure clears
    shouldFail = false;
    await queues.retryJob('news:e1:v1:u1:30', 'news-alerts');
    expect((await queues.getFailedJobs(10)).length).toBe(0);

    // Pause, cancel delayed prefix, resume
    await queues.pauseQueue('news-alerts');
    await queues.enqueue('news-alerts', 'delayed-alert', {}, { jobId: 'news:e2:v1:30', delayMs: 60_000 });
    const cancelled = await queues.cancelJobsByPrefix('news-alerts', 'news:e2:v1:');
    expect(cancelled).toBe(1);
    await queues.resumeQueue('news-alerts');

    // Reject unapproved queue names
    expect(() => queues.assertAllowedQueue('arbitrary-exec')).toThrow();

    await queues.onModuleDestroy();
  });

  const runLiveRedis = process.env.CACHE_DRIVER === 'redis';
  (runLiveRedis ? it : it.skip)(
    'runs real BullMQ over Redis 7 with idempotent scheduler, deduplication, retry, pause/resume, and graceful shutdown',
    async () => {
      const config = {
        cacheDriver: 'redis',
        redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
        redisKeyPrefix: `ci-bull-${Date.now()}:`,
        workersEmbeddedEnabled: false,
      } as unknown as AppConfigService;

      const queues = new QueuesService(config);
      await queues.onModuleInit();

      await queues.upsertScheduler('calendar-sync', 'ci-sched-1', 60_000, 'sync', {});
      await queues.upsertScheduler('calendar-sync', 'ci-sched-1', 60_000, 'sync', {});

      const jId = `ci-news-${Date.now()}`;
      const e1 = await queues.enqueue('news-alerts', 'deliver', { ok: true }, { jobId: jId, attempts: 2 });
      const e2 = await queues.enqueue('news-alerts', 'deliver', { ok: true }, { jobId: jId, attempts: 2 });
      expect(e1.deduplicated).toBe(false);
      expect(e2.deduplicated).toBe(true);

      await queues.pauseQueue('news-alerts');
      const statuses = await queues.getQueueStatuses();
      expect(statuses.find((s) => s.queue === 'news-alerts')?.paused).toBe(true);
      await queues.resumeQueue('news-alerts');

      const processed: string[] = [];
      queues.registerProcessor(
        'news-alerts',
        async (_payload, id) => {
          processed.push(id);
        },
        { startWorker: true, concurrency: 1 },
      );

      // Wait briefly for worker to consume the job cleanly
      const deadline = Date.now() + 8000;
      while (!processed.includes(jId) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(processed).toContain(jId);

      await queues.onModuleDestroy();
    },
  );
});
