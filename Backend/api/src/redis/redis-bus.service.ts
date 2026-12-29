import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { AppConfigService } from '../config/app-config.service';
import { CacheAndEventBus, EventHandler } from './event-bus.interface';

@Injectable()
export class RedisBusService implements CacheAndEventBus, OnModuleInit, OnModuleDestroy {
  public readonly mode = 'redis' as const;
  private readonly logger = new Logger(RedisBusService.name);
  private readonly prefix: string;
  private readonly handlers = new Map<string, Set<EventHandler>>();

  private client: Redis;
  private subClient: Redis;
  private adapterPubClient: Redis | null = null;
  private adapterSubClient: Redis | null = null;
  private isShuttingDown = false;

  constructor(private readonly config: AppConfigService) {
    this.prefix = config.redisKeyPrefix;
    const baseOpts = {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
      retryStrategy: (times: number) => (this.isShuttingDown ? null : Math.min(times * 250, 5000)),
    };

    this.client = new Redis(config.redisUrl, baseOpts);
    this.subClient = new Redis(config.redisUrl, baseOpts);

    this.client.on('error', (err) => this.logger.warn({ err: err.message }, 'Redis client error'));
    this.subClient.on('error', (err) =>
      this.logger.warn({ err: err.message }, 'Redis subscriber error'),
    );
    this.subClient.on('message', (rawChannel, message) => {
      const channel = rawChannel.startsWith(this.prefix)
        ? rawChannel.slice(this.prefix.length)
        : rawChannel;
      const set = this.handlers.get(channel);
      if (!set) {
        return;
      }
      for (const handler of set) {
        handler(channel, message);
      }
    });
  }

  public async onModuleInit(): Promise<void> {
    try {
      await Promise.all([this.client.connect(), this.subClient.connect()]);
      if (this.config.wsEnableRedisAdapter) {
        this.adapterPubClient = this.client.duplicate();
        this.adapterSubClient = this.subClient.duplicate();
        this.adapterPubClient.on('error', (err) =>
          this.logger.warn({ err: err.message }, 'Redis adapter pub client error'),
        );
        this.adapterSubClient.on('error', (err) =>
          this.logger.warn({ err: err.message }, 'Redis adapter sub client error'),
        );
        await Promise.all([this.adapterPubClient.connect(), this.adapterSubClient.connect()]);
      }
      this.logger.log('Connected to Redis (cache + pub/sub).');
    } catch (error) {
      this.logger.error(
        { err: error },
        'Failed to connect to Redis on startup. /ready will report unhealthy.',
      );
      if (this.config.isProduction) {
        throw error;
      }
    }
  }

  public async onModuleDestroy(): Promise<void> {
    this.isShuttingDown = true;
    this.handlers.clear();
    const clients = [this.client, this.subClient, this.adapterPubClient, this.adapterSubClient];
    await Promise.allSettled(
      clients.filter((c): c is Redis => c !== null).map((c) => c.quit().catch(() => c.disconnect())),
    );
    this.logger.log('Disconnected from Redis.');
  }

  public async get(key: string): Promise<string | null> {
    if (this.isShuttingDown || this.client.status !== 'ready') {
      return null;
    }
    try {
      return await this.client.get(`${this.prefix}${key}`);
    } catch (error) {
      if (this.isShuttingDown) {
        return null;
      }
      throw error;
    }
  }

  public async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (this.isShuttingDown || this.client.status !== 'ready') {
      return;
    }
    try {
      if (ttlSeconds && ttlSeconds > 0) {
        await this.client.set(`${this.prefix}${key}`, value, 'EX', ttlSeconds);
      } else {
        await this.client.set(`${this.prefix}${key}`, value);
      }
    } catch (error) {
      if (this.isShuttingDown) {
        return;
      }
      throw error;
    }
  }

  public async del(key: string): Promise<void> {
    if (this.isShuttingDown || this.client.status !== 'ready') {
      return;
    }
    try {
      await this.client.del(`${this.prefix}${key}`);
    } catch (error) {
      if (this.isShuttingDown) {
        return;
      }
      throw error;
    }
  }

  public async publish(channel: string, payload: string): Promise<void> {
    if (this.isShuttingDown || this.client.status !== 'ready') {
      return;
    }
    try {
      await this.client.publish(`${this.prefix}${channel}`, payload);
    } catch (error) {
      if (this.isShuttingDown) {
        return;
      }
      throw error;
    }
  }

  public async subscribe(channel: string, handler: EventHandler): Promise<void> {
    if (this.isShuttingDown) {
      return;
    }
    let set = this.handlers.get(channel);
    const first = !set;
    if (!set) {
      set = new Set();
      this.handlers.set(channel, set);
    }
    set.add(handler);
    if (first && this.subClient.status === 'ready') {
      try {
        await this.subClient.subscribe(`${this.prefix}${channel}`);
      } catch (error) {
        if (this.isShuttingDown) {
          return;
        }
        throw error;
      }
    }
  }

  public async unsubscribe(channel: string, handler: EventHandler): Promise<void> {
    const set = this.handlers.get(channel);
    if (!set) {
      return;
    }
    set.delete(handler);
    if (set.size === 0) {
      this.handlers.delete(channel);
      if (!this.isShuttingDown && this.subClient.status === 'ready') {
        try {
          await this.subClient.unsubscribe(`${this.prefix}${channel}`);
        } catch (error) {
          if (this.isShuttingDown) {
            return;
          }
          throw error;
        }
      }
    }
  }

  public async checkHealth(): Promise<{ ok: boolean; mode: 'redis'; detail?: string }> {
    try {
      const pong = await this.client.ping();
      return { ok: pong === 'PONG', mode: 'redis' };
    } catch (error) {
      return {
        ok: false,
        mode: 'redis',
        detail: error instanceof Error ? error.message : 'Redis ping failed.',
      };
    }
  }

  public getCommandClient(): Redis | null {
    return !this.isShuttingDown && this.client.status === 'ready' ? this.client : null;
  }

  public getRedisAdapterClients(): { pubClient: Redis; subClient: Redis } | null {
    if (
      !this.isShuttingDown &&
      this.adapterPubClient &&
      this.adapterSubClient &&
      this.adapterPubClient.status === 'ready' &&
      this.adapterSubClient.status === 'ready'
    ) {
      return { pubClient: this.adapterPubClient, subClient: this.adapterSubClient };
    }
    return null;
  }
}
