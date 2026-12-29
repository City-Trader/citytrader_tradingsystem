import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';
import { IDENTITY_REPOSITORY } from './identity-repository.interface';
import { MemoryIdentityRepository } from './memory-identity.repository';
import { PrismaIdentityRepository } from './prisma-identity.repository';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Global()
@Module({
  controllers: [UsersController],
  providers: [
    {
      provide: IDENTITY_REPOSITORY,
      inject: [AppConfigService, PrismaService],
      useFactory: (config: AppConfigService, prisma: PrismaService) =>
        config.marketStoreDriver === 'memory'
          ? new MemoryIdentityRepository()
          : new PrismaIdentityRepository(prisma),
    },
    UsersService,
  ],
  exports: [IDENTITY_REPOSITORY, UsersService],
})
export class UsersModule {}
