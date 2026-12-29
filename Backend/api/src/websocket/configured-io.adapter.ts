import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { ServerOptions } from 'socket.io';
import { AppConfigService } from '../config/app-config.service';
import { CorsMatcher, createCorsMatcher } from '../config/cors.util';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';

export class ConfiguredIoAdapter extends IoAdapter {
  private readonly ioLogger = new Logger(ConfiguredIoAdapter.name);
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private readonly corsMatcher: CorsMatcher;

  constructor(app: INestApplicationContext) {
    super(app);
    const config = app.get(AppConfigService);
    const bus = app.get<CacheAndEventBus>(CACHE_EVENT_BUS);
    this.corsMatcher = createCorsMatcher({
      allowedOrigins: config.corsOrigins,
      previewOriginRegex: config.corsPreviewOriginRegex,
      isProduction: config.isProduction,
    });

    if (config.wsEnableRedisAdapter) {
      const clients = bus.getRedisAdapterClients();
      if (clients) {
        this.adapterConstructor = createAdapter(clients.pubClient, clients.subClient);
        this.ioLogger.log('Socket.IO configured with Redis adapter for horizontal fan-out.');
      } else {
        this.ioLogger.warn(
          'Socket.IO Redis adapter requested but Redis clients are not ready; using single-node adapter.',
        );
      }
    }
  }

  public override createIOServer(port: number, options?: ServerOptions) {
    const server = super.createIOServer(port, {
      ...options,
      cors: {
        origin: this.corsMatcher.expressOrigin,
        credentials: true,
      },
      pingInterval: 15000,
      pingTimeout: 20000,
      maxHttpBufferSize: 64 * 1024,
    });
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }
}
