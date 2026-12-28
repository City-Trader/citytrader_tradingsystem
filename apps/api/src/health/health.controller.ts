import { Inject, Injectable, Controller, Get, Header, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { SkipEnvelope } from '../common/decorators/skip-envelope.decorator';
import { MetricsService } from '../common/metrics/metrics.service';
import { RequestIdMiddleware } from '../common/middleware/request-id.middleware';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';

@Injectable()
@ApiTags('System')
@Controller()
export class HealthController {
  private readonly startedAt = Date.now();

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
    private readonly metrics: MetricsService,
  ) {}

  @Get('health')
  @ApiOperation({ summary: 'Liveness probe' })
  @ApiResponse({ status: 200, description: 'Process is running.' })
  public getHealth() {
    return {
      status: 'ok',
      service: this.config.appName,
      environment: this.config.nodeEnv,
      uptimeSec: Math.floor((Date.now() - this.startedAt) / 1000),
      drivers: {
        persistence: this.config.marketStoreDriver,
        cache: this.bus.mode,
        marketProvider: this.config.marketDataProvider,
        wsPublicMockAllowed: this.config.wsPublicMockAllowed,
      },
      tradingSafety: {
        globalTradingEnabled: this.config.globalTradingEnabled,
        liveTradingEnabled: this.config.liveTradingEnabled,
      },
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe checking database and cache dependencies' })
  @ApiResponse({ status: 200, description: 'Service is ready.' })
  @ApiResponse({ status: 503, description: 'One or more dependencies are unavailable.' })
  public async getReady(@Res({ passthrough: true }) res: Response) {
    const [db, cache] = await Promise.all([this.prisma.checkHealth(), this.bus.checkHealth()]);
    this.metrics.setInfraHealth(db.ok, cache.ok);

    const ready = db.ok && cache.ok;
    if (!ready) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return {
      status: ready ? 'ready' : 'not_ready',
      dependencies: {
        database: db,
        cache,
      },
      marketProvider: this.config.marketDataProvider,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('metrics')
  @SkipEnvelope()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @ApiOperation({ summary: 'Prometheus text metrics endpoint' })
  public getMetrics(): string {
    return this.metrics.renderPrometheus();
  }
}

export { RequestIdMiddleware };
