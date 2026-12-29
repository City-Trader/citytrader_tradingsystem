import { AuditOutcome } from '@bui-help/shared-types';
import { Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuditService } from '../audit/audit.service';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
} from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { QueuesService } from './queues.service';

@ApiTags('Admin Jobs')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('admin/jobs')
export class JobsController {
  constructor(
    private readonly queues: QueuesService,
    private readonly audit: AuditService,
  ) {}

  @Get('status')
  @Permissions('jobs:admin')
  @ApiOperation({ summary: 'Inspect BullMQ / background queue backlog and health' })
  public async getStatus() {
    const statuses = await this.queues.getQueueStatuses();
    return {
      driver: this.queues.activeDriver,
      queues: statuses,
      totalFailed: statuses.reduce((s, q) => s + q.failed, 0),
      totalWaiting: statuses.reduce((s, q) => s + q.waiting, 0),
      totalDelayed: statuses.reduce((s, q) => s + q.delayed, 0),
    };
  }

  @Get('failed')
  @Permissions('jobs:admin')
  @ApiOperation({ summary: 'List bounded failed background jobs (no raw sensitive payloads)' })
  public async getFailed(@Query('limit') limitRaw?: string) {
    const limit = Math.min(Math.max(Number(limitRaw ?? 50) || 50, 1), 100);
    const items = await this.queues.getFailedJobs(limit);
    return withMeta(items, { limit, count: items.length });
  }

  @Post(':id/retry')
  @HttpCode(200)
  @Permissions('jobs:admin')
  @ApiOperation({ summary: 'Retry a known failed background job on an approved queue' })
  public async retry(
    @Param('id') jobId: string,
    @Query('queue') queue: string | undefined,
    @CurrentUser() actor: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    const res = await this.queues.retryJob(jobId, queue);
    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      action: 'JOB_RETRIED',
      resourceType: 'JOB_QUEUE',
      resourceId: `${res.queue}:${res.id}`,
      outcome: AuditOutcome.SUCCESS,
      correlationId: req.requestId ?? 'unknown',
      metadata: { queue: res.queue, jobId: res.id },
    });
    return res;
  }

  @Post(':queue/pause')
  @HttpCode(200)
  @Permissions('jobs:admin')
  @ApiOperation({ summary: 'Pause an approved background queue' })
  public async pause(
    @Param('queue') queue: string,
    @CurrentUser() actor: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    const res = await this.queues.pauseQueue(queue);
    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      action: 'JOB_QUEUE_PAUSED',
      resourceType: 'JOB_QUEUE',
      resourceId: res.queue,
      outcome: AuditOutcome.SUCCESS,
      correlationId: req.requestId ?? 'unknown',
    });
    return res;
  }

  @Post(':queue/resume')
  @HttpCode(200)
  @Permissions('jobs:admin')
  @ApiOperation({ summary: 'Resume an approved background queue' })
  public async resume(
    @Param('queue') queue: string,
    @CurrentUser() actor: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    const res = await this.queues.resumeQueue(queue);
    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      action: 'JOB_QUEUE_RESUMED',
      resourceType: 'JOB_QUEUE',
      resourceId: res.queue,
      outcome: AuditOutcome.SUCCESS,
      correlationId: req.requestId ?? 'unknown',
    });
    return res;
  }
}
