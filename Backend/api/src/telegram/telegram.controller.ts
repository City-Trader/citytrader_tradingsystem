import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
  Public,
} from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { TelegramService } from './telegram.service';

export class ConfirmMockTelegramLinkDto {
  @IsString()
  @MaxLength(128)
  verificationCode!: string;

  @IsString()
  @MaxLength(32)
  telegramUserId!: string;

  @IsString()
  @MaxLength(32)
  chatId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  username?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  firstName?: string;
}

@ApiTags('Telegram')
@Controller('telegram')
export class TelegramController {
  constructor(private readonly service: TelegramService) {}

  @Post('link')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('telegram:link')
  @ApiOperation({ summary: 'Create a short-lived one-time Telegram linking challenge' })
  public async createLink(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.service.createLinkChallenge(user, req.requestId ?? 'unknown');
  }

  @Get('status')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('telegram:link')
  @ApiOperation({ summary: 'Get authenticated user Telegram linking & VIP sync status' })
  public async status(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.service.getStatusForUser(user.userId);
  }

  @Delete('link')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('telegram:link')
  @ApiOperation({ summary: 'Explicitly unlink Telegram account and revoke pending challenges' })
  public async unlink(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.service.unlink(user, req.requestId ?? 'unknown');
  }

  @Post('webhook')
  @HttpCode(200)
  @Public()
  @ApiOperation({ summary: 'Official Telegram Bot API webhook (secret-token verified, replay-safe)' })
  public async webhook(
    @Headers('x-telegram-bot-api-secret-token') secretHeader: string | undefined,
    @Body() body: Record<string, unknown>,
    @Req() req: RequestWithId,
  ) {
    this.service.verifyWebhookSecret(secretHeader);
    return this.service.handleWebhookUpdate(body ?? {}, req.requestId ?? 'tg-webhook');
  }
}
