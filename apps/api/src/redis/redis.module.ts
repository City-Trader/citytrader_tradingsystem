import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { CACHE_EVENT_BUS } from './event-bus.interface';
import { MemoryBusService } from './memory-bus.service';
import { RedisBusService } from './redis-bus.service';

@Global()
@Module({
  providers: [
    {
      provide: CACHE_EVENT_BUS,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        if (config.cacheDriver === 'memory') {
          return new MemoryBusService();
        }
        return new RedisBusService(config);
      },
    },
  ],
  exports: [CACHE_EVENT_BUS],
})
export class RedisModule {}
