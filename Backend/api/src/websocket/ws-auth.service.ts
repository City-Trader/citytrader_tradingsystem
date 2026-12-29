import {
  ErrorCode,
  IBVerificationStatus,
  MarketAccessPolicy,
  RoleName,
  UserStatus,
} from '@bui-help/shared-types';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Socket } from 'socket.io';
import { TokenService } from '../auth/services/token.service';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../users/identity-repository.interface';

export interface SocketAuthContext {
  authenticated: boolean;
  isAnonymousMock: boolean;
  userId?: string;
  sessionId?: string;
  emailVerified: boolean;
  roles: string[];
  ibStatus?: IBVerificationStatus | 'NONE';
}

export interface SocketAuthResult {
  ok: boolean;
  context?: SocketAuthContext;
  errorCode?: ErrorCode;
  message?: string;
}

@Injectable()
export class WsAuthService {
  private readonly logger = new Logger(WsAuthService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly tokenService: TokenService,
    @Inject(IDENTITY_REPOSITORY) private readonly identityRepo: IdentityRepository,
  ) {}

  public async authenticateMarketSocket(client: Socket): Promise<SocketAuthResult> {
    const token = this.extractToken(client);
    if (token) {
      const auth = await this.verifyTokenAndSession(token);
      if (!auth.ok || !auth.context) {
        return auth;
      }
      if (this.config.marketAccessPolicy === MarketAccessPolicy.IB_VERIFIED) {
        const isAdmin =
          auth.context.roles.includes(RoleName.ADMIN) ||
          auth.context.roles.includes(RoleName.SUPER_ADMIN);
        if (!isAdmin) {
          if (!auth.context.emailVerified) {
            return {
              ok: false,
              errorCode: ErrorCode.EMAIL_VERIFICATION_REQUIRED,
              message: 'Verify your email address to subscribe to /market.',
            };
          }
          if (
            auth.context.ibStatus !== IBVerificationStatus.VERIFIED ||
            !auth.context.roles.includes(RoleName.IB_VERIFIED_MEMBER)
          ) {
            return {
              ok: false,
              errorCode: ErrorCode.IB_VERIFICATION_REQUIRED,
              message: 'Verified IB membership is required to access /market.',
            };
          }
        }
      }
      return auth;
    }

    if (
      this.config.marketAccessPolicy === MarketAccessPolicy.PUBLIC_MOCK &&
      this.config.wsPublicMockAllowed
    ) {
      return {
        ok: true,
        context: {
          authenticated: false,
          isAnonymousMock: true,
          emailVerified: false,
          roles: ['PUBLIC_MOCK'],
        },
      };
    }

    return {
      ok: false,
      errorCode: ErrorCode.UNAUTHORIZED,
      message: 'Authentication token is required to connect to /market.',
    };
  }

  public async authenticatePrivateSocket(client: Socket): Promise<SocketAuthResult> {
    const token = this.extractToken(client);
    if (!token) {
      return {
        ok: false,
        errorCode: ErrorCode.UNAUTHORIZED,
        message: 'Authentication token is required for private namespaces.',
      };
    }
    return this.verifyTokenAndSession(token);
  }

  private extractToken(client: Socket): string | null {
    const authToken = client.handshake.auth?.token;
    if (typeof authToken === 'string' && authToken.trim()) {
      return authToken.startsWith('Bearer ') ? authToken.slice(7).trim() : authToken.trim();
    }
    const header = client.handshake.headers?.authorization;
    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      return header.slice(7).trim();
    }
    return null;
  }

  private async verifyTokenAndSession(token: string): Promise<SocketAuthResult> {
    let claims;
    try {
      claims = this.tokenService.verifyAccessToken(token);
    } catch (err) {
      const msg =
        err instanceof AppException ? err.message : 'Invalid or expired authentication token.';
      this.logger.debug({ err: msg }, 'Rejected WebSocket JWT handshake.');
      return {
        ok: false,
        errorCode: ErrorCode.UNAUTHORIZED,
        message: msg,
      };
    }

    const [user, session] = await Promise.all([
      this.identityRepo.findUserById(claims.sub),
      this.identityRepo.findSessionById(claims.sid),
    ]);

    if (!user) {
      return {
        ok: false,
        errorCode: ErrorCode.UNAUTHORIZED,
        message: 'Account not found.',
      };
    }
    if (user.status !== UserStatus.ACTIVE) {
      return {
        ok: false,
        errorCode: ErrorCode.ACCOUNT_DISABLED,
        message: 'Account is disabled.',
      };
    }
    if (user.tokenVersion !== claims.tv) {
      return {
        ok: false,
        errorCode: ErrorCode.SESSION_REVOKED,
        message: 'Session has been invalidated. Please reconnect with a fresh access token.',
      };
    }
    if (
      !session ||
      session.userId !== user.id ||
      session.revokedAt !== null ||
      session.expiresAt <= new Date()
    ) {
      return {
        ok: false,
        errorCode: ErrorCode.SESSION_REVOKED,
        message: 'Session has been revoked or expired.',
      };
    }

    return {
      ok: true,
      context: {
        authenticated: true,
        isAnonymousMock: false,
        userId: user.id,
        sessionId: session.id,
        emailVerified: Boolean(user.emailVerifiedAt),
        roles: [...user.roles],
        ibStatus: user.ibStatus,
      },
    };
  }
}
