import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedPrincipal, CurrentUser, Permissions } from '../auth/decorators/auth.decorators';
import { EmailVerifiedGuard, JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { AccountsService } from './accounts.service';
import { ConnectAccountDto } from './dto/accounts.dto';

@ApiTags('Broker Accounts (Phase 5 — Demo Simulated Only)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('accounts')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get('providers/status')
  @ApiOperation({
    summary: 'Get trading account provider capability & safety status (no secrets).',
  })
  public getProvidersStatus() {
    return this.accounts.getProvidersStatus();
  }

  @Post('connect')
  @UseGuards(EmailVerifiedGuard)
  @Permissions('accounts:manage:own')
  @ApiOperation({
    summary:
      'Link a simulated DEMO/CENT_DEMO account (MOCK provider). Non-MOCK providers fail with PROVIDER_NOT_CONFIGURED. Live trading remains disabled.',
  })
  public async connect(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: ConnectAccountDto,
    @Req() req: RequestWithId,
  ) {
    return this.accounts.connect(user, dto, req.requestId ?? 'unknown');
  }

  @Get()
  @Permissions('accounts:read:own')
  @ApiOperation({ summary: 'List broker accounts owned by the authenticated user.' })
  public async list(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.accounts.listOwned(user.userId);
  }

  @Get(':id')
  @Permissions('accounts:read:own')
  @ApiOperation({ summary: 'Get a single owned broker account (strict tenant isolation).' })
  public async getOne(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accounts.getOwned(id, user.userId);
  }

  @Post(':id/sync')
  @HttpCode(HttpStatus.OK)
  @Permissions('accounts:read:own')
  @ApiOperation({
    summary: 'Synchronize account equity, margin, open positions, and closed history from provider.',
  })
  public async sync(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithId,
  ) {
    return this.accounts.syncAccount(user, id, req.requestId ?? 'unknown');
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @Permissions('accounts:manage:own')
  @ApiOperation({ summary: 'Disconnect (soft-delete) an owned broker account and purge stored credentials.' })
  public async disconnect(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithId,
  ) {
    return this.accounts.disconnect(user, id, req.requestId ?? 'unknown');
  }
}
