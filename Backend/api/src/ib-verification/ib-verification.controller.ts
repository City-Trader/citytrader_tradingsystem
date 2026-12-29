import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedPrincipal, CurrentUser, Permissions } from '../auth/decorators/auth.decorators';
import { EmailVerifiedGuard, JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { SubmitIbVerificationDto } from './dto/ib-verification.dto';
import { IbVerificationService } from './ib-verification.service';

@ApiTags('IB Verification (Deprecated)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('ib')
export class IbVerificationController {
  constructor(private readonly ibService: IbVerificationService) {}

  @Post('verify')
  @UseGuards(EmailVerifiedGuard)
  @Permissions('ib:submit')
  @Throttle({ default: { limit: 5, ttl: 3600000 } })
  @ApiOperation({
    deprecated: true,
    summary: '[DEPRECATED] Legacy IB verification submission (no longer required for City Trader access)',
  })
  public async submit(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: SubmitIbVerificationDto,
    @Req() req: RequestWithId,
  ) {
    return this.ibService.submit(dto, {
      userId: user.userId,
      roles: user.roles,
      requestId: req.requestId ?? 'unknown',
      ipAddress: req.ip ?? null,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    });
  }

  @Get('status')
  @Permissions('ib:read:own')
  @ApiOperation({
    deprecated: true,
    summary: '[DEPRECATED] Get legacy IB verification status (preserved for historical records)',
  })
  public async status(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.ibService.getMyStatus(user.userId);
  }

  @Get('history')
  @Permissions('ib:read:own')
  @ApiOperation({
    deprecated: true,
    summary: '[DEPRECATED] Get legacy IB verification history (preserved for audit history)',
  })
  public async history(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.ibService.getMyHistory(user.userId);
  }
}
