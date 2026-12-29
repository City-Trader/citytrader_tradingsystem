import { ErrorCode, MarketDataProviderType } from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../../redis/event-bus.interface';

export type MetaRpcRequestPriority = 'CRITICAL' | 'NORMAL';

export interface MetaRpcRateLimiterMetrics {
  requestsPerMinute: number;
  requestsByEndpoint: Record<string, number>;
  rateLimitRejectionsLocal: number;
  rateLimitRejectionsProvider: number;
  rateLimitRejectionsRedis: number;
  pendingQueueSize: number;
  lastLatencyMs: number;
  avgLatencyMs: number;
}

const SLIDING_WINDOW_MS = 60_000;

const CONSUME_SLIDING_WINDOW_LUA = `
local windowKey = KEYS[1]
local cooldownKey = KEYS[2]
local limit = tonumber(ARGV[1])
local nowMs = tonumber(ARGV[2])
local windowMs = tonumber(ARGV[3])
local member = ARGV[4]

local cd = tonumber(redis.call("get", cooldownKey) or "0")
if cd > nowMs then
  return {0, -1, cd - nowMs}
end

redis.call("zremrangebyscore", windowKey, "-inf", nowMs - windowMs)
local current = redis.call("zcard", windowKey)
if current >= limit then
  local oldest = redis.call("zrange", windowKey, 0, 0, "WITHSCORES")
  local waitMs = 1000
  if #oldest >= 2 then
    waitMs = math.max(100, (tonumber(oldest[2]) + windowMs) - nowMs)
  end
  return {0, current, waitMs}
end

redis.call("zadd", windowKey, nowMs, member)
redis.call("pexpire", windowKey, windowMs + 5000)
return {1, current + 1, 0}
`;

export function parseProviderRetryAfterMs(
  retryAfterHeader: string | null | undefined,
  errorMessage: string | null | undefined,
  fallbackMs = 1500,
): number {
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    const asSec = Number(trimmed);
    if (Number.isFinite(asSec) && asSec > 0) {
      return Math.min(30_000, Math.max(250, Math.round(asSec * 1000)));
    }
    const asDate = Date.parse(trimmed);
    if (Number.isFinite(asDate)) {
      return Math.min(30_000, Math.max(250, asDate - Date.now()));
    }
  }
  if (errorMessage) {
    const m = errorMessage.match(/retry\s+after\s+(\d+(?:\.\d+)?)\s*s/i);
    if (m) {
      const secs = Number(m[1]);
      if (Number.isFinite(secs) && secs > 0) {
        return Math.min(30_000, Math.max(250, Math.round(secs * 1000)));
      }
    }
  }
  return Math.max(250, fallbackMs);
}

export function isProviderThrottleSignal(
  httpStatus: number,
  errorCode?: string | null,
  errorMessage?: string | null,
): boolean {
  if (httpStatus === 429) return true;
  if (errorCode === 'TERMINAL_RATE_LIMIT_EXCEEDED') return true;
  if (errorMessage && /more than\s+\d+\s+calls|rate.?limit/i.test(errorMessage)) return true;
  return false;
}

/**
 * Shared terminal-scoped REST request budget for MetaRPC (default provider limit: 300/min).
 *
 * Guarantees:
 *  - Coordinates quota across API instances via atomic Redis Lua minute buckets.
 *  - Fails closed when Redis mode is active and Redis is unavailable (never bypasses budget).
 *  - Reserves configurable headroom (`METARPC_REST_RESERVED_RPM`) for CRITICAL health/reconciliation calls.
 *  - Bounds pending queue depth and wait deadlines to apply backpressure without retry storms.
 *  - Never logs, stores, or exposes raw terminal IDs or API keys (uses SHA-256 scope hash).
 */
@Injectable()
export class MetaRpcRateLimiterService {
  private readonly maxQueueSize = 50;
  private readonly defaultDeadlineMs = 5_000;
  private readonly memoryWindows = new Map<string, number[]>();
  private readonly memoryCooldowns = new Map<string, number>();

  private readonly requestTimestamps: number[] = [];
  private readonly endpointCounts = new Map<string, number>();
  private rateLimitRejectionsLocal = 0;
  private rateLimitRejectionsProvider = 0;
  private rateLimitRejectionsRedis = 0;
  private pendingQueueSize = 0;
  private lastLatencyMs = 0;
  private latencySumMs = 0;
  private latencySamples = 0;

  constructor(
    private readonly config: AppConfigService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public static hashTerminalScope(server: string, terminalId: string): string {
    return createHash('sha256')
      .update(`${server.trim().toLowerCase()}:${terminalId.trim().toLowerCase()}`)
      .digest('hex')
      .slice(0, 16);
  }

  public async acquireSlot(options: {
    server: string;
    terminalId: string;
    endpoint: string;
    priority?: MetaRpcRequestPriority;
    deadlineMs?: number;
    nowFn?: () => number;
    sleepFn?: (ms: number) => Promise<void>;
  }): Promise<void> {
    const priority = options.priority ?? 'NORMAL';
    const nowFn = options.nowFn ?? (() => Date.now());
    const sleepFn = options.sleepFn ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    const deadlineAt = nowFn() + Math.max(200, options.deadlineMs ?? this.defaultDeadlineMs);

    if (this.pendingQueueSize >= this.maxQueueSize) {
      this.rateLimitRejectionsLocal += 1;
      throw new AppException(
        ErrorCode.RATE_LIMITED,
        'MetaRPC request queue is full; applying backpressure.',
        HttpStatus.TOO_MANY_REQUESTS,
        { provider: MarketDataProviderType.METARPC, endpoint: options.endpoint },
      );
    }

    const scope = MetaRpcRateLimiterService.hashTerminalScope(options.server, options.terminalId);
    const maxRpm = Math.max(10, Math.min(300, this.config.metarpcRestMaxRequestsPerMinute));
    const reserved = Math.max(0, Math.min(maxRpm - 1, this.config.metarpcRestReservedRpm));
    const effectiveLimit = priority === 'CRITICAL' ? maxRpm : Math.max(1, maxRpm - reserved);

    this.pendingQueueSize += 1;
    try {
      while (true) {
        const nowMs = nowFn();
        const result = await this.tryConsume(scope, effectiveLimit, nowMs);

        if (result.status === 'REDIS_UNAVAILABLE') {
          this.rateLimitRejectionsRedis += 1;
          throw new AppException(
            ErrorCode.BROKER_UNAVAILABLE,
            'Shared MetaRPC rate limiter unavailable (Redis error); failing closed.',
            HttpStatus.SERVICE_UNAVAILABLE,
            { provider: MarketDataProviderType.METARPC, reason: 'RATE_LIMITER_REDIS_UNAVAILABLE' },
          );
        }

        if (result.status === 'ALLOWED') {
          this.recordAllowed(options.endpoint, nowMs);
          return;
        }

        if (result.waitMs > deadlineAt - nowMs || nowMs >= deadlineAt) {
          this.rateLimitRejectionsLocal += 1;
          throw new AppException(
            ErrorCode.RATE_LIMITED,
            `MetaRPC ${priority} REST budget reached (${effectiveLimit}/min); try again later.`,
            HttpStatus.TOO_MANY_REQUESTS,
            {
              provider: MarketDataProviderType.METARPC,
              endpoint: options.endpoint,
              priority,
              limitPerMinute: effectiveLimit,
            },
          );
        }

        const waitMs = Math.max(100, result.waitMs);
        await sleepFn(waitMs);
      }
    } finally {
      this.pendingQueueSize = Math.max(0, this.pendingQueueSize - 1);
    }
  }

  public async reportProviderThrottle(options: {
    server: string;
    terminalId: string;
    retryAfterMs: number;
    nowFn?: () => number;
  }): Promise<void> {
    this.rateLimitRejectionsProvider += 1;
    const nowMs = (options.nowFn ?? (() => Date.now()))();
    const safeMs = Math.max(250, Math.min(30_000, Math.trunc(options.retryAfterMs)));
    const cooldownUntil = nowMs + safeMs;
    const scope = MetaRpcRateLimiterService.hashTerminalScope(options.server, options.terminalId);
    const key = `metarpc:rl:cooldown:${scope}`;

    const redis = this.bus.getCommandClient();
    if (this.bus.mode === 'redis' && redis) {
      try {
        await redis.set(key, String(cooldownUntil), 'PX', safeMs);
      } catch {
        // Local cooldown still protects this instance immediately.
      }
    }
    const prev = this.memoryCooldowns.get(key) ?? 0;
    this.memoryCooldowns.set(key, Math.max(prev, cooldownUntil));
  }

  public recordLatency(endpoint: string, durationMs: number): void {
    const safe = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
    this.lastLatencyMs = safe;
    this.latencySumMs += safe;
    this.latencySamples += 1;
    if (!this.endpointCounts.has(endpoint)) {
      this.endpointCounts.set(endpoint, 0);
    }
  }

  public getMetrics(nowMs = Date.now()): MetaRpcRateLimiterMetrics {
    const cutoff = nowMs - 60_000;
    while (this.requestTimestamps.length > 0 && this.requestTimestamps[0] < cutoff) {
      this.requestTimestamps.shift();
    }
    const byEndpoint: Record<string, number> = {};
    for (const [k, v] of this.endpointCounts.entries()) {
      byEndpoint[k] = v;
    }
    return {
      requestsPerMinute: this.requestTimestamps.length,
      requestsByEndpoint: byEndpoint,
      rateLimitRejectionsLocal: this.rateLimitRejectionsLocal,
      rateLimitRejectionsProvider: this.rateLimitRejectionsProvider,
      rateLimitRejectionsRedis: this.rateLimitRejectionsRedis,
      pendingQueueSize: this.pendingQueueSize,
      lastLatencyMs: Math.round(this.lastLatencyMs * 100) / 100,
      avgLatencyMs:
        this.latencySamples > 0
          ? Math.round((this.latencySumMs / this.latencySamples) * 100) / 100
          : 0,
    };
  }

  private async tryConsume(
    scope: string,
    limit: number,
    nowMs: number,
  ): Promise<
    { status: 'ALLOWED' } | { status: 'THROTTLED'; waitMs: number } | { status: 'REDIS_UNAVAILABLE' }
  > {
    const windowKey = `metarpc:rl:win:${scope}`;
    const cooldownKey = `metarpc:rl:cooldown:${scope}`;
    const member = `${nowMs}:${randomBytes(6).toString('hex')}`;

    const redis = this.bus.getCommandClient();
    if (this.bus.mode === 'redis') {
      if (!redis) {
        return { status: 'REDIS_UNAVAILABLE' };
      }
      try {
        const raw = (await redis.eval(
          CONSUME_SLIDING_WINDOW_LUA,
          2,
          windowKey,
          cooldownKey,
          String(limit),
          String(nowMs),
          String(SLIDING_WINDOW_MS),
          member,
        )) as [number, number, number];
        if (Number(raw?.[0]) === 1) {
          return { status: 'ALLOWED' };
        }
        return { status: 'THROTTLED', waitMs: Math.max(100, Number(raw?.[2] ?? 1000)) };
      } catch {
        return { status: 'REDIS_UNAVAILABLE' };
      }
    }

    const cooldownUntil = this.memoryCooldowns.get(cooldownKey) ?? 0;
    if (cooldownUntil > nowMs) {
      return { status: 'THROTTLED', waitMs: cooldownUntil - nowMs };
    }

    const cutoff = nowMs - SLIDING_WINDOW_MS;
    const timestamps = this.memoryWindows.get(windowKey) ?? [];
    while (timestamps.length > 0 && timestamps[0] <= cutoff) {
      timestamps.shift();
    }

    if (timestamps.length >= limit) {
      this.memoryWindows.set(windowKey, timestamps);
      const waitMs = Math.max(100, timestamps[0] + SLIDING_WINDOW_MS - nowMs);
      return { status: 'THROTTLED', waitMs };
    }

    timestamps.push(nowMs);
    this.memoryWindows.set(windowKey, timestamps);
    this.pruneMemoryWindows(nowMs);
    return { status: 'ALLOWED' };
  }

  private recordAllowed(endpoint: string, nowMs: number): void {
    this.requestTimestamps.push(nowMs);
    const cutoff = nowMs - SLIDING_WINDOW_MS;
    while (this.requestTimestamps.length > 0 && this.requestTimestamps[0] < cutoff) {
      this.requestTimestamps.shift();
    }
    this.endpointCounts.set(endpoint, (this.endpointCounts.get(endpoint) ?? 0) + 1);
  }

  private pruneMemoryWindows(nowMs: number): void {
    const cutoff = nowMs - SLIDING_WINDOW_MS;
    for (const [k, ts] of this.memoryWindows.entries()) {
      while (ts.length > 0 && ts[0] <= cutoff) {
        ts.shift();
      }
      if (ts.length === 0) {
        this.memoryWindows.delete(k);
      }
    }
    for (const [k, cd] of this.memoryCooldowns.entries()) {
      if (cd <= nowMs) {
        this.memoryCooldowns.delete(k);
      }
    }
  }
}
