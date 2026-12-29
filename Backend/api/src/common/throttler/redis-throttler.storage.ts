import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../../redis/event-bus.interface';

/**
 * Shared Redis-backed ThrottlerStorage when CACHE_DRIVER=redis,
 * with explicit dev-only in-memory fallback when CACHE_DRIVER=memory.
 *
 * Uses atomic Redis INCR + PEXPIRE via ioredis client when available.
 * Fails closed (throws) on Redis errors in redis mode so rate-limited auth
 * endpoints cannot silently bypass throttling during outages.
 */
@Injectable()
export class SharedThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(SharedThrottlerStorage.name);
  private readonly localHits = new Map<string, { total: number; expiresAt: number; blockUntil: number }>();

  constructor(@Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus) {}

  public async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const namespaced = `throttle:${throttlerName}:${key}`;
    if (this.bus.mode === 'redis') {
      const client = this.bus.getCommandClient();
      if (!client) {
        this.logger.error('Redis client unavailable for throttling — failing closed.');
        throw new Error('Throttle storage unavailable.');
      }
      try {
        const blockKey = `${namespaced}:blocked`;
        const blockedTtl = await client.pttl(blockKey);
        if (blockedTtl > 0) {
          return {
            totalHits: limit + 1,
            timeToExpire: Math.ceil(blockedTtl / 1000),
            isBlocked: true,
            timeToBlockExpire: Math.ceil(blockedTtl / 1000),
          };
        }

        const total = await client.incr(namespaced);
        if (total === 1) {
          await client.pexpire(namespaced, ttl);
        }
        const pttl = await client.pttl(namespaced);
        const timeToExpire = Math.max(1, Math.ceil((pttl > 0 ? pttl : ttl) / 1000));

        let isBlocked = false;
        let timeToBlockExpire = 0;
        if (total > limit && blockDuration > 0) {
          isBlocked = true;
          await client.set(blockKey, '1', 'PX', blockDuration);
          timeToBlockExpire = Math.max(1, Math.ceil(blockDuration / 1000));
        }
        return { totalHits: total, timeToExpire, isBlocked, timeToBlockExpire };
      } catch (error) {
        this.logger.error(
          { err: error instanceof Error ? error.message : 'redis_error' },
          'Redis throttle error — failing closed.',
        );
        throw error;
      }
    }

    // Explicit non-production memory mode (or single-node Redis adapter disabled in non-prod)
    const now = Date.now();
    let rec = this.localHits.get(namespaced);
    if (!rec || now >= rec.expiresAt) {
      rec = { total: 0, expiresAt: now + ttl, blockUntil: 0 };
    }
    if (rec.blockUntil > now) {
      return {
        totalHits: limit + 1,
        timeToExpire: Math.max(1, Math.ceil((rec.expiresAt - now) / 1000)),
        isBlocked: true,
        timeToBlockExpire: Math.max(1, Math.ceil((rec.blockUntil - now) / 1000)),
      };
    }

    rec.total += 1;
    let isBlocked = false;
    let timeToBlockExpire = 0;
    if (rec.total > limit && blockDuration > 0) {
      rec.blockUntil = now + blockDuration;
      isBlocked = true;
      timeToBlockExpire = Math.max(1, Math.ceil(blockDuration / 1000));
    }
    this.localHits.set(namespaced, rec);

    return {
      totalHits: rec.total,
      timeToExpire: Math.max(1, Math.ceil((rec.expiresAt - now) / 1000)),
      isBlocked,
      timeToBlockExpire,
    };
  }
}
