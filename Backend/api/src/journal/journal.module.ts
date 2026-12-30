import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { AppConfigService } from '../config/app-config.service';
import { JOURNAL_REPOSITORY } from './journal-repository.interface';
import { JournalController } from './journal.controller';
import { JournalService } from './journal.service';
import { MemoryJournalRepository } from './memory-journal.repository';
import { PrismaJournalRepository } from './prisma-journal.repository';

@Module({
  imports: [AccountsModule],
  controllers: [JournalController],
  providers: [
    MemoryJournalRepository,
    PrismaJournalRepository,
    {
      provide: JOURNAL_REPOSITORY,
      inject: [AppConfigService, PrismaJournalRepository, MemoryJournalRepository],
      useFactory: (
        config: AppConfigService,
        prismaRepo: PrismaJournalRepository,
        memoryRepo: MemoryJournalRepository,
      ) => (config.marketStoreDriver === 'prisma' ? prismaRepo : memoryRepo),
    },
    JournalService,
  ],
  exports: [JOURNAL_REPOSITORY, JournalService],
})
export class JournalModule {}
