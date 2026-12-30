import { ErrorCode } from '@bui-help/shared-types';
import {
  Controller,
  Get,
  Header,
  HttpStatus,
  Inject,
  Injectable,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { SkipEnvelope } from '../common/decorators/skip-envelope.decorator';
import { AppException } from '../common/exceptions/app.exception';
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
  @ApiOperation({ summary: 'Prometheus text metrics endpoint (internal or token-protected)' })
  public getMetrics(@Req() req: Request): string {
    const configuredToken = this.config.metricsToken;
    if (configuredToken) {
      const headerToken = req.headers['x-metrics-token'];
      const authHeader = req.headers.authorization;
      const supplied =
        typeof headerToken === 'string' && headerToken.trim()
          ? headerToken.trim()
          : typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
            ? authHeader.slice(7).trim()
            : '';

      if (!supplied) {
        throw new AppException(
          ErrorCode.UNAUTHORIZED,
          'Metrics access token is required.',
          HttpStatus.UNAUTHORIZED,
        );
      }
      const a = Buffer.from(supplied, 'utf8');
      const b = Buffer.from(configuredToken, 'utf8');
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        throw new AppException(
          ErrorCode.FORBIDDEN,
          'Invalid metrics access token.',
          HttpStatus.FORBIDDEN,
        );
      }
    } else if (this.config.isProduction) {
      const forwarded =
        typeof req.headers['x-forwarded-for'] === 'string'
          ? req.headers['x-forwarded-for'].split(',')[0].trim()
          : '';
      const clientIp = forwarded || req.socket?.remoteAddress || '';
      if (!isPrivateOrLoopbackIp(clientIp)) {
        throw new AppException(
          ErrorCode.FORBIDDEN,
          'Metrics endpoint is restricted to internal networks or METRICS_TOKEN auth in production.',
          HttpStatus.FORBIDDEN,
        );
      }
    }
    return this.metrics.renderPrometheus();
  }
}

function isPrivateOrLoopbackIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^::ffff:/, '');
  if (!ip) return false;
  if (ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const m = ip.match(/^172\.(\d{1,3})\./);
  if (m) {
    const second = Number(m[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

export { RequestIdMiddleware };
