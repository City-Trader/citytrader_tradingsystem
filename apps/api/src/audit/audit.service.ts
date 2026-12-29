import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AUDIT_REPOSITORY,
  AuditLogInput,
  AuditLogRecord,
  AuditQueryParams,
  AuditRepository,
} from './audit-repository.interface';

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@Inject(AUDIT_REPOSITORY) private readonly repo: AuditRepository) {}

  public async log(input: AuditLogInput): Promise<void> {
    try {
      await this.repo.create(input);
    } catch (error) {
      this.logger.error(
        { action: input.action, err: error instanceof Error ? error.message : error },
        'Failed writing audit log entry.',
      );
    }
  }

  public async query(params: AuditQueryParams): Promise<{ items: AuditLogRecord[]; total: number }> {
    return this.repo.findMany(params);
  }
}
