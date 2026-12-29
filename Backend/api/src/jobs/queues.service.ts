import {
  ErrorCode,
  FailedJobDto,
  JobQueueStatusDto,
  PHASE6_QUEUE_NAMES,
  Phase6QueueName,
} from '@bui-help/shared-types';
import { HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { JobsOptions, Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';

export type QueueProcessorHandler = (payload: Record<string, unknown>, jobId: string) => Promise<void>;

interface MemoryJobRecord {
  id: string;
  queue: Phase6QueueName;
  name: string;
  data: Record<string, unknown>;
  status: 'waiting' | 'active' | 'completed' | 'failed' | 'delayed';
  attemptsMade: number;
  maxAttempts: number;
  failedReason: string | null;
  runAtMs: number;
  createdAt: string;
}

const ALLOWED_QUEUE_SET = new Set<string>(PHASE6_QUEUE_NAMES);

/**
 * BullMQ background job orchestrator with isolated Redis connections.
 * - Uses dedicated ioredis connections with `maxRetriesPerRequest: null` (never shares
 *   blocking worker connections with cache/HTTP quote operations).
 * - Uses BullMQ `upsertJobScheduler` for idempotent multi-instance recurring schedules.
 * - Falls back to a deterministic in-memory queue when `CACHE_DRIVER=memory` (local/unit/memory-E2E).
 * - Delivery is at-least-once; all processors MUST be idempotent.
 */
@Injectable()
export class QueuesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueuesService.name);
  private readonly driver: 'bullmq' | 'memory';
  private readonly queues = new Map<Phase6QueueName, Queue>();
  private readonly workers = new Map<Phase6QueueName, Worker>();
  private readonly producerConn: Redis | null = null;
  private readonly workerConns: Redis[] = [];
  private readonly processors = new Map<Phase6QueueName, QueueProcessorHandler>();

  // In-memory state for CACHE_DRIVER=memory
  private readonly memoryJobs = new Map<string, MemoryJobRecord>();
  private readonly pausedQueues = new Set<Phase6QueueName>();
  private readonly lastErrors = new Map<Phase6QueueName, string | null>();
  private readonly memorySchedulers = new Map<string, { queue: Phase6QueueName; name: string; everyMs: number }>();
  private isShuttingDown = false;

  constructor(private readonly config: AppConfigService) {
    this.driver = config.cacheDriver === 'redis' ? 'bullmq' : 'memory';
    if (this.driver === 'bullmq') {
      this.producerConn = new Redis(config.redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
        lazyConnect: true,
        retryStrategy: (times) => (this.isShuttingDown ? null : Math.min(times * 250, 5000)),
      });
      this.producerConn.on('error', (err) =>
        this.logger.warn({ err: err.message }, 'BullMQ producer Redis error'),
      );
    }
  }

  public get activeDriver(): 'bullmq' | 'memory' {
    return this.driver;
  }

  public async onModuleInit(): Promise<void> {
    if (this.driver === 'bullmq' && this.producerConn) {
      try {
        await this.producerConn.connect();
        for (const name of PHASE6_QUEUE_NAMES) {
          this.queues.set(
            name,
            new Queue(name, {
              connection: this.producerConn,
              prefix: `${this.config.redisKeyPrefix}bull`,
              defaultJobOptions: {
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
                removeOnComplete: { age: 86400, count: 500 },
                removeOnFail: { age: 604800, count: 1000 },
              },
            }),
          );
        }
        this.logger.log(`BullMQ initialized ${PHASE6_QUEUE_NAMES.length} queues (isolated Redis conn).`);
      } catch (err) {
        this.logger.error(
          { err: err instanceof Error ? err.message : err },
          'BullMQ producer failed to connect to Redis; queue operations will degrade safely.',
        );
      }
    }
  }

  public async onModuleDestroy(): Promise<void> {
    this.isShuttingDown = true;
    await Promise.allSettled(Array.from(this.workers.values()).map((w) => w.close()));
    await Promise.allSettled(Array.from(this.queues.values()).map((q) => q.close()));
    await Promise.allSettled(
      this.workerConns.map((c) => c.quit().catch(() => c.disconnect())),
    );
    if (this.producerConn) {
      await this.producerConn.quit().catch(() => this.producerConn?.disconnect());
    }
  }

  public assertAllowedQueue(queue: string): Phase6QueueName {
    if (!ALLOWED_QUEUE_SET.has(queue)) {
      throw new AppException(
        ErrorCode.JOB_QUEUE_NOT_ALLOWED,
        `Queue "${queue}" is not an approved Phase 6 queue.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return queue as Phase6QueueName;
  }

  public registerProcessor(
    queue: Phase6QueueName,
    handler: QueueProcessorHandler,
    options?: { startWorker?: boolean; concurrency?: number },
  ): void {
    this.processors.set(queue, handler);
    const shouldStartWorker =
      options?.startWorker ?? this.config.workersEmbeddedEnabled;
    if (!shouldStartWorker || this.driver !== 'bullmq' || this.workers.has(queue)) {
      return;
    }
    const workerConn = new Redis(this.config.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      retryStrategy: (times) => (this.isShuttingDown ? null : Math.min(times * 250, 5000)),
    });
    workerConn.on('error', (err) =>
      this.logger.warn({ queue, err: err.message }, 'BullMQ worker Redis error'),
    );
    this.workerConns.push(workerConn);

    const worker = new Worker(
      queue,
      async (job) => {
        try {
          await handler((job.data ?? {}) as Record<string, unknown>, String(job.id ?? 'unknown'));
          this.lastErrors.set(queue, null);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Job processor error';
          this.lastErrors.set(queue, msg);
          throw err;
        }
      },
      {
        connection: workerConn,
        prefix: `${this.config.redisKeyPrefix}bull`,
        concurrency: options?.concurrency ?? 2,
      },
    );
    worker.on('error', (err) =>
      this.logger.warn({ queue, err: err.message }, 'BullMQ worker error'),
    );
    this.workers.set(queue, worker);
  }

  public async startRegisteredWorkers(concurrency = 2): Promise<void> {
    if (this.driver !== 'bullmq') return;
    for (const [queue, handler] of this.processors.entries()) {
      this.registerProcessor(queue, handler, { startWorker: true, concurrency });
    }
  }

  public async upsertScheduler(
    queue: Phase6QueueName,
    schedulerId: string,
    everyMs: number,
    jobName: string,
    data: Record<string, unknown> = {},
  ): Promise<void> {
    if (this.driver === 'bullmq') {
      const q = this.queues.get(queue);
      if (!q) return;
      await q.upsertJobScheduler(
        schedulerId,
        { every: everyMs },
        {
          name: jobName,
          data,
          opts: { attempts: 3, backoff: { type: 'exponential', delay: 2000 } },
        },
      );
      return;
    }
    this.memorySchedulers.set(schedulerId, { queue, name: jobName, everyMs });
  }

  private normalizeBullJobId(raw: string): string {
    return raw.replace(/:/g, '__');
  }

  public async enqueue(
    queue: Phase6QueueName,
    jobName: string,
    data: Record<string, unknown>,
    opts?: { jobId?: string; delayMs?: number; attempts?: number; processImmediatelyInMemory?: boolean },
  ): Promise<{ id: string; deduplicated: boolean }> {
    const rawJobId = opts?.jobId ?? `${queue}-${jobName}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const jobId = this.normalizeBullJobId(rawJobId);

    if (this.driver === 'bullmq') {
      const q = this.queues.get(queue);
      if (!q) {
        this.lastErrors.set(queue, 'Queue producer unavailable (Redis disconnected).');
        throw new AppException(
          ErrorCode.PROVIDER_UNAVAILABLE,
          `Background queue "${queue}" is currently unavailable.`,
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      const existing = opts?.jobId ? await q.getJob(jobId) : null;
      if (existing) {
        return { id: String(existing.id), deduplicated: true };
      }
      const jobOpts: JobsOptions = {
        jobId,
        delay: opts?.delayMs,
        attempts: opts?.attempts ?? 3,
        backoff: { type: 'exponential', delay: 1000 },
      };
      const added = await q.add(jobName, data, jobOpts);
      return { id: String(added.id), deduplicated: false };
    }

    if (opts?.jobId && this.memoryJobs.has(jobId)) {
      return { id: jobId, deduplicated: true };
    }
    const rec: MemoryJobRecord = {
      id: jobId,
      queue,
      name: jobName,
      data,
      status: opts?.delayMs && opts.delayMs > 0 ? 'delayed' : 'waiting',
      attemptsMade: 0,
      maxAttempts: opts?.attempts ?? 3,
      failedReason: null,
      runAtMs: Date.now() + (opts?.delayMs ?? 0),
      createdAt: new Date().toISOString(),
    };
    this.memoryJobs.set(jobId, rec);
    if (opts?.processImmediatelyInMemory && !this.pausedQueues.has(queue)) {
      await this.runMemoryJob(rec);
    }
    return { id: jobId, deduplicated: false };
  }

  public async runMemoryJob(rec: MemoryJobRecord): Promise<void> {
    const handler = this.processors.get(rec.queue);
    if (!handler || this.pausedQueues.has(rec.queue)) return;
    rec.status = 'active';
    while (rec.attemptsMade < rec.maxAttempts) {
      rec.attemptsMade += 1;
      try {
        await handler(rec.data, rec.id);
        rec.status = 'completed';
        rec.failedReason = null;
        this.lastErrors.set(rec.queue, null);
        return;
      } catch (err) {
        rec.failedReason = err instanceof Error ? err.message : 'Processor failed';
        this.lastErrors.set(rec.queue, rec.failedReason);
      }
    }
    rec.status = 'failed';
  }

  public async getQueueStatuses(): Promise<JobQueueStatusDto[]> {
    const results: JobQueueStatusDto[] = [];
    for (const queue of PHASE6_QUEUE_NAMES) {
      if (this.driver === 'bullmq') {
        const q = this.queues.get(queue);
        if (!q) {
          results.push({
            queue,
            driver: 'bullmq',
            paused: false,
            waiting: 0,
            active: 0,
            delayed: 0,
            completed: 0,
            failed: 0,
            lastError: this.lastErrors.get(queue) ?? 'Queue not connected',
          });
          continue;
        }
        try {
          const [counts, paused] = await Promise.all([
            q.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'),
            q.isPaused(),
          ]);
          results.push({
            queue,
            driver: 'bullmq',
            paused,
            waiting: counts.waiting ?? 0,
            active: counts.active ?? 0,
            delayed: counts.delayed ?? 0,
            completed: counts.completed ?? 0,
            failed: counts.failed ?? 0,
            lastError: this.lastErrors.get(queue) ?? null,
          });
        } catch (err) {
          results.push({
            queue,
            driver: 'bullmq',
            paused: false,
            waiting: 0,
            active: 0,
            delayed: 0,
            completed: 0,
            failed: 0,
            lastError: err instanceof Error ? err.message : 'Redis status read failed',
          });
        }
      } else {
        let waiting = 0;
        let active = 0;
        let delayed = 0;
        let completed = 0;
        let failed = 0;
        for (const j of this.memoryJobs.values()) {
          if (j.queue !== queue) continue;
          if (j.status === 'waiting') waiting += 1;
          else if (j.status === 'active') active += 1;
          else if (j.status === 'delayed') delayed += 1;
          else if (j.status === 'completed') completed += 1;
          else if (j.status === 'failed') failed += 1;
        }
        results.push({
          queue,
          driver: 'memory',
          paused: this.pausedQueues.has(queue),
          waiting,
          active,
          delayed,
          completed,
          failed,
          lastError: this.lastErrors.get(queue) ?? null,
        });
      }
    }
    return results;
  }

  public async getFailedJobs(limit = 50): Promise<FailedJobDto[]> {
    const out: FailedJobDto[] = [];
    if (this.driver === 'bullmq') {
      for (const queue of PHASE6_QUEUE_NAMES) {
        const q = this.queues.get(queue);
        if (!q) continue;
        try {
          const failed = await q.getFailed(0, Math.max(0, limit - 1));
          for (const j of failed) {
            out.push({
              id: String(j.id ?? ''),
              queue,
              name: j.name,
              failedReason: j.failedReason || 'Unknown failure',
              attemptsMade: j.attemptsMade ?? 0,
              timestamp: new Date(j.finishedOn ?? j.timestamp ?? Date.now()).toISOString(),
            });
          }
        } catch {
          // Ignore individual queue read failure; status endpoint reports queue error
        }
      }
      return out.slice(0, limit);
    }

    for (const j of this.memoryJobs.values()) {
      if (j.status === 'failed') {
        out.push({
          id: j.id,
          queue: j.queue,
          name: j.name,
          failedReason: j.failedReason ?? 'Unknown failure',
          attemptsMade: j.attemptsMade,
          timestamp: j.createdAt,
        });
      }
    }
    return out.slice(0, limit);
  }

  public async retryJob(jobId: string, queueHint?: string): Promise<{ queue: Phase6QueueName; id: string }> {
    const normalizedId = this.normalizeBullJobId(jobId);
    if (this.driver === 'bullmq') {
      const candidates = queueHint
        ? [this.assertAllowedQueue(queueHint)]
        : [...PHASE6_QUEUE_NAMES];
      for (const queue of candidates) {
        const q = this.queues.get(queue);
        if (!q) continue;
        const job = await q.getJob(normalizedId);
        if (job) {
          await job.retry();
          return { queue, id: normalizedId };
        }
      }
      throw new AppException(ErrorCode.JOB_NOT_FOUND, `Job "${jobId}" not found.`, HttpStatus.NOT_FOUND);
    }

    const mem = this.memoryJobs.get(normalizedId);
    if (!mem) {
      throw new AppException(ErrorCode.JOB_NOT_FOUND, `Job "${jobId}" not found.`, HttpStatus.NOT_FOUND);
    }
    if (queueHint && mem.queue !== queueHint) {
      throw new AppException(ErrorCode.JOB_NOT_FOUND, `Job "${jobId}" not found in queue "${queueHint}".`, HttpStatus.NOT_FOUND);
    }
    mem.attemptsMade = 0;
    mem.status = 'waiting';
    await this.runMemoryJob(mem);
    return { queue: mem.queue, id: mem.id };
  }

  public async pauseQueue(queueName: string): Promise<{ queue: Phase6QueueName; paused: true }> {
    const queue = this.assertAllowedQueue(queueName);
    if (this.driver === 'bullmq') {
      await this.queues.get(queue)?.pause();
    } else {
      this.pausedQueues.add(queue);
    }
    return { queue, paused: true };
  }

  public async resumeQueue(queueName: string): Promise<{ queue: Phase6QueueName; paused: false }> {
    const queue = this.assertAllowedQueue(queueName);
    if (this.driver === 'bullmq') {
      await this.queues.get(queue)?.resume();
    } else {
      this.pausedQueues.delete(queue);
    }
    return { queue, paused: false };
  }

  /** Helper for unit/E2E verification of memory retry semantics. */
  public async cancelJobsByPrefix(queue: Phase6QueueName, prefix: string): Promise<number> {
    const normalizedPrefix = this.normalizeBullJobId(prefix);
    let removed = 0;
    if (this.driver === 'bullmq') {
      const q = this.queues.get(queue);
      if (!q) return 0;
      const delayed = await q.getDelayed(0, 500);
      for (const job of delayed) {
        if (String(job.id ?? '').startsWith(normalizedPrefix)) {
          await job.remove();
          removed += 1;
        }
      }
      return removed;
    }
    for (const [id, rec] of this.memoryJobs.entries()) {
      if (rec.queue === queue && id.startsWith(normalizedPrefix) && (rec.status === 'delayed' || rec.status === 'waiting')) {
        this.memoryJobs.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  public async cancelJobsMatching(queue: Phase6QueueName, substring: string): Promise<number> {
    const normalizedSub = this.normalizeBullJobId(substring);
    let removed = 0;
    if (this.driver === 'bullmq') {
      const q = this.queues.get(queue);
      if (!q) return 0;
      const [delayed, waiting] = await Promise.all([q.getDelayed(0, 500), q.getWaiting(0, 500)]);
      for (const job of [...delayed, ...waiting]) {
        if (String(job.id ?? '').includes(normalizedSub)) {
          await job.remove();
          removed += 1;
        }
      }
      return removed;
    }
    for (const [id, rec] of this.memoryJobs.entries()) {
      if (
        rec.queue === queue &&
        id.includes(normalizedSub) &&
        (rec.status === 'delayed' || rec.status === 'waiting')
      ) {
        this.memoryJobs.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  public getRegisteredSchedulerIds(): string[] {
    return Array.from(this.memorySchedulers.keys());
  }
}
