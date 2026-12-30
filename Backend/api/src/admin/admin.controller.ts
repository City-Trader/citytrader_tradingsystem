import { RoleName } from '@bui-help/shared-types';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuditService } from '../audit/audit.service';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
  Roles,
} from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard, RolesGuard } from '../auth/guards/auth.guards';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import {
  ApproveIbVerificationDto,
  RejectOrRevokeIbDto,
} from '../ib-verification/dto/ib-verification.dto';
import { IbVerificationService } from '../ib-verification/ib-verification.service';
import {
  MEMBERSHIP_REPOSITORY,
  MembershipRepository,
} from '../membership/membership-repository.interface';
import { UsersService } from '../users/users.service';
import {
  ListAdminAuditLogsQueryDto,
  ListAdminIbQueryDto,
  ListAdminUsersQueryDto,
} from './dto/admin-query.dto';
import { AdminUserReasonDto, UpdateUserRolesDto } from './dto/admin-user-management.dto';
import { Inject } from '@nestjs/common';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(RoleName.ADMIN, RoleName.SUPER_ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly ibService: IbVerificationService,
    private readonly usersService: UsersService,
    private readonly auditService: AuditService,
    @Inject(MEMBERSHIP_REPOSITORY) private readonly membershipRepo: MembershipRepository,
  ) {}

  @Get('ib-verifications')
  @Permissions('ib:review')
  @ApiOperation({ summary: 'List IB verification requests with filters and pagination' })
  public async listIbVerifications(@Query() query: ListAdminIbQueryDto) {
    const res = await this.ibService.listForAdmin({
      page: query.page,
      limit: query.limit,
      status: query.status,
      mt5AccountId: query.mt5AccountId,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
    });
    return withMeta(res.items, {
      page: query.page,
      limit: query.limit,
      total: res.total,
      totalPages: Math.max(1, Math.ceil(res.total / query.limit)),
    });
  }

  @Get('ib-verifications/:id')
  @Permissions('ib:review')
  @ApiOperation({ summary: 'Get single IB verification request and immutable review history' })
  public async getIbVerification(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.ibService.getByIdForAdmin(id);
  }

  @Post('ib-verifications/:id/approve')
  @HttpCode(HttpStatus.OK)
  @Permissions('ib:review')
  @ApiOperation({ summary: 'Approve a PENDING IB verification request (requires evidence reference)' })
  public async approveIbVerification(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ApproveIbVerificationDto,
    @CurrentUser() admin: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.ibService.approve(id, dto, {
      userId: admin.userId,
      roles: admin.roles,
      requestId: req.requestId ?? 'unknown',
      ipAddress: req.ip ?? null,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    });
  }

  @Post('ib-verifications/:id/reject')
  @HttpCode(HttpStatus.OK)
  @Permissions('ib:review')
  @ApiOperation({ summary: 'Reject a PENDING IB verification request (requires reason)' })
  public async rejectIbVerification(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: RejectOrRevokeIbDto,
    @CurrentUser() admin: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.ibService.reject(id, dto, {
      userId: admin.userId,
      roles: admin.roles,
      requestId: req.requestId ?? 'unknown',
      ipAddress: req.ip ?? null,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    });
  }

  @Post('ib-verifications/:id/revoke')
  @HttpCode(HttpStatus.OK)
  @Permissions('ib:review')
  @ApiOperation({ summary: 'Revoke a VERIFIED IB membership and remove entitlements immediately' })
  public async revokeIbVerification(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: RejectOrRevokeIbDto,
    @CurrentUser() admin: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.ibService.revoke(id, dto, {
      userId: admin.userId,
      roles: admin.roles,
      requestId: req.requestId ?? 'unknown',
      ipAddress: req.ip ?? null,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    });
  }

  @Get('users')
  @Permissions('users:read')
  @ApiOperation({ summary: 'List registered users (safe fields only, never hashes/tokens)' })
  public async listUsers(@Query() query: ListAdminUsersQueryDto) {
    const res = await this.usersService.listUsersForAdmin({
      page: query.page,
      limit: query.limit,
      search: query.search,
      role: query.role,
      status: query.status,
    });
    return withMeta(res.items, {
      page: query.page,
      limit: query.limit,
      total: res.total,
      totalPages: Math.max(1, Math.ceil(res.total / query.limit)),
    });
  }

  @Patch('users/:id/roles')
  @Roles(RoleName.SUPER_ADMIN)
  @Permissions('roles:manage')
  @ApiOperation({
    summary: 'Replace user roles (SUPER_ADMIN only; revokes sessions and disconnects WS on change)',
  })
  public async updateUserRoles(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateUserRolesDto,
    @CurrentUser() admin: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    const membership = await this.membershipRepo.findByUserId(id);
    return this.usersService.updateUserRolesForAdmin(
      id,
      dto.roles,
      dto.reason,
      {
        userId: admin.userId,
        roles: admin.roles,
        requestId: req.requestId ?? 'unknown',
        ipAddress: req.ip ?? null,
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
      },
      membership?.status ?? null,
    );
  }

  @Post('users/:id/suspend')
  @HttpCode(HttpStatus.OK)
  @Roles(RoleName.SUPER_ADMIN)
  @Permissions('users:manage')
  @ApiOperation({
    summary: 'Suspend user account (SUPER_ADMIN only; revokes all sessions and disconnects WS)',
  })
  public async suspendUser(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: AdminUserReasonDto,
    @CurrentUser() admin: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.usersService.suspendUserForAdmin(id, dto.reason, {
      userId: admin.userId,
      roles: admin.roles,
      requestId: req.requestId ?? 'unknown',
      ipAddress: req.ip ?? null,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    });
  }

  @Post('users/:id/reactivate')
  @HttpCode(HttpStatus.OK)
  @Roles(RoleName.SUPER_ADMIN)
  @Permissions('users:manage')
  @ApiOperation({
    summary: 'Reactivate a suspended user account (SUPER_ADMIN only; does not restore sessions)',
  })
  public async reactivateUser(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: AdminUserReasonDto,
    @CurrentUser() admin: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.usersService.reactivateUserForAdmin(id, dto.reason, {
      userId: admin.userId,
      roles: admin.roles,
      requestId: req.requestId ?? 'unknown',
      ipAddress: req.ip ?? null,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    });
  }

  @Get('audit-logs')
  @Permissions('audit:read')
  @ApiOperation({ summary: 'Read immutable redacted security & operational audit logs' })
  public async listAuditLogs(@Query() query: ListAdminAuditLogsQueryDto) {
    const res = await this.auditService.query({
      page: query.page,
      limit: query.limit,
      action: query.action,
      actorUserId: query.actorUserId,
      targetUserId: query.targetUserId,
      resourceType: query.resourceType,
      outcome: query.outcome,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
    });
    return withMeta(res.items, {
      page: query.page,
      limit: query.limit,
      total: res.total,
      totalPages: Math.max(1, Math.ceil(res.total / query.limit)),
    });
  }
}
