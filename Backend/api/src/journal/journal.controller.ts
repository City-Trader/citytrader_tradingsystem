import {
  JournalEntrySource,
  JournalTradeDirection,
} from '@bui-help/shared-types';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
} from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { SkipEnvelope } from '../common/decorators/skip-envelope.decorator';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { JournalService } from './journal.service';

export class ImportBrokerHistoryDto {
  @IsOptional()
  @IsUUID()
  brokerAccountId?: string;

  @IsOptional()
  @IsDateString()
  fromUtc?: string;

  @IsOptional()
  @IsDateString()
  toUtc?: string;
}

export class CreateManualJournalEntryDto {
  @IsOptional()
  @IsUUID()
  brokerAccountId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  symbol?: string;

  @IsOptional()
  @IsEnum(JournalTradeDirection)
  direction?: JournalTradeDirection;

  @IsOptional()
  @IsString()
  volume?: string;

  @IsOptional()
  @IsString()
  entryPrice?: string;

  @IsOptional()
  @IsString()
  exitPrice?: string;

  @IsOptional()
  @IsString()
  stopLoss?: string;

  @IsOptional()
  @IsString()
  takeProfit?: string;

  @IsOptional()
  @IsDateString()
  openedAt?: string;

  @IsOptional()
  @IsDateString()
  closedAt?: string;

  @IsOptional()
  @IsString()
  grossProfit?: string;

  @IsOptional()
  @IsString()
  commission?: string;

  @IsOptional()
  @IsString()
  swap?: string;

  @IsOptional()
  @IsString()
  otherFees?: string;

  @IsOptional()
  @IsString()
  netProfit?: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  accountCurrency?: string;

  @IsOptional()
  @IsString()
  initialRiskAmount?: string;

  @IsOptional()
  @IsString()
  plannedRiskReward?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  strategyId?: string;

  @IsOptional()
  @IsDateString()
  entryDate?: string;

  @IsString()
  @MaxLength(180)
  title!: string;

  @IsString()
  @MaxLength(10000)
  notes!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  emotion?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  mistakeCategory?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  setup?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];
}

export class UpdateJournalEntryDto {
  @IsOptional()
  @IsString()
  @MaxLength(180)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  emotion?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  mistakeCategory?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  setup?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(128)
  strategyId?: string;

  @IsOptional()
  @IsString()
  netProfit?: string;

  @IsOptional()
  @IsString()
  grossProfit?: string;
}

export class CsvImportPreviewDto {
  @IsString()
  csvContent!: string;

  @IsString()
  @MaxLength(128)
  idempotencyKey!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string = 'UTC';

  @IsOptional()
  @IsString()
  @MaxLength(16)
  accountCurrency?: string = 'USD';

  @IsOptional()
  @IsUUID()
  brokerAccountId?: string;
}

export class CsvImportConfirmDto {
  @IsUUID()
  jobId!: string;
}

@ApiTags('Trading Journal')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('journal')
export class JournalController {
  constructor(private readonly service: JournalService) {}

  @Post('entries')
  @Permissions('journal:write-own')
  @ApiOperation({ summary: 'Create a manual trading journal entry' })
  public async create(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: CreateManualJournalEntryDto,
  ) {
    return this.service.createManual(user, dto);
  }

  @Get('entries')
  @Permissions('journal:read-own')
  @ApiOperation({ summary: 'List authenticated user journal entries with filters' })
  public async list(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('brokerAccountId') brokerAccountId?: string,
    @Query('symbol') symbol?: string,
    @Query('strategyId') strategyId?: string,
    @Query('direction') direction?: JournalTradeDirection,
    @Query('source') source?: JournalEntrySource,
    @Query('outcome') outcome?: 'WIN' | 'LOSS' | 'BREAKEVEN',
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') pageRaw?: string,
    @Query('limit') limitRaw?: string,
  ) {
    const page = Math.max(Number(pageRaw ?? 1) || 1, 1);
    const limit = Math.min(Math.max(Number(limitRaw ?? 25) || 25, 1), 100);
    const { items, total } = await this.service.list({
      userId: user.userId,
      brokerAccountId,
      symbol,
      strategyId,
      direction,
      source,
      outcome,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
      page,
      limit,
    });
    return withMeta(items, { page, limit, total });
  }

  @Post('import/preview')
  @HttpCode(200)
  @Permissions('journal:write-own')
  @ApiOperation({ summary: 'Preview CSV trade import with row validation and duplicate detection' })
  public async importPreview(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: CsvImportPreviewDto,
  ) {
    return this.service.previewCsvImport(user, {
      csvContent: dto.csvContent,
      idempotencyKey: dto.idempotencyKey,
      timezone: dto.timezone ?? 'UTC',
      accountCurrency: dto.accountCurrency ?? 'USD',
      brokerAccountId: dto.brokerAccountId,
    });
  }

  @Post('import/confirm')
  @HttpCode(200)
  @Permissions('journal:write-own')
  @ApiOperation({ summary: 'Confirm a previously previewed CSV import job (idempotent)' })
  public async importConfirm(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: CsvImportConfirmDto,
    @Req() req: RequestWithId,
  ) {
    return this.service.confirmCsvImport(user, dto.jobId, req.requestId ?? 'unknown');
  }

  @Get('import/jobs/:id')
  @Permissions('journal:read-own')
  @ApiOperation({ summary: 'Inspect status and error report for a CSV import job' })
  public async getImportJob(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.service.getImportJob(id, user.userId);
  }

  @Post('import/broker-history')
  @HttpCode(200)
  @Permissions('journal:write-own')
  @ApiOperation({
    summary:
      'Import closed trades from authorized read-only METARPC history (returns 503 when MOCK or unconfigured)',
  })
  public async importBrokerHistory(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() body: ImportBrokerHistoryDto,
    @Req() req: RequestWithId,
  ) {
    return this.service.importBrokerHistory(user, body ?? {}, req.requestId ?? 'unknown');
  }

  @Get('export')
  @SkipEnvelope()
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="city-trader-journal.csv"')
  @Permissions('journal:read-own')
  @ApiOperation({ summary: 'Export user journal entries as formula-injection-safe CSV' })
  public async exportCsv(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.service.exportCsv(user.userId);
  }

  @Get('entries/:id')
  @Permissions('journal:read-own')
  @ApiOperation({ summary: 'Read a single journal entry (ownership enforced)' })
  public async getById(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.service.getById(id, user.userId);
  }

  @Patch('entries/:id')
  @HttpCode(200)
  @Permissions('journal:write-own')
  @ApiOperation({ summary: 'Update journal annotations (imported financial fields remain immutable)' })
  public async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: UpdateJournalEntryDto,
  ) {
    return this.service.update(id, user.userId, dto);
  }

  @Delete('entries/:id')
  @HttpCode(200)
  @Permissions('journal:write-own')
  @ApiOperation({ summary: 'Archive a journal entry (ownership enforced)' })
  public async remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.service.archive(id, user.userId);
  }
}
