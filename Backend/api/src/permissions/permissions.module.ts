import { Global, Module } from '@nestjs/common';
import { EntitlementsService } from './entitlements.service';
import { PermissionsService } from './permissions.service';

@Global()
@Module({
  providers: [PermissionsService, EntitlementsService],
  exports: [PermissionsService, EntitlementsService],
})
export class PermissionsModule {}
