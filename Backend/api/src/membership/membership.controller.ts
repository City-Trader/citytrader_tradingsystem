import { MembershipStatus } from '@bui-help/shared-types';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
} from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { MembershipService } from './membership.service';

export class MembershipDecisionDto {
  @IsString()
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

@ApiTags('VIP Membership')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller()
export class MembershipController {
  constructor(private readonly service: MembershipService) {}

  @Get('membership/me')
  @Permissions('membership:read-own')
  @ApiOperation({ summary: 'Get authenticated user City Trader VIP membership status & history' })
  public async getMe(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.service.getMyMembership(user.userId);
  }

  @Get('membership/status')
  @Permissions('membership:read-own')
  @ApiOperation({ summary: 'Get authenticated user membership & Telegram sync summary' })
  public async getStatus(@CurrentUser() user: AuthenticatedPrincipal) {
    const m = await this.service.getMyMembership(user.userId);
    return {
      status: m.status,
      source: m.source,
      telegramSyncStatus: m.telegramSyncStatus,
      expiresAt: m.expiresAt,
      revokedAt: m.revokedAt,
      lastSyncedAt: m.lastSyncedAt,
      note: 'City Trader is the source of truth. Joining Telegram never grants IB verification or trading permission.',
    };
  }

  @Get('admin/memberships')
  @Permissions('membership:admin')
  @ApiOperation({ summary: 'Admin list all City Trader memberships' })
  public async adminList(
    @Query('page') pageRaw?: string,
    @Query('limit') limitRaw?: string,
    @Query('status') status?: MembershipStatus,
  ) {
    const page = Math.max(Number(pageRaw ?? 1) || 1, 1);
    const limit = Math.min(Math.max(Number(limitRaw ?? 25) || 25, 1), 100);
    const { items, total } = await this.service.listAll(page, limit, status);
    return withMeta(items, { page, limit, total });
  }

  @Post('admin/memberships/:id/approve')
  @HttpCode(200)
  @Permissions('membership:admin')
  @ApiOperation({ summary: 'Admin approve VIP membership (email verification required)' })
  public async approve(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: MembershipDecisionDto,
    @CurrentUser() actor: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.service.approve(id, actor, dto.reason, dto.expiresAt, req.requestId ?? 'unknown');
  }

  @Post('admin/memberships/:id/revoke')
  @HttpCode(200)
  @Permissions('membership:admin')
  @ApiOperation({ summary: 'Admin revoke VIP membership and queue Telegram removal' })
  public async revoke(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: MembershipDecisionDto,
    @CurrentUser() actor: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.service.revoke(id, actor, dto.reason, req.requestId ?? 'unknown');
  }

  @Post('admin/memberships/:id/resync')
  @HttpCode(200)
  @Permissions('membership:admin')
  @ApiOperation({ summary: 'Admin trigger Telegram VIP reconciliation' })
  public async resync(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() actor: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.service.requestResync(id, actor, req.requestId ?? 'unknown');
  }
}
