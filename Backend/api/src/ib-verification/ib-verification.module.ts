import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';
import { IDENTITY_REPOSITORY, IdentityRepository } from '../users/identity-repository.interface';
import { IbVerificationController } from './ib-verification.controller';
import { IB_VERIFICATION_REPOSITORY } from './ib-verification-repository.interface';
import { IbVerificationService } from './ib-verification.service';
import { MemoryIbVerificationRepository } from './memory-ib-verification.repository';
import { PrismaIbVerificationRepository } from './prisma-ib-verification.repository';

@Module({
  controllers: [IbVerificationController],
  providers: [
    {
      provide: IB_VERIFICATION_REPOSITORY,
      inject: [AppConfigService, PrismaService, IDENTITY_REPOSITORY],
      useFactory: (
        config: AppConfigService,
        prisma: PrismaService,
        identityRepo: IdentityRepository,
      ) =>
        config.marketStoreDriver === 'memory'
          ? new MemoryIbVerificationRepository(identityRepo)
          : new PrismaIbVerificationRepository(prisma),
    },
    IbVerificationService,
  ],
  exports: [IB_VERIFICATION_REPOSITORY, IbVerificationService],
})
export class IbVerificationModule {}
