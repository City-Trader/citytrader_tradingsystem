import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
} from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { CreateNewsAlertRuleDto, UpdateNewsAlertRuleDto } from './dto/news-alert-rule.dto';
import { NewsAlertsService } from './news-alerts.service';

@ApiTags('News Alert Rules')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('news-alerts/rules')
export class NewsAlertsController {
  constructor(private readonly service: NewsAlertsService) {}

  @Get()
  @Permissions('notifications:read')
  @ApiOperation({ summary: 'List authenticated user news alert rules (user-isolated)' })
  public list(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.service.listRules(user.userId);
  }

  @Post()
  @Permissions('notifications:manage-own')
  @ApiOperation({ summary: 'Create a custom economic news alert rule for the current user' })
  public create(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: CreateNewsAlertRuleDto,
    @Req() req: RequestWithId,
  ) {
    return this.service.createRule(user.userId, dto, {
      roles: user.roles,
      requestId: req.requestId ?? 'unknown',
    });
  }

  @Get(':id')
  @Permissions('notifications:read')
  @ApiOperation({ summary: 'Get a single owned news alert rule (404 on cross-tenant access)' })
  public getOne(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getRuleOrThrow(id, user.userId);
  }

  @Patch(':id')
  @Permissions('notifications:manage-own')
  @ApiOperation({ summary: 'Update an owned news alert rule and reschedule pending alerts' })
  public update(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateNewsAlertRuleDto,
    @Req() req: RequestWithId,
  ) {
    return this.service.updateRule(id, user.userId, dto, {
      roles: user.roles,
      requestId: req.requestId ?? 'unknown',
    });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @Permissions('notifications:manage-own')
  @ApiOperation({ summary: 'Delete an owned news alert rule and cancel its pending jobs' })
  public remove(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: RequestWithId,
  ) {
    return this.service.deleteRule(id, user.userId, {
      roles: user.roles,
      requestId: req.requestId ?? 'unknown',
    });
  }
}
