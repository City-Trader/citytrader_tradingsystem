import { RoleName } from '@bui-help/shared-types';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedPrincipal, CurrentUser, Permissions, Roles } from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard, RolesGuard } from '../auth/guards/auth.guards';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { CreateStrategyDto, CreateStrategyVersionDto } from './dto/strategy.dto';
import { StrategyRegistryService } from './strategy-registry.service';

@ApiTags('Admin - Strategies')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(RoleName.ADMIN, RoleName.SUPER_ADMIN)
@Controller('admin/strategies')
export class AdminStrategiesController {
  constructor(private readonly registry: StrategyRegistryService) {}

  @Get()
  @Permissions('strategies:read')
  @ApiOperation({ summary: 'List all versioned strategies and their approval/activation states' })
  public async list() {
    const items = await this.registry.listStrategies();
    return withMeta(items, { count: items.length });
  }

  @Get(':id')
  @Permissions('strategies:read')
  @ApiOperation({ summary: 'Get strategy version details' })
  public async getOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.registry.getStrategyOrThrow(id);
  }

  @Post()
  @Permissions('strategies:manage')
  @ApiOperation({ summary: 'Create a new DRAFT strategy version (never auto-activated)' })
  public async create(
    @Body() dto: CreateStrategyDto,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.registry.createStrategy(dto, user.userId, req.requestId);
  }

  @Post(':id/versions')
  @Permissions('strategies:manage')
  @ApiOperation({ summary: 'Create a new immutable version for an existing strategy code' })
  public async createVersion(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateStrategyVersionDto,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.registry.createVersion(id, dto, user.userId, req.requestId);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @Roles(RoleName.SUPER_ADMIN)
  @Permissions('strategies:activate')
  @ApiOperation({ summary: 'Approve a DRAFT strategy version (SUPER_ADMIN only)' })
  public async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.registry.approveStrategy(id, user.userId, req.requestId);
  }

  @Post(':id/activate')
  @HttpCode(HttpStatus.OK)
  @Permissions('strategies:activate')
  @ApiOperation({ summary: 'Activate an approved strategy (refuses unapproved or prod test fixtures)' })
  public async activate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.registry.activateStrategy(id, user.userId, req.requestId);
  }

  @Post(':id/disable')
  @HttpCode(HttpStatus.OK)
  @Permissions('strategies:activate')
  @ApiOperation({ summary: 'Disable a strategy version immediately' })
  public async disable(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.registry.disableStrategy(id, user.userId, req.requestId);
  }
}
