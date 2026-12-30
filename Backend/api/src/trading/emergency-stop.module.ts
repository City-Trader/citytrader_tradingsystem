import { Module } from '@nestjs/common';
import { EmergencyStopService } from './emergency-stop.service';

@Module({
  providers: [EmergencyStopService],
  exports: [EmergencyStopService],
})
export class EmergencyStopModule {}
