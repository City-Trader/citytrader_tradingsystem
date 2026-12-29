import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { EventEmitter } from 'events';
import { CacheAndEventBus, EventHandler } from './event-bus.interface';

interface CacheEntry {
  value: string;
  expiresAtMsc: number | null;
}

/**
 * Explicit non-production in-memory cache and pub/sub bus.
 * Allowed ONLY when CACHE_DRIVER=memory and NODE_ENV != production.
 */
@Injectable()
export class MemoryBusService implements CacheAndEventBus, OnModuleInit {
  public readonly mode = 'memory' as const;
  private readonly logger = new Logger(MemoryBusService.name);
  private readonly store = new Map<string, CacheEntry>();
  private readonly emitter = new EventEmitter();
  private readonly wrappedHandlers = new WeakMap<EventHandler, (payload: string) => void>();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  public onModuleInit(): void {
    this.logger.warn(
      'CACHE_DRIVER=memory (non-production only). Using in-process cache and EventEmitter pub/sub.',
    );
  }

  public async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) {
      return null;
    }
    if (entry.expiresAtMsc !== null && Date.now() >= entry.expiresAtMsc) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  public async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    const expiresAtMsc = ttlSeconds && ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : null;
    this.store.set(key, { value, expiresAtMsc });
  }

  public async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  public async publish(channel: string, payload: string): Promise<void> {
    this.emitter.emit(channel, payload);
  }

  public async subscribe(channel: string, handler: EventHandler): Promise<void> {
    const listener = (payload: string) => handler(channel, payload);
    this.wrappedHandlers.set(handler, listener);
    this.emitter.on(channel, listener);
  }

  public async unsubscribe(channel: string, handler: EventHandler): Promise<void> {
    const listener = this.wrappedHandlers.get(handler);
    if (listener) {
      this.emitter.off(channel, listener);
      this.wrappedHandlers.delete(handler);
    }
  }

  public async checkHealth(): Promise<{ ok: boolean; mode: 'memory'; detail?: string }> {
    return { ok: true, mode: 'memory', detail: 'Non-production in-memory cache/bus active.' };
  }

  public getCommandClient(): null {
    return null;
  }

  public getRedisAdapterClients(): null {
    return null;
  }
}
