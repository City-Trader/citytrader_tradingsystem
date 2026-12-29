import { EconomicImpact } from '@bui-help/shared-types';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
} from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { NotificationsService } from './notifications.service';

export class ListNotificationsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 25;

  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  unreadOnly?: boolean;
}

export class UpdateNotificationPreferencesDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(16, { each: true })
  currencies?: string[];

  @IsOptional()
  @IsEnum(EconomicImpact)
  minimumImpact?: EconomicImpact;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(1440, { each: true })
  reminderOffsetsMinutes?: number[];

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @IsOptional()
  @IsBoolean()
  quietHoursEnabled?: boolean;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  quietHoursStart?: string | null;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  quietHoursEnd?: string | null;

  @IsOptional()
  @IsBoolean()
  inAppEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  telegramEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  marketingOptIn?: boolean;
}

@ApiTags('Notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  @Permissions('notifications:read')
  @ApiOperation({ summary: 'List authenticated user notifications (user-isolated)' })
  public async list(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query() query: ListNotificationsQueryDto,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const { items, total } = await this.service.listForUser(
      user.userId,
      page,
      limit,
      query.unreadOnly,
    );
    return withMeta(items, { page, limit, total });
  }

  @Get('unread-count')
  @Permissions('notifications:read')
  @ApiOperation({ summary: 'Get authenticated user unread notification count' })
  public async unreadCount(@CurrentUser() user: AuthenticatedPrincipal) {
    return { unreadCount: await this.service.unreadCount(user.userId) };
  }

  @Get('preferences')
  @Permissions('notifications:manage-own')
  @ApiOperation({ summary: 'Get notification & news alert preferences' })
  public async getPreferences(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.service.getPreferences(user.userId);
  }

  @Patch('preferences')
  @HttpCode(200)
  @Permissions('notifications:manage-own')
  @ApiOperation({ summary: 'Update notification & news alert preferences (marketing opt-in explicit)' })
  public async updatePreferences(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.service.updatePreferences(user.userId, dto);
  }

  @Patch('read-all')
  @HttpCode(200)
  @Permissions('notifications:manage-own')
  @ApiOperation({ summary: 'Mark all notifications as read for current user' })
  public async markAllRead(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.service.markAllRead(user.userId);
  }

  @Patch(':id/read')
  @HttpCode(200)
  @Permissions('notifications:manage-own')
  @ApiOperation({ summary: 'Mark a single notification as read (ownership enforced)' })
  public async markRead(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.service.markRead(id, user.userId);
  }
}
