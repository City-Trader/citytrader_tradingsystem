import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../../redis/event-bus.interface';

export interface TerminalLockHandle {
  key: string;
  ownerToken: string;
  ttlSec: number;
}

interface MemoryLockEntry {
  ownerToken: string;
  expiresAtMs: number;
}

const RELEASE_IF_OWNER_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

const RENEW_IF_OWNER_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("expire", KEYS[1], ARGV[2])
else
  return 0
end
`;

/**
 * Distributed single-owner lock ensuring multiple API instances or restarts never open
 * duplicate connections/terminals against the same MetaRPC terminal identity.
 */
@Injectable()
export class MetaRpcTerminalLockService {
  private readonly memoryLocks = new Map<string, MemoryLockEntry>();

  constructor(@Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus) {}

  public static buildLockKey(server: string, terminalId: string): string {
    return `metarpc:terminal-lock:${server.trim().toLowerCase()}:${terminalId.trim().toLowerCase()}`;
  }

  public async acquire(key: string, ttlSec: number): Promise<TerminalLockHandle | null> {
    const ownerToken = randomUUID();
    const safeTtl = Math.max(10, Math.trunc(ttlSec));
    const redis = this.bus.getCommandClient();

    if (this.bus.mode === 'redis') {
      // Fail closed during Redis outages — NEVER fall back to per-instance memory locks.
      if (!redis) {
        return null;
      }
      try {
        const result = await redis.set(key, ownerToken, 'EX', safeTtl, 'NX');
        if (result !== 'OK') {
          return null;
        }
        return { key, ownerToken, ttlSec: safeTtl };
      } catch {
        return null;
      }
    }

    const now = Date.now();
    const existing = this.memoryLocks.get(key);
    if (existing && existing.expiresAtMs > now) {
      return null;
    }
    this.memoryLocks.set(key, {
      ownerToken,
      expiresAtMs: now + safeTtl * 1000,
    });
    return { key, ownerToken, ttlSec: safeTtl };
  }

  public async renew(handle: TerminalLockHandle, ttlSec = handle.ttlSec): Promise<boolean> {
    const safeTtl = Math.max(10, Math.trunc(ttlSec));
    const redis = this.bus.getCommandClient();
    if (this.bus.mode === 'redis') {
      if (!redis) {
        return false;
      }
      try {
        const updated = await redis.eval(
          RENEW_IF_OWNER_LUA,
          1,
          handle.key,
          handle.ownerToken,
          String(safeTtl),
        );
        return Number(updated) === 1;
      } catch {
        return false;
      }
    }

    const now = Date.now();
    const existing = this.memoryLocks.get(handle.key);
    if (!existing || existing.ownerToken !== handle.ownerToken || existing.expiresAtMs <= now) {
      return false;
    }
    existing.expiresAtMs = now + safeTtl * 1000;
    return true;
  }

  public async release(handle: TerminalLockHandle): Promise<boolean> {
    const redis = this.bus.getCommandClient();
    if (this.bus.mode === 'redis') {
      if (!redis) {
        return false;
      }
      try {
        const deleted = await redis.eval(
          RELEASE_IF_OWNER_LUA,
          1,
          handle.key,
          handle.ownerToken,
        );
        return Number(deleted) === 1;
      } catch {
        return false;
      }
    }

    const existing = this.memoryLocks.get(handle.key);
    if (!existing || existing.ownerToken !== handle.ownerToken) {
      return false;
    }
    this.memoryLocks.delete(handle.key);
    return true;
  }
}
