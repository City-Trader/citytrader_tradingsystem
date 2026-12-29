import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';
import { AUDIT_REPOSITORY } from './audit-repository.interface';
import { AuditService } from './audit.service';
import { MemoryAuditRepository } from './memory-audit.repository';
import { PrismaAuditRepository } from './prisma-audit.repository';

@Global()
@Module({
  providers: [
    {
      provide: AUDIT_REPOSITORY,
      inject: [AppConfigService, PrismaService],
      useFactory: (config: AppConfigService, prisma: PrismaService) =>
        config.marketStoreDriver === 'memory'
          ? new MemoryAuditRepository()
          : new PrismaAuditRepository(prisma),
    },
    AuditService,
  ],
  exports: [AUDIT_REPOSITORY, AuditService],
})
export class AuditModule {}
