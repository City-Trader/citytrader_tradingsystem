import { PositionSide } from '@bui-help/shared-types';
import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { AuthenticatedPrincipal, CurrentUser, Permissions } from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { PositionsService } from './positions.service';

export class GetPositionsQueryDto {
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  public refresh?: boolean;

  @IsOptional()
  @IsString()
  public symbol?: string;

  @IsOptional()
  @IsEnum(PositionSide)
  public side?: PositionSide;
}

export class GetHistoryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  public page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  public limit = 20;
}

@ApiTags('Positions & History (Phase 5)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('accounts/:id')
export class PositionsController {
  constructor(private readonly positions: PositionsService) {}

  @Get('positions')
  @Permissions('accounts:read:own')
  @ApiQuery({ name: 'refresh', required: false, type: Boolean })
  @ApiQuery({ name: 'symbol', required: false, type: String })
  @ApiQuery({ name: 'side', required: false, enum: PositionSide })
  @ApiOperation({
    summary: 'List open positions, pending orders, and weighted average entry prices for an owned account.',
  })
  public async getPositions(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GetPositionsQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.positions.getPositions(user, id, req.requestId ?? 'unknown', query);
  }

  @Get('exposure')
  @Permissions('accounts:read:own')
  @ApiQuery({ name: 'refresh', required: false, type: Boolean })
  @ApiOperation({
    summary:
      'Compute net/hedged volume, gross notional exposure, margin level %, and per-symbol average entry breakdown.',
  })
  public async getExposure(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GetPositionsQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.positions.getExposure(user, id, req.requestId ?? 'unknown', query.refresh);
  }

  @Get('history')
  @Permissions('accounts:read:own')
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOperation({ summary: 'List paginated closed positions/deals for an owned account.' })
  public async getHistory(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GetHistoryQueryDto,
  ) {
    const res = await this.positions.getHistory(user, id, query.page, query.limit);
    return withMeta(res.items, {
      total: res.total,
      page: res.page,
      limit: res.limit,
    });
  }
}
