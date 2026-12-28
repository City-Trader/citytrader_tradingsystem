import { PrismaClient } from '@bui-help/database';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private connected = false;

  constructor(private readonly config: AppConfigService) {
    super({
      log: config.isProduction ? ['error', 'warn'] : ['warn', 'error'],
    });
  }

  public get mode(): 'prisma' | 'memory' {
    return this.config.marketStoreDriver;
  }

  public async onModuleInit(): Promise<void> {
    if (this.config.marketStoreDriver === 'memory') {
      this.logger.warn(
        'MARKET_STORE_DRIVER=memory (non-production only). PostgreSQL connection skipped.',
      );
      return;
    }
    try {
      await this.$connect();
      this.connected = true;
      this.logger.log('Connected to PostgreSQL via Prisma.');
    } catch (error) {
      this.connected = false;
      this.logger.error(
        { err: error },
        'Failed to connect to PostgreSQL on startup. /ready will report unhealthy.',
      );
      if (this.config.isProduction) {
        throw error;
      }
    }
  }

  public async onModuleDestroy(): Promise<void> {
    if (this.connected) {
      await this.$disconnect();
      this.connected = false;
      this.logger.log('Disconnected from PostgreSQL.');
    }
  }

  public async checkHealth(): Promise<{ ok: boolean; mode: 'prisma' | 'memory'; detail?: string }> {
    if (this.config.marketStoreDriver === 'memory') {
      return { ok: true, mode: 'memory', detail: 'Non-production in-memory store active.' };
    }
    try {
      await this.$queryRaw`SELECT 1`;
      this.connected = true;
      return { ok: true, mode: 'prisma' };
    } catch (error) {
      this.connected = false;
      return {
        ok: false,
        mode: 'prisma',
        detail: error instanceof Error ? error.message : 'PostgreSQL ping failed.',
      };
    }
  }
}
