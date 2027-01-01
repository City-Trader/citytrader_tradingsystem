import { Global, Module } from '@nestjs/common';
import { AuthController } from './controllers/auth.controller';
import {
  EmailVerifiedGuard,
  IBVerifiedGuard,
  JwtAuthGuard,
  PermissionsGuard,
  RolesGuard,
} from './guards/auth.guards';
import { TurnstileGuard } from './guards/turnstile.guard';
import { AuthService } from './services/auth.service';
import { CsrfOriginService } from './services/csrf-origin.service';
import { PasswordService } from './services/password.service';
import { TokenService } from './services/token.service';

@Global()
@Module({
  controllers: [AuthController],
  providers: [
    PasswordService,
    TokenService,
    CsrfOriginService,
    AuthService,
    JwtAuthGuard,
    RolesGuard,
    PermissionsGuard,
    EmailVerifiedGuard,
    IBVerifiedGuard,
    TurnstileGuard,
  ],
  exports: [
    PasswordService,
    TokenService,
    CsrfOriginService,
    AuthService,
    JwtAuthGuard,
    RolesGuard,
    PermissionsGuard,
    EmailVerifiedGuard,
    IBVerifiedGuard,
    TurnstileGuard,
  ],
})
export class AuthModule {}
