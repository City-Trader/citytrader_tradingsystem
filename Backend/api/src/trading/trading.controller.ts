import { RoleName } from '@bui-help/shared-types';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AccountsService } from '../accounts/accounts.service';
import {
  BROKER_ACCOUNT_REPOSITORY,
  BrokerAccountRepository,
} from '../accounts/broker-account-repository.interface';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
  Roles,
} from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard, RolesGuard } from '../auth/guards/auth.guards';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { BreakevenPolicyService } from './breakeven-policy.service';
import {
  BulkActionConfirmDto,
  BulkActionPreviewDto,
  EmergencyToggleDto,
  EvaluateBreakevenPolicyDto,
  ListTradeActionsQueryDto,
} from './dto/trading.dto';
import { EmergencyStopService } from './emergency-stop.service';
import { TradingService } from './trading.service';

@ApiTags('Bulk Trade Manager (Phase 5 — Demo Simulated Only)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard, RolesGuard)
@Controller()
export class TradingController {
  constructor(
    private readonly trading: TradingService,
    private readonly accounts: AccountsService,
    @Inject(BROKER_ACCOUNT_REPOSITORY) private readonly accountRepo: BrokerAccountRepository,
    private readonly breakevenPolicy: BreakevenPolicyService,
    private readonly emergencyStop: EmergencyStopService,
  ) {}

  @Get('trading/safety-status')
  @ApiOperation({ summary: 'Return global/live trading safety switches, emergency stop, and provider readiness.' })
  public async getSafetyStatus() {
    const emergency = await this.emergencyStop.getAuthoritativeState();
    return {
      ...this.accounts.getProvidersStatus(),
      emergencyStopActive: emergency.active,
      emergencyStopReason: emergency.reason,
    };
  }

  @Post('admin/trading/emergency-disable')
  @HttpCode(HttpStatus.OK)
  @Roles(RoleName.ADMIN, RoleName.SUPER_ADMIN)
  @Permissions('trading:admin')
  @ApiOperation({
    summary: 'Immediately halt all simulated and future trade previews/confirmations across instances.',
  })
  public async emergencyDisable(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: EmergencyToggleDto,
    @Req() req: RequestWithId,
  ) {
    return this.emergencyStop.disable(user, dto.reason, req.requestId ?? 'unknown');
  }

  @Post('admin/trading/emergency-clear')
  @HttpCode(HttpStatus.OK)
  @Roles(RoleName.SUPER_ADMIN)
  @Permissions('trading:admin')
  @ApiOperation({
    summary: 'Clear runtime emergency stop (SUPER_ADMIN only). Does NOT enable live trading.',
  })
  public async emergencyClear(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: EmergencyToggleDto,
    @Req() req: RequestWithId,
  ) {
    return this.emergencyStop.clear(user, dto.reason, req.requestId ?? 'unknown');
  }

  @Post('accounts/:id/breakeven-policy/evaluate')
  @HttpCode(HttpStatus.OK)
  @Permissions('trading:preview:own')
  @ApiOperation({
    summary:
      'Evaluate an explicit Auto Breakeven policy against open positions (read-only; never executes trades automatically).',
  })
  public async evaluateBreakevenPolicy(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EvaluateBreakevenPolicyDto,
  ) {
    const acc = await this.accounts.getOwnedRecordOrThrow(id, user.userId);
    const positions = await this.accountRepo.getOpenPositions(acc.id, user.userId);
    const quote = this.accounts.getQuoteHint();
    return this.breakevenPolicy.evaluate({
      accountId: acc.id,
      isSimulated: acc.isSimulated,
      positions,
      bidHint: quote?.bid ?? null,
      askHint: quote?.ask ?? null,
      policy: dto,
    });
  }

  @Post('accounts/:id/bulk-actions/preview')
  @Permissions('trading:preview:own')
  @ApiOperation({
    summary:
      'Generate an expiring bulk TP/SL or close preview with broker stopsLevel/freezeLevel/lot validation. No order is executed.',
  })
  public async preview(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BulkActionPreviewDto,
    @Req() req: RequestWithId,
  ) {
    return this.trading.previewBulkAction(user, id, dto, req.requestId ?? 'unknown');
  }

  @Post('accounts/:id/bulk-actions/confirm')
  @HttpCode(HttpStatus.OK)
  @Permissions('trading:execute:demo')
  @ApiOperation({
    summary:
      'Confirm and execute a previewed action on a SIMULATED MOCK demo account only. Real/live accounts are strictly blocked.',
  })
  public async confirm(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BulkActionConfirmDto,
    @Req() req: RequestWithId,
  ) {
    return this.trading.confirmBulkAction(user, id, dto, req.requestId ?? 'unknown');
  }

  @Post('accounts/:id/bulk-actions/:actionId/cancel')
  @HttpCode(HttpStatus.OK)
  @Permissions('trading:preview:own')
  @ApiOperation({ summary: 'Cancel a previewed bulk trade action before execution.' })
  public async cancel(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('actionId', ParseUUIDPipe) actionId: string,
    @Req() req: RequestWithId,
  ) {
    return this.trading.cancelPreview(user, id, actionId, req.requestId ?? 'unknown');
  }

  @Post('accounts/:id/bulk-actions/:actionId/reconcile')
  @HttpCode(HttpStatus.OK)
  @Permissions('trading:preview:own')
  @ApiOperation({
    summary: 'Reconcile an ambiguous (NEEDS_RECONCILIATION) trade action against provider state without blind retry.',
  })
  public async reconcile(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('actionId', ParseUUIDPipe) actionId: string,
    @Req() req: RequestWithId,
  ) {
    return this.trading.reconcileAction(user, id, actionId, req.requestId ?? 'unknown');
  }

  @Get('accounts/:id/bulk-actions')
  @Permissions('accounts:read:own')
  @ApiOperation({ summary: 'List paginated bulk trade actions for an owned account.' })
  public async list(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListTradeActionsQueryDto,
  ) {
    const res = await this.trading.listActions(user, id, query.page, query.limit);
    return withMeta(res.items, { total: res.total, page: res.page, limit: res.limit });
  }

  @Get('accounts/:id/bulk-actions/:actionId')
  @Permissions('accounts:read:own')
  @ApiOperation({ summary: 'Retrieve a specific bulk trade action and per-ticket outcomes.' })
  public async getOne(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('actionId', ParseUUIDPipe) actionId: string,
  ) {
    return this.trading.getAction(user, id, actionId);
  }
}
