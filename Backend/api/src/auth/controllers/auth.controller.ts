import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { RequestWithId } from '../../common/middleware/request-id.middleware';
import { extractTrustedClientIp } from '../../common/throttler/cloudflare-throttler.guard';
import { AppConfigService } from '../../config/app-config.service';
import { UsersService } from '../../users/users.service';
import { AuthenticatedPrincipal, CurrentUser, Public } from '../decorators/auth.decorators';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResendVerificationDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from '../dto/auth.dto';
import { JwtAuthGuard } from '../guards/auth.guards';
import { TurnstileGuard } from '../guards/turnstile.guard';
import { AuthService } from '../services/auth.service';
import { CsrfOriginService } from '../services/csrf-origin.service';
import { TokenService } from '../services/token.service';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly usersService: UsersService,
    private readonly csrf: CsrfOriginService,
    private readonly tokenService: TokenService,
    private readonly config: AppConfigService,
  ) {}

  @Public()
  @Post('register')
  @UseGuards(TurnstileGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Register a new user account (USER role, email unverified)' })
  public async register(@Body() dto: RegisterDto, @Req() req: RequestWithId) {
    return this.authService.register(dto, this.extractMeta(req));
  }

  @Public()
  @Post('email/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Verify email using single-use token' })
  public async verifyEmail(@Body() dto: VerifyEmailDto, @Req() req: RequestWithId) {
    return this.authService.verifyEmail(dto.token, this.extractMeta(req));
  }

  @Public()
  @Post('email/resend')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'Resend email verification link (cooldown enforced)' })
  public async resendEmail(@Body() dto: ResendVerificationDto, @Req() req: RequestWithId) {
    let authenticatedUserId: string | undefined;
    const rawAuth = req.headers.authorization;
    if (typeof rawAuth === 'string' && rawAuth.startsWith('Bearer ')) {
      try {
        const claims = this.tokenService.verifyAccessToken(rawAuth.slice(7).trim());
        authenticatedUserId = claims.sub;
      } catch {
        // Ignore invalid optional bearer header and fall back to generic email handling.
      }
    }
    return this.authService.resendVerificationEmail(
      { authenticatedUserId, email: dto.email },
      this.extractMeta(req),
    );
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(TurnstileGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Authenticate with email/password; sets HttpOnly refresh cookie' })
  public async login(
    @Body() dto: LoginDto,
    @Req() req: RequestWithId,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authService.login(dto, res, this.extractMeta(req));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Rotate HttpOnly refresh cookie and issue new access token' })
  public async refresh(
    @Req() req: RequestWithId,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.csrf.assertTrustedOrigin(req);
    const cookieToken = this.extractRefreshCookie(req);
    return this.authService.refresh(cookieToken, res, this.extractMeta(req));
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Revoke current refresh session and clear refresh cookie' })
  public async logout(
    @Req() req: RequestWithId,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.csrf.assertTrustedOrigin(req);
    const cookieToken = this.extractRefreshCookie(req);
    return this.authService.logout(cookieToken, res, this.extractMeta(req));
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Revoke all active sessions for the current user' })
  public async logoutAll(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.csrf.assertTrustedOrigin(req);
    return this.authService.logoutAll(user.userId, user.roles, res, this.extractMeta(req));
  }

  @Get('me')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Return current authenticated user profile, roles, and entitlements' })
  public async getMe(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.usersService.getProfileOrThrow(user.userId);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(TurnstileGuard)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'Request password reset email (always returns generic success)' })
  public async forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: RequestWithId) {
    return this.authService.forgotPassword(dto.email, this.extractMeta(req));
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'Reset password using single-use token; revokes all active sessions' })
  public async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() req: RequestWithId,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authService.resetPassword(dto, res, this.extractMeta(req));
  }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Change password (requires current password); revokes all sessions' })
  public async changePassword(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: ChangePasswordDto,
    @Req() req: RequestWithId,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authService.changePassword(
      user.userId,
      user.roles,
      dto,
      res,
      this.extractMeta(req),
    );
  }

  private extractRefreshCookie(req: Request): string | undefined {
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
    return cookies?.[this.config.refreshCookieName];
  }

  private extractMeta(req: RequestWithId) {
    return {
      requestId: req.requestId ?? 'unknown',
      ipAddress: extractTrustedClientIp(req, this.config.cloudflareProxyEnabled),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    };
  }
}
