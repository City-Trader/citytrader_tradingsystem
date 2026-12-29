import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { SymbolsModule } from '../symbols/symbols.module';
import { PositionsController } from './positions.controller';
import { PositionsService } from './positions.service';

@Module({
  imports: [AccountsModule, SymbolsModule],
  controllers: [PositionsController],
  providers: [PositionsService],
  exports: [PositionsService],
})
export class PositionsModule {}
