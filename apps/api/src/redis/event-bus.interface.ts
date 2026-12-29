import type Redis from 'ioredis';

export const CACHE_EVENT_BUS = Symbol('CACHE_EVENT_BUS');

export type EventHandler = (channel: string, payload: string) => void;

export interface CacheAndEventBus {
  readonly mode: 'redis' | 'memory';
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  publish(channel: string, payload: string): Promise<void>;
  subscribe(channel: string, handler: EventHandler): Promise<void>;
  unsubscribe(channel: string, handler: EventHandler): Promise<void>;
  checkHealth(): Promise<{ ok: boolean; mode: 'redis' | 'memory'; detail?: string }>;
  getCommandClient(): Redis | null;
  getRedisAdapterClients(): { pubClient: Redis; subClient: Redis } | null;
}
