import {
  AuditOutcome,
  ErrorCode,
  RoleName,
  SafeUserDto,
  UserStatus,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { CookieOptions, Response } from 'express';
import { AuditService } from '../../audit/audit.service';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { EmailService } from '../../email/email.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../../redis/event-bus.interface';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../../users/identity-repository.interface';
import { UsersService } from '../../users/users.service';
import {
  generateOpaqueToken,
  hashSecretToken,
  normalizeEmail,
  parseDurationToMs,
} from '../crypto.util';
import {
  ChangePasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
} from '../dto/auth.dto';
import { AUTH_EVENTS_CHANNEL } from '../guards/auth.guards';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

export interface RequestMeta {
  requestId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuthTokenResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: SafeUserDto;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(IDENTITY_REPOSITORY) private readonly repo: IdentityRepository,
    private readonly usersService: UsersService,
    private readonly passwordService: PasswordService,
    private readonly tokenService: TokenService,
    private readonly emailService: EmailService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public async register(
    dto: RegisterDto,
    meta: RequestMeta,
  ): Promise<{ user: SafeUserDto; emailVerificationRequired: true }> {
    const email = normalizeEmail(dto.email);
    const passwordHash = await this.passwordService.hashPassword(dto.password);

    const user = await this.repo.createUserWithDefaultRole({
      email,
      passwordHash,
      displayName: dto.fullName.trim(),
      defaultRole: RoleName.USER,
    });

    await this.issueEmailVerificationChallenge(user.id, user.email, meta.ipAddress ?? null);

    await this.audit.log({
      actorUserId: user.id,
      actorRole: RoleName.USER,
      targetUserId: user.id,
      action: 'USER_REGISTERED',
      resourceType: 'USER',
      resourceId: user.id,
      outcome: AuditOutcome.SUCCESS,
      correlationId: meta.requestId,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
      metadata: { role: RoleName.USER },
    });

    return {
      user: this.usersService.toSafeUser(user),
      emailVerificationRequired: true,
    };
  }

  public async verifyEmail(rawToken: string, meta: RequestMeta): Promise<{ verified: true; user: SafeUserDto }> {
    const tokenHash = hashSecretToken(rawToken.trim(), this.config.jwtRefreshSecret);
    const challenge = await this.repo.findEmailChallengeByHash(tokenHash);
    const now = new Date();

    if (!challenge) {
      await this.audit.log({
        action: 'EMAIL_VERIFICATION_FAILED',
        resourceType: 'EMAIL_VERIFICATION',
        outcome: AuditOutcome.FAILURE,
        correlationId: meta.requestId,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        metadata: { reason: 'NOT_FOUND' },
      });
      throw new AppException(
        ErrorCode.VERIFICATION_TOKEN_INVALID,
        'Verification token is invalid.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (challenge.consumedAt !== null || challenge.invalidatedAt !== null) {
      await this.audit.log({
        actorUserId: challenge.userId,
        targetUserId: challenge.userId,
        action: 'EMAIL_VERIFICATION_FAILED',
        resourceType: 'EMAIL_VERIFICATION',
        resourceId: challenge.id,
        outcome: AuditOutcome.FAILURE,
        correlationId: meta.requestId,
        ipAddress: meta.ipAddress ?? null,
        metadata: { reason: 'ALREADY_USED_OR_INVALIDATED' },
      });
      throw new AppException(
        ErrorCode.VERIFICATION_TOKEN_INVALID,
        'Verification token has already been used or replaced.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      throw new AppException(
        ErrorCode.VERIFICATION_ATTEMPTS_EXCEEDED,
        'Maximum verification attempts exceeded. Request a new verification email.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (challenge.expiresAt <= now) {
      await this.audit.log({
        actorUserId: challenge.userId,
        targetUserId: challenge.userId,
        action: 'EMAIL_VERIFICATION_FAILED',
        resourceType: 'EMAIL_VERIFICATION',
        resourceId: challenge.id,
        outcome: AuditOutcome.FAILURE,
        correlationId: meta.requestId,
        ipAddress: meta.ipAddress ?? null,
        metadata: { reason: 'EXPIRED' },
      });
      throw new AppException(
        ErrorCode.VERIFICATION_TOKEN_EXPIRED,
        'Verification token has expired. Please request a new one.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const result = await this.repo.consumeEmailChallengeAndVerifyUser(
      challenge.id,
      challenge.userId,
      now,
    );
    if (!result.consumed) {
      throw new AppException(
        ErrorCode.VERIFICATION_TOKEN_INVALID,
        'Verification token could not be consumed.',
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.audit.log({
      actorUserId: result.user.id,
      actorRole: result.user.roles.join(','),
      targetUserId: result.user.id,
      action: 'EMAIL_VERIFICATION_SUCCEEDED',
      resourceType: 'USER',
      resourceId: result.user.id,
      outcome: AuditOutcome.SUCCESS,
      correlationId: meta.requestId,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });

    return {
      verified: true,
      user: this.usersService.toSafeUser(result.user),
    };
  }

  public async resendVerificationEmail(
    params: { authenticatedUserId?: string; email?: string },
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const genericMsg =
      'If an eligible unverified account exists, a new verification email has been sent.';

    const user = params.authenticatedUserId
      ? await this.repo.findUserById(params.authenticatedUserId)
      : params.email
        ? await this.repo.findUserByEmail(normalizeEmail(params.email))
        : null;

    if (!user || user.emailVerifiedAt !== null || user.status !== UserStatus.ACTIVE) {
      return { message: genericMsg };
    }

    const latest = await this.repo.getLatestEmailChallengeForUser(user.id);
    const cooldownMs = this.config.emailResendCooldownSec * 1000;
    if (latest && Date.now() - latest.createdAt.getTime() < cooldownMs) {
      if (params.authenticatedUserId) {
        throw new AppException(
          ErrorCode.VERIFICATION_COOLDOWN_ACTIVE,
          `Please wait ${this.config.emailResendCooldownSec} seconds before requesting another email.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      // For unauthenticated requests, return generic response to avoid revealing account state.
      return { message: genericMsg };
    }

    await this.issueEmailVerificationChallenge(user.id, user.email, meta.ipAddress ?? null);
    await this.audit.log({
      actorUserId: user.id,
      actorRole: user.roles.join(','),
      targetUserId: user.id,
      action: 'EMAIL_VERIFICATION_RESENT',
      resourceType: 'EMAIL_VERIFICATION',
      outcome: AuditOutcome.SUCCESS,
      correlationId: meta.requestId,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });
    return { message: genericMsg };
  }

  public async login(
    dto: LoginDto,
    res: Response,
    meta: RequestMeta,
  ): Promise<AuthTokenResponse> {
    const email = normalizeEmail(dto.email);
    const user = await this.repo.findUserByEmail(email);

    if (!user) {
      await this.passwordService.verifyDummy(dto.password);
      await this.audit.log({
        action: 'LOGIN_FAILED',
        resourceType: 'AUTH',
        outcome: AuditOutcome.FAILURE,
        correlationId: meta.requestId,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        metadata: { reason: 'UNKNOWN_OR_INVALID' },
      });
      throw new AppException(
        ErrorCode.INVALID_CREDENTIALS,
        'Invalid email or password.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const validPassword = await this.passwordService.verifyPassword(user.passwordHash, dto.password);
    if (!validPassword) {
      await this.audit.log({
        actorUserId: user.id,
        targetUserId: user.id,
        action: 'LOGIN_FAILED',
        resourceType: 'AUTH',
        outcome: AuditOutcome.FAILURE,
        correlationId: meta.requestId,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        metadata: { reason: 'INVALID_PASSWORD' },
      });
      throw new AppException(
        ErrorCode.INVALID_CREDENTIALS,
        'Invalid email or password.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (user.status !== UserStatus.ACTIVE) {
      await this.audit.log({
        actorUserId: user.id,
        targetUserId: user.id,
        action: 'LOGIN_FAILED',
        resourceType: 'AUTH',
        outcome: AuditOutcome.DENIED,
        correlationId: meta.requestId,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        metadata: { reason: 'ACCOUNT_DISABLED', status: user.status },
      });
      throw new AppException(
        ErrorCode.ACCOUNT_DISABLED,
        'This account has been suspended or disabled.',
        HttpStatus.FORBIDDEN,
      );
    }

    const now = new Date();
    const rawRefreshToken = generateOpaqueToken(48);
    const refreshTokenHash = hashSecretToken(rawRefreshToken, this.config.jwtRefreshSecret);
    const refreshExpiresAt = new Date(now.getTime() + parseDurationToMs(this.config.jwtRefreshTtl));

    const session = await this.repo.createSession({
      userId: user.id,
      familyId: randomUUID(),
      tokenHash: refreshTokenHash,
      userAgent: meta.userAgent ? meta.userAgent.slice(0, 512) : null,
      ipAddress: meta.ipAddress ?? null,
      expiresAt: refreshExpiresAt,
    });

    await this.repo.updateLastLogin(user.id, now);
    this.setRefreshCookie(res, rawRefreshToken);

    const { token, expiresInSeconds } = this.tokenService.signAccessToken({
      userId: user.id,
      sessionId: session.id,
      roles: user.roles,
      emailVerified: Boolean(user.emailVerifiedAt),
      tokenVersion: user.tokenVersion,
    });

    await this.audit.log({
      actorUserId: user.id,
      actorRole: user.roles.join(','),
      targetUserId: user.id,
      action: 'LOGIN_SUCCEEDED',
      resourceType: 'REFRESH_SESSION',
      resourceId: session.id,
      outcome: AuditOutcome.SUCCESS,
      correlationId: meta.requestId,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });

    return {
      accessToken: token,
      tokenType: 'Bearer',
      expiresIn: expiresInSeconds,
      user: this.usersService.toSafeUser({ ...user, lastLoginAt: now }),
    };
  }

  public async refresh(
    rawRefreshToken: string | undefined,
    res: Response,
    meta: RequestMeta,
  ): Promise<AuthTokenResponse> {
    if (!rawRefreshToken) {
      this.clearRefreshCookie(res);
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Refresh token cookie is missing.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const tokenHash = hashSecretToken(rawRefreshToken, this.config.jwtRefreshSecret);
    const newRawRefreshToken = generateOpaqueToken(48);
    const newTokenHash = hashSecretToken(newRawRefreshToken, this.config.jwtRefreshSecret);
    const now = new Date();
    const newExpiresAt = new Date(now.getTime() + parseDurationToMs(this.config.jwtRefreshTtl));

    const rotation = await this.repo.rotateSessionAtomic({
      tokenHash,
      newTokenHash,
      newExpiresAt,
      userAgent: meta.userAgent ? meta.userAgent.slice(0, 512) : null,
      ipAddress: meta.ipAddress ?? null,
      now,
    });

    if (rotation.status === 'REUSED') {
      this.clearRefreshCookie(res);
      await this.bus.publish(
        AUTH_EVENTS_CHANNEL,
        JSON.stringify({
          userId: rotation.userId,
          familyId: rotation.familyId,
          reason: 'REFRESH_TOKEN_REUSE_DETECTED',
        }),
      );
      await this.audit.log({
        actorUserId: rotation.userId,
        targetUserId: rotation.userId,
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        resourceType: 'REFRESH_SESSION_FAMILY',
        resourceId: rotation.familyId,
        outcome: AuditOutcome.DENIED,
        correlationId: meta.requestId,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      });
      throw new AppException(
        ErrorCode.SESSION_REVOKED,
        'Refresh token reuse detected. Session family has been revoked.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (rotation.status !== 'ROTATED') {
      this.clearRefreshCookie(res);
      throw new AppException(
        rotation.status === 'REVOKED' ? ErrorCode.SESSION_REVOKED : ErrorCode.UNAUTHORIZED,
        'Refresh session is invalid or expired.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const user = await this.repo.findUserById(rotation.session.userId);
    if (!user || user.status !== UserStatus.ACTIVE) {
      await this.repo.revokeFamily(rotation.session.familyId, 'ACCOUNT_DISABLED', now);
      this.clearRefreshCookie(res);
      throw new AppException(
        ErrorCode.ACCOUNT_DISABLED,
        'Account is disabled.',
        HttpStatus.FORBIDDEN,
      );
    }

    this.setRefreshCookie(res, newRawRefreshToken);
    const { token, expiresInSeconds } = this.tokenService.signAccessToken({
      userId: user.id,
      sessionId: rotation.session.id,
      roles: user.roles,
      emailVerified: Boolean(user.emailVerifiedAt),
      tokenVersion: user.tokenVersion,
    });

    await this.audit.log({
      actorUserId: user.id,
      actorRole: user.roles.join(','),
      targetUserId: user.id,
      action: 'TOKEN_REFRESHED',
      resourceType: 'REFRESH_SESSION',
      resourceId: rotation.session.id,
      outcome: AuditOutcome.SUCCESS,
      correlationId: meta.requestId,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });

    return {
      accessToken: token,
      tokenType: 'Bearer',
      expiresIn: expiresInSeconds,
      user: this.usersService.toSafeUser(user),
    };
  }

  public async logout(
    rawRefreshToken: string | undefined,
    res: Response,
    meta: RequestMeta,
  ): Promise<{ loggedOut: true }> {
    this.clearRefreshCookie(res);
    if (!rawRefreshToken) {
      return { loggedOut: true };
    }
    const tokenHash = hashSecretToken(rawRefreshToken, this.config.jwtRefreshSecret);
    const session = await this.repo.findSessionByTokenHash(tokenHash);
    if (session) {
      await this.repo.revokeSessionById(session.id, 'LOGOUT', new Date());
      await this.bus.publish(
        AUTH_EVENTS_CHANNEL,
        JSON.stringify({ userId: session.userId, sessionId: session.id, reason: 'LOGOUT' }),
      );
      await this.audit.log({
        actorUserId: session.userId,
        targetUserId: session.userId,
        action: 'LOGOUT',
        resourceType: 'REFRESH_SESSION',
        resourceId: session.id,
        outcome: AuditOutcome.SUCCESS,
        correlationId: meta.requestId,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      });
    }
    return { loggedOut: true };
  }

  public async logoutAll(
    userId: string,
    roles: RoleName[],
    res: Response,
    meta: RequestMeta,
  ): Promise<{ revokedCount: number }> {
    this.clearRefreshCookie(res);
    const revokedCount = await this.repo.revokeAllUserSessions(userId, 'LOGOUT_ALL', new Date());
    await this.bus.publish(
      AUTH_EVENTS_CHANNEL,
      JSON.stringify({ userId, reason: 'LOGOUT_ALL' }),
    );
    await this.audit.log({
      actorUserId: userId,
      actorRole: roles.join(','),
      targetUserId: userId,
      action: 'LOGOUT_ALL',
      resourceType: 'USER',
      resourceId: userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: meta.requestId,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
      metadata: { revokedCount },
    });
    return { revokedCount };
  }

  public async forgotPassword(emailInput: string, meta: RequestMeta): Promise<{ message: string }> {
    const genericMsg =
      'If an account exists for that email address, a password reset link has been sent.';
    const email = normalizeEmail(emailInput);
    const user = await this.repo.findUserByEmail(email);

    if (user && user.status === UserStatus.ACTIVE) {
      const latest = await this.repo.getLatestResetChallengeForUser(user.id);
      const cooldownMs = this.config.emailResendCooldownSec * 1000;
      const withinCooldown = latest && Date.now() - latest.createdAt.getTime() < cooldownMs;

      if (!withinCooldown) {
        const rawToken = generateOpaqueToken(32);
        const tokenHash = hashSecretToken(rawToken, this.config.jwtRefreshSecret);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + this.config.passwordResetTtlMin * 60 * 1000);
        await this.repo.createResetChallenge({
          userId: user.id,
          tokenHash,
          expiresAt,
          maxAttempts: this.config.emailMaxAttempts,
          requestedIp: meta.ipAddress ?? null,
          now,
        });
        await this.emailService.sendPasswordResetEmail(user.email, rawToken);
      }

      await this.audit.log({
        actorUserId: user.id,
        targetUserId: user.id,
        action: 'PASSWORD_RESET_REQUESTED',
        resourceType: 'PASSWORD_RESET',
        outcome: AuditOutcome.SUCCESS,
        correlationId: meta.requestId,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      });
    }

    return { message: genericMsg };
  }

  public async resetPassword(
    dto: ResetPasswordDto,
    res: Response,
    meta: RequestMeta,
  ): Promise<{ passwordReset: true }> {
    const tokenHash = hashSecretToken(dto.token.trim(), this.config.jwtRefreshSecret);
    const challenge = await this.repo.findResetChallengeByHash(tokenHash);
    const now = new Date();

    if (
      !challenge ||
      challenge.consumedAt !== null ||
      challenge.invalidatedAt !== null
    ) {
      throw new AppException(
        ErrorCode.VERIFICATION_TOKEN_INVALID,
        'Password reset token is invalid or has already been used.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (challenge.expiresAt <= now) {
      throw new AppException(
        ErrorCode.VERIFICATION_TOKEN_EXPIRED,
        'Password reset token has expired.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const newHash = await this.passwordService.hashPassword(dto.newPassword);
    const ok = await this.repo.consumeResetChallengeAndUpdatePassword({
      challengeId: challenge.id,
      userId: challenge.userId,
      passwordHash: newHash,
      now,
    });
    if (!ok) {
      throw new AppException(
        ErrorCode.VERIFICATION_TOKEN_INVALID,
        'Password reset token could not be consumed.',
        HttpStatus.BAD_REQUEST,
      );
    }

    this.clearRefreshCookie(res);
    await this.bus.publish(
      AUTH_EVENTS_CHANNEL,
      JSON.stringify({ userId: challenge.userId, reason: 'PASSWORD_RESET' }),
    );

    const user = await this.repo.findUserById(challenge.userId);
    if (user) {
      await this.emailService.sendPasswordChangedNotice(user.email);
    }

    await this.audit.log({
      actorUserId: challenge.userId,
      targetUserId: challenge.userId,
      action: 'PASSWORD_RESET_COMPLETED',
      resourceType: 'USER',
      resourceId: challenge.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: meta.requestId,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });

    return { passwordReset: true };
  }

  public async changePassword(
    userId: string,
    roles: RoleName[],
    dto: ChangePasswordDto,
    res: Response,
    meta: RequestMeta,
  ): Promise<{ passwordChanged: true }> {
    const user = await this.repo.findUserById(userId);
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    }
    const ok = await this.passwordService.verifyPassword(user.passwordHash, dto.currentPassword);
    if (!ok) {
      throw new AppException(
        ErrorCode.INVALID_CREDENTIALS,
        'Current password is incorrect.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const newHash = await this.passwordService.hashPassword(dto.newPassword);
    await this.repo.updatePasswordAndBumpVersion(userId, newHash);
    this.clearRefreshCookie(res);

    await this.bus.publish(
      AUTH_EVENTS_CHANNEL,
      JSON.stringify({ userId, reason: 'PASSWORD_CHANGED' }),
    );
    await this.emailService.sendPasswordChangedNotice(user.email);

    await this.audit.log({
      actorUserId: userId,
      actorRole: roles.join(','),
      targetUserId: userId,
      action: 'PASSWORD_CHANGED',
      resourceType: 'USER',
      resourceId: userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: meta.requestId,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });

    return { passwordChanged: true };
  }

  private async issueEmailVerificationChallenge(
    userId: string,
    email: string,
    ipAddress: string | null,
  ): Promise<void> {
    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashSecretToken(rawToken, this.config.jwtRefreshSecret);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.config.emailTokenTtlMin * 60 * 1000);

    await this.repo.createEmailChallenge({
      userId,
      email,
      tokenHash,
      expiresAt,
      maxAttempts: this.config.emailMaxAttempts,
      createdIp: ipAddress,
      now,
    });

    await this.emailService.sendVerificationEmail(email, rawToken);
  }

  private getCookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.refreshCookieSecure,
      sameSite: this.config.refreshCookieSameSite,
      path: '/api/v1/auth',
      maxAge: parseDurationToMs(this.config.jwtRefreshTtl),
      ...(this.config.refreshCookieDomain ? { domain: this.config.refreshCookieDomain } : {}),
    };
  }

  private setRefreshCookie(res: Response, rawToken: string): void {
    res.cookie(this.config.refreshCookieName, rawToken, this.getCookieOptions());
  }

  private clearRefreshCookie(res: Response): void {
    const opts = this.getCookieOptions();
    delete opts.maxAge;
    res.clearCookie(this.config.refreshCookieName, opts);
  }
}
