import { ErrorCode } from '@bui-help/shared-types';
import { HttpStatus } from '@nestjs/common';
import Redis from 'ioredis';
import { MetaRpcRateLimiterService } from '../src/broker/metarpc/metarpc-rate-limiter.service';
import { MetaRpcTerminalLockService } from '../src/broker/metarpc/metarpc-terminal-lock.service';
import { AppConfigService } from '../src/config/app-config.service';
import { CacheAndEventBus } from '../src/redis/event-bus.interface';

describe('Phase 6.1A: MetaRPC Distributed Terminal Lock (integration)', () => {
  it('fails closed during Redis outage and enforces owner-only renew/release in memory mode', async () => {
    const unavailableRedisBus: CacheAndEventBus = {
      mode: 'redis',
      get: async () => null,
      set: async () => undefined,
      del: async () => undefined,
      publish: async () => undefined,
      subscribe: async () => undefined,
      unsubscribe: async () => undefined,
      checkHealth: async () => ({ ok: false, mode: 'redis', detail: 'simulated outage' }),
      getCommandClient: () => null,
      getRedisAdapterClients: () => null,
    };

    const outageLock = new MetaRpcTerminalLockService(unavailableRedisBus);
    const key = MetaRpcTerminalLockService.buildLockKey('Lirunex-Demo', 'guid-outage');
    expect(await outageLock.acquire(key, 30)).toBeNull();
    expect(
      await outageLock.renew({ key, ownerToken: 'tok-1', ttlSec: 30 }, 30),
    ).toBe(false);
    expect(await outageLock.release({ key, ownerToken: 'tok-1', ttlSec: 30 })).toBe(false);

    const memBus: CacheAndEventBus = {
      ...unavailableRedisBus,
      mode: 'memory',
    };
    const memLock = new MetaRpcTerminalLockService(memBus);
    const h1 = await memLock.acquire(key, 30);
    expect(h1).not.toBeNull();
    expect(await memLock.acquire(key, 30)).toBeNull();
    expect(await memLock.renew({ ...h1!, ownerToken: 'wrong' }, 30)).toBe(false);
    expect(await memLock.release({ ...h1!, ownerToken: 'wrong' })).toBe(false);
    expect(await memLock.renew(h1!, 45)).toBe(true);
    expect(await memLock.release(h1!)).toBe(true);
    const h2 = await memLock.acquire(key, 30);
    expect(h2).not.toBeNull();
    await memLock.release(h2!);
  });

  const runLiveRedis = process.env.CACHE_DRIVER === 'redis';
  (runLiveRedis ? it : it.skip)(
    'enforces atomic SET NX EX acquisition, owner-token Lua renew/release, and contention on live Redis 7',
    async () => {
      const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');
      try {
        const redisBus: CacheAndEventBus = {
          mode: 'redis',
          get: (k) => redis.get(k),
          set: async (k, v, ttl) => {
            if (ttl) await redis.set(k, v, 'EX', ttl);
            else await redis.set(k, v);
          },
          del: async (k) => {
            await redis.del(k);
          },
          publish: async () => undefined,
          subscribe: async () => undefined,
          unsubscribe: async () => undefined,
          checkHealth: async () => ({ ok: true, mode: 'redis' }),
          getCommandClient: () => redis,
          getRedisAdapterClients: () => null,
        };

        const svcA = new MetaRpcTerminalLockService(redisBus);
        const svcB = new MetaRpcTerminalLockService(redisBus);
        const key = MetaRpcTerminalLockService.buildLockKey(
          'ci-demo',
          `term-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        );

        const [resA, resB] = await Promise.all([svcA.acquire(key, 20), svcB.acquire(key, 20)]);
        const winners = [resA, resB].filter(Boolean);
        expect(winners).toHaveLength(1);
        const winner = winners[0]!;

        // Wrong owner cannot renew or release.
        expect(await svcB.renew({ ...winner, ownerToken: 'forged-token' }, 20)).toBe(false);
        expect(await svcB.release({ ...winner, ownerToken: 'forged-token' })).toBe(false);

        // Owner can renew, verify TTL remains active, release, and re-acquire cleanly.
        expect(await svcA.renew(winner, 25)).toBe(true);
        const ttl = await redis.ttl(key);
        expect(ttl).toBeGreaterThan(0);
        expect(ttl).toBeLessThanOrEqual(25);

        expect(await svcA.release(winner)).toBe(true);
        expect(await svcB.acquire(key, 20)).not.toBeNull();
        await redis.del(key);
      } finally {
        await redis.quit();
      }
    },
  );

  (runLiveRedis ? it : it.skip)(
    'enforces sliding 60s window across minute boundaries, multi-instance quota, CRITICAL reserve, and cooldown propagation on live Redis 7',
    async () => {
      const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');
      const terminalId = `ci-rl-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const scope = MetaRpcRateLimiterService.hashTerminalScope('ci-demo', terminalId);
      const winKey = `metarpc:rl:win:${scope}`;
      const cdKey = `metarpc:rl:cooldown:${scope}`;
      try {
        const redisBus: CacheAndEventBus = {
          mode: 'redis',
          get: (k) => redis.get(k),
          set: async (k, v, ttl) => {
            if (ttl) await redis.set(k, v, 'EX', ttl);
            else await redis.set(k, v);
          },
          del: async (k) => {
            await redis.del(k);
          },
          publish: async () => undefined,
          subscribe: async () => undefined,
          unsubscribe: async () => undefined,
          checkHealth: async () => ({ ok: true, mode: 'redis' }),
          getCommandClient: () => redis,
          getRedisAdapterClients: () => null,
        };
        const cfg = {
          metarpcRestMaxRequestsPerMinute: 12,
          metarpcRestReservedRpm: 2,
        } as AppConfigService;
        const limiterA = new MetaRpcRateLimiterService(cfg, redisBus);
        const limiterB = new MetaRpcRateLimiterService(cfg, redisBus);

        // Place requests right at a minute boundary (t=59,900 and t=60,050) to prove zero boundary burst.
        const minuteBase = Math.floor(Date.now() / 60_000) * 60_000;
        const tBefore = minuteBase + 59_900;
        const tAfter = minuteBase + 60_050;

        for (let i = 0; i < 5; i += 1) {
          await limiterA.acquireSlot({
            server: 'ci-demo',
            terminalId,
            endpoint: '/SymbolParamsMany',
            priority: 'NORMAL',
            deadlineMs: 200,
            nowFn: () => tBefore,
          });
          await limiterB.acquireSlot({
            server: 'ci-demo',
            terminalId,
            endpoint: '/SymbolParamsMany',
            priority: 'NORMAL',
            deadlineMs: 200,
            nowFn: () => tAfter,
          });
        }

        // 11th NORMAL call just after calendar minute rollover must STILL be rejected!
        await expect(
          limiterA.acquireSlot({
            server: 'ci-demo',
            terminalId,
            endpoint: '/SymbolParamsMany',
            priority: 'NORMAL',
            deadlineMs: 200,
            nowFn: () => tAfter + 50,
          }),
        ).rejects.toMatchObject({
          code: ErrorCode.RATE_LIMITED,
          status: HttpStatus.TOO_MANY_REQUESTS,
        });

        // Reserved CRITICAL capacity remains usable across instances.
        await limiterB.acquireSlot({
          server: 'ci-demo',
          terminalId,
          endpoint: '/CheckConnect',
          priority: 'CRITICAL',
          deadlineMs: 200,
          nowFn: () => tAfter + 50,
        });
        await limiterA.acquireSlot({
          server: 'ci-demo',
          terminalId,
          endpoint: '/QuoteHistory/Bars',
          priority: 'CRITICAL',
          deadlineMs: 200,
          nowFn: () => tAfter + 50,
        });

        // Verify raw terminal ID never appears in any Redis rate-limiter key.
        const rlKeys = await redis.keys('metarpc:rl:*');
        expect(rlKeys.some((k) => k.includes(terminalId))).toBe(false);

        // Once sliding 60s window expires (tBefore + 60,001), NORMAL calls succeed again.
        await limiterA.acquireSlot({
          server: 'ci-demo',
          terminalId,
          endpoint: '/SymbolParamsMany',
          priority: 'NORMAL',
          deadlineMs: 200,
          nowFn: () => tBefore + 60_001,
        });

        // Provider cooldown written by Instance A must block Instance B immediately.
        await limiterA.reportProviderThrottle({
          server: 'ci-demo',
          terminalId,
          retryAfterMs: 3000,
        });
        await expect(
          limiterB.acquireSlot({
            server: 'ci-demo',
            terminalId,
            endpoint: '/CheckConnect',
            priority: 'CRITICAL',
            deadlineMs: 200,
          }),
        ).rejects.toMatchObject({
          code: ErrorCode.RATE_LIMITED,
          status: HttpStatus.TOO_MANY_REQUESTS,
        });
      } finally {
        await redis.del(winKey, cdKey);
        await redis.quit();
      }
    },
  );
});
