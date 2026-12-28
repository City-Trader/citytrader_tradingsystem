import { ErrorCode } from '@bui-help/shared-types';
import { Injectable, Logger } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import type { Socket } from 'socket.io';
import { AppConfigService } from '../config/app-config.service';

export interface SocketAuthContext {
  authenticated: boolean;
  isAnonymousMock: boolean;
  userId?: string;
  roles: string[];
  email?: string;
}

@Injectable()
export class WsAuthService {
  private readonly logger = new Logger(WsAuthService.name);

  constructor(private readonly config: AppConfigService) {}

  public authenticateMarketSocket(client: Socket): {
    ok: boolean;
    context?: SocketAuthContext;
    errorCode?: ErrorCode;
    message?: string;
  } {
    const token = this.extractToken(client);
    if (token) {
      return this.verifyJwt(token);
    }

    if (this.config.wsPublicMockAllowed) {
      return {
        ok: true,
        context: {
          authenticated: false,
          isAnonymousMock: true,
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

  public authenticatePrivateSocket(client: Socket): {
    ok: boolean;
    context?: SocketAuthContext;
    errorCode?: ErrorCode;
    message?: string;
  } {
    const token = this.extractToken(client);
    if (!token) {
      return {
        ok: false,
        errorCode: ErrorCode.UNAUTHORIZED,
        message: 'Authentication token is required for private namespaces.',
      };
    }
    return this.verifyJwt(token);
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

  private verifyJwt(token: string): {
    ok: boolean;
    context?: SocketAuthContext;
    errorCode?: ErrorCode;
    message?: string;
  } {
    try {
      const payload = jwt.verify(token, this.config.jwtAccessSecret) as jwt.JwtPayload;
      const userId = typeof payload.sub === 'string' ? payload.sub : undefined;
      if (!userId) {
        return {
          ok: false,
          errorCode: ErrorCode.UNAUTHORIZED,
          message: 'Invalid token subject claim.',
        };
      }
      const roles = Array.isArray(payload.roles)
        ? payload.roles.filter((r): r is string => typeof r === 'string')
        : [];
      return {
        ok: true,
        context: {
          authenticated: true,
          isAnonymousMock: false,
          userId,
          roles,
          email: typeof payload.email === 'string' ? payload.email : undefined,
        },
      };
    } catch (err) {
      this.logger.debug(
        { err: err instanceof Error ? err.message : 'invalid' },
        'Rejected WebSocket JWT handshake.',
      );
      return {
        ok: false,
        errorCode: ErrorCode.UNAUTHORIZED,
        message: 'Invalid or expired authentication token.',
      };
    }
  }
}
