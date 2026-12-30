import { Global, Module } from '@nestjs/common';
import { JobsController } from './jobs.controller';
import { QueuesService } from './queues.service';

@Global()
@Module({
  controllers: [JobsController],
  providers: [QueuesService],
  exports: [QueuesService],
})
export class JobsModule {}
