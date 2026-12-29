import { Module } from '@nestjs/common';
import { IbVerificationModule } from '../ib-verification/ib-verification.module';
import { MembershipModule } from '../membership/membership.module';
import { AdminController } from './admin.controller';

@Module({
  imports: [IbVerificationModule, MembershipModule],
  controllers: [AdminController],
})
export class AdminModule {}
