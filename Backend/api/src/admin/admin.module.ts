import { Module } from '@nestjs/common';
import { IbVerificationModule } from '../ib-verification/ib-verification.module';
import { AdminController } from './admin.controller';

@Module({
  imports: [IbVerificationModule],
  controllers: [AdminController],
})
export class AdminModule {}
