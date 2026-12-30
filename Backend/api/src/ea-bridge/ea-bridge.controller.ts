import { ErrorCode, RoleName } from '@bui-help/shared-types';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
  Roles,
} from '../auth/decorators/auth.decorators';
import {
  EmailVerifiedGuard,
  JwtAuthGuard,
  PermissionsGuard,
  RolesGuard,
} from '../auth/guards/auth.guards';
import { AppException } from '../common/exceptions/app.exception';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { AppConfigService } from '../config/app-config.service';
import {
  AuthorizeDemoExecutionDto,
  CompleteEaEnrollmentDto,
  CreateEaEnrollmentDto,
  EaCancelPendingDto,
  EaClosePositionDto,
  EaCommandAckDto,
  EaCommandResultDto,
  EaHeartbeatDto,
  EaMarketOrderRequestDto,
  EaModifyPendingOrderDto,
  EaModifyPositionDto,
  EaPendingOrderRequestDto,
  EaSyncSnapshotDto,
  UpdateTradingRiskLimitDto,
} from './dto/ea-bridge.dto';
import { EaAuthGuard, EaAuthenticatedRequest } from './ea-auth.guard';
import { isHttpsRequest } from './ea-crypto.util';
import { EaBridgeService } from './ea-bridge.service';

@ApiTags('EA Bridge Gateway (MT5 Terminal Auth)')
@Controller('ea-bridge')
export class EaGatewayController {
  constructor(
    private readonly eaService: EaBridgeService,
    private readonly config: AppConfigService,
  ) {}

  @Post('enroll/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Complete single-use MT5 EA Demo enrollment (verifies DEMO trade mode; rejects REAL/CONTEST/UNKNOWN).',
  })
  public async completeEnrollment(
    @Body() dto: CompleteEaEnrollmentDto,
    @Req() req: RequestWithId,
  ) {
    if (
      this.config.eaRequireHttps &&
      !isHttpsRequest({
        protocol: req.protocol,
        forwardedProto: req.headers['x-forwarded-proto'],
        encrypted: (req.socket as { encrypted?: boolean } | undefined)?.encrypted,
      })
    ) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'HTTPS is required for EA enrollment.',
        HttpStatus.FORBIDDEN,
      );
    }
    return this.eaService.completeEnrollment(dto, req.requestId ?? 'unknown', req.ip ?? null);
  }

  @Post('heartbeat')
  @HttpCode(HttpStatus.OK)
  @UseGuards(EaAuthGuard)
  @ApiOperation({ summary: 'Authenticated EA heartbeat with live DEMO mode re-verification.' })
  public async heartbeat(@Body() dto: EaHeartbeatDto, @Req() req: EaAuthenticatedRequest & RequestWithId) {
    return this.eaService.handleHeartbeat(req.eaAuth!, dto, req.requestId ?? 'unknown');
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @UseGuards(EaAuthGuard)
  @ApiOperation({ summary: 'Synchronize MT5 Demo balance, equity, positions, pending orders, and XAUUSD spec.' })
  public async sync(@Body() dto: EaSyncSnapshotDto, @Req() req: EaAuthenticatedRequest & RequestWithId) {
    return this.eaService.handleSync(req.eaAuth!, dto, req.requestId ?? 'unknown');
  }

  @Get('commands/poll')
  @UseGuards(EaAuthGuard)
  @ApiOperation({ summary: 'Poll pending validated XAUUSD Demo commands for this MT5 EA.' })
  public async poll(
    @Req() req: EaAuthenticatedRequest,
    @Query('limit') limit?: string,
  ) {
    const parsed = limit ? Number(limit) : 5;
    return {
      commands: await this.eaService.pollCommands(
        req.eaAuth!,
        Number.isFinite(parsed) ? parsed : 5,
      ),
    };
  }

  @Post('commands/:commandId/ack')
  @HttpCode(HttpStatus.OK)
  @UseGuards(EaAuthGuard)
  @ApiOperation({ summary: 'Acknowledge command receipt (does NOT mark order filled).' })
  public async ack(
    @Param('commandId', ParseUUIDPipe) commandId: string,
    @Body() dto: EaCommandAckDto,
    @Req() req: EaAuthenticatedRequest,
  ) {
    return this.eaService.acknowledgeCommand(req.eaAuth!, commandId, dto);
  }

  @Post('commands/:commandId/result')
  @HttpCode(HttpStatus.OK)
  @UseGuards(EaAuthGuard)
  @ApiOperation({ summary: 'Report broker execution result and return code for reconciliation.' })
  public async result(
    @Param('commandId', ParseUUIDPipe) commandId: string,
    @Body() dto: EaCommandResultDto,
    @Req() req: EaAuthenticatedRequest & RequestWithId,
  ) {
    return this.eaService.reportCommandResult(
      req.eaAuth!,
      commandId,
      dto,
      req.requestId ?? 'unknown',
    );
  }

  @Post('disconnect')
  @HttpCode(HttpStatus.OK)
  @UseGuards(EaAuthGuard)
  @ApiOperation({ summary: 'Report EA disconnect event.' })
  public async disconnect(@Req() req: EaAuthenticatedRequest) {
    return this.eaService.handleEaDisconnect(req.eaAuth!);
  }
}

@ApiTags('EA Demo Trading (XAUUSD Only)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('ea')
export class EaTradingController {
  constructor(private readonly eaService: EaBridgeService) {}

  @Post('enrollments')
  @UseGuards(EmailVerifiedGuard)
  @Permissions('ea:connect:own')
  @ApiOperation({ summary: 'Create a single-use short-lived EA Demo enrollment token.' })
  public createEnrollment(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: CreateEaEnrollmentDto,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.createEnrollment(user, dto, req.requestId ?? 'unknown');
  }

  @Get('accounts/:id/connection')
  @Permissions('accounts:read:own')
  @ApiOperation({ summary: 'Get EA connection health, DEMO verification, and XAUUSD quote/spec.' })
  public getConnection(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.eaService.getConnectionStatus(user, id);
  }

  @Get('accounts/:id/pending-orders')
  @Permissions('accounts:read:own')
  @ApiOperation({ summary: 'List synced pending orders for an owned EA Demo account.' })
  public getPendingOrders(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.eaService.getPendingOrders(user, id);
  }

  @Post('accounts/:id/revoke')
  @HttpCode(HttpStatus.OK)
  @Permissions('ea:disconnect:own')
  @ApiOperation({ summary: 'Revoke EA credentials and disconnect EA bridge for an owned account.' })
  public revoke(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.revokeEaCredentials(user, id, req.requestId ?? 'unknown');
  }

  @Get('accounts/:id/risk-limits')
  @Permissions('accounts:read:own')
  @ApiOperation({ summary: 'Get per-account Demo risk limits and emergency stop state.' })
  public async getRiskLimits(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.eaService.getConnectionStatus(user, id);
    return this.eaService.getOrInitRiskLimits(id);
  }

  @Put('accounts/:id/risk-limits')
  @Permissions('trading:risk:manage:own')
  @ApiOperation({ summary: 'Update per-account Demo risk limits or per-account emergency stop.' })
  public updateRiskLimits(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTradingRiskLimitDto,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.updateRiskLimits(user, id, dto, req.requestId ?? 'unknown');
  }

  @Get('accounts/:id/executions')
  @Permissions('accounts:read:own')
  @ApiOperation({ summary: 'List XAUUSD Demo EA execution requests and status lifecycle events.' })
  public listExecutions(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.eaService.listExecutions(user, id);
  }

  @Post('accounts/:id/orders/market')
  @Permissions('trading:execute:ea-demo')
  @ApiOperation({ summary: 'Queue a validated XAUUSD Demo Market BUY/SELL order for the EA.' })
  public marketOrder(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EaMarketOrderRequestDto,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.queueMarketOrder(
      user,
      {
        userId: user.userId,
        accountId: id,
        side: dto.side,
        volume: dto.volume,
        stopLoss: dto.stopLoss,
        takeProfit: dto.takeProfit,
        deviationPoints: dto.deviationPoints,
        idempotencyKey: dto.idempotencyKey,
        correlationId: req.requestId ?? 'unknown',
      },
      dto.confirm,
    );
  }

  @Post('accounts/:id/orders/pending')
  @Permissions('trading:execute:ea-demo')
  @ApiOperation({ summary: 'Queue a validated XAUUSD Demo pending order for the EA.' })
  public pendingOrder(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EaPendingOrderRequestDto,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.queuePendingOrder(
      user,
      {
        userId: user.userId,
        accountId: id,
        orderType: dto.orderType,
        volume: dto.volume,
        price: dto.price,
        stopLoss: dto.stopLoss,
        takeProfit: dto.takeProfit,
        deviationPoints: dto.deviationPoints,
        idempotencyKey: dto.idempotencyKey,
        correlationId: req.requestId ?? 'unknown',
      },
      dto.confirm,
    );
  }

  @Post('accounts/:id/orders/pending/:ticket/cancel')
  @HttpCode(HttpStatus.OK)
  @Permissions('trading:execute:ea-demo')
  @ApiOperation({ summary: 'Queue cancellation of a Demo pending order.' })
  public cancelPending(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ticket') ticket: string,
    @Body() dto: EaCancelPendingDto,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.queueCancelPending(
      user,
      id,
      ticket,
      dto.idempotencyKey,
      req.requestId ?? 'unknown',
      dto.confirm,
    );
  }

  @Post('accounts/:id/orders/pending/:ticket/modify')
  @HttpCode(HttpStatus.OK)
  @Permissions('trading:execute:ea-demo')
  @ApiOperation({ summary: 'Queue modification of a Demo pending order price/SL/TP.' })
  public modifyPending(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ticket') ticket: string,
    @Body() dto: EaModifyPendingOrderDto,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.queueModifyPending(
      user,
      {
        userId: user.userId,
        accountId: id,
        orderTicket: ticket,
        price: dto.price,
        stopLoss: dto.stopLoss,
        takeProfit: dto.takeProfit,
        idempotencyKey: dto.idempotencyKey,
        correlationId: req.requestId ?? 'unknown',
      },
      dto.confirm,
    );
  }

  @Post('accounts/:id/positions/:ticket/modify')
  @HttpCode(HttpStatus.OK)
  @Permissions('trading:execute:ea-demo')
  @ApiOperation({ summary: 'Queue SL/TP modification for an open Demo XAUUSD position.' })
  public modifyPosition(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ticket') ticket: string,
    @Body() dto: EaModifyPositionDto,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.queueModifyPosition(
      user,
      {
        userId: user.userId,
        accountId: id,
        positionTicket: ticket,
        stopLoss: dto.stopLoss,
        takeProfit: dto.takeProfit,
        idempotencyKey: dto.idempotencyKey,
        correlationId: req.requestId ?? 'unknown',
      },
      dto.confirm,
    );
  }

  @Post('accounts/:id/positions/:ticket/close')
  @HttpCode(HttpStatus.OK)
  @Permissions('trading:execute:ea-demo')
  @ApiOperation({ summary: 'Queue full close of an open Demo XAUUSD position.' })
  public closePosition(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ticket') ticket: string,
    @Body() dto: EaClosePositionDto,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.queueClosePosition(
      user,
      {
        userId: user.userId,
        accountId: id,
        positionTicket: ticket,
        idempotencyKey: dto.idempotencyKey,
        correlationId: req.requestId ?? 'unknown',
      },
      false,
      dto.confirm,
    );
  }

  @Post('accounts/:id/positions/:ticket/partial-close')
  @HttpCode(HttpStatus.OK)
  @Permissions('trading:execute:ea-demo')
  @ApiOperation({ summary: 'Queue partial close of an open Demo XAUUSD position.' })
  public partialClosePosition(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ticket') ticket: string,
    @Body() dto: EaClosePositionDto,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.queueClosePosition(
      user,
      {
        userId: user.userId,
        accountId: id,
        positionTicket: ticket,
        volume: dto.volume,
        idempotencyKey: dto.idempotencyKey,
        correlationId: req.requestId ?? 'unknown',
      },
      true,
      dto.confirm,
    );
  }

  @Post('accounts/:id/executions/:reqId/reconcile')
  @HttpCode(HttpStatus.OK)
  @Permissions('accounts:read:own')
  @ApiOperation({ summary: 'Reconcile an UNKNOWN/SENT execution against latest synced MT5 broker state.' })
  public reconcile(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('reqId', ParseUUIDPipe) reqId: string,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.reconcileExecution(user, id, reqId, req.requestId ?? 'unknown');
  }
}

@ApiTags('Admin — EA Demo Authorization')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(RoleName.ADMIN, RoleName.SUPER_ADMIN)
@Controller('admin/ea')
export class AdminEaController {
  constructor(private readonly eaService: EaBridgeService) {}

  @Post('accounts/:id/authorize-demo')
  @HttpCode(HttpStatus.OK)
  @Permissions('trading:admin')
  @ApiOperation({ summary: 'Explicitly authorize or revoke EA DEMO execution on a verified DEMO account.' })
  public authorizeDemo(
    @CurrentUser() admin: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AuthorizeDemoExecutionDto,
    @Req() req: RequestWithId,
  ) {
    return this.eaService.setDemoExecutionAuthorization(
      admin,
      id,
      dto.authorized,
      dto.reason,
      req.requestId ?? 'unknown',
    );
  }
}
