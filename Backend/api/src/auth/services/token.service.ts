import { ErrorCode, RoleName } from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import jwt from 'jsonwebtoken';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { parseDurationToSeconds } from '../crypto.util';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  jti: string;
  roles: RoleName[];
  emailVerified: boolean;
  tv: number;
  iss?: string;
  aud?: string | string[];
  iat?: number;
  exp?: number;
}

@Injectable()
export class TokenService {
  constructor(private readonly config: AppConfigService) {}

  public signAccessToken(params: {
    userId: string;
    sessionId: string;
    roles: RoleName[];
    emailVerified: boolean;
    tokenVersion: number;
  }): { token: string; expiresInSeconds: number } {
    const expiresInSeconds = parseDurationToSeconds(this.config.jwtAccessTtl);
    const token = jwt.sign(
      {
        sub: params.userId,
        sid: params.sessionId,
        jti: randomUUID(),
        roles: params.roles,
        emailVerified: params.emailVerified,
        tv: params.tokenVersion,
      },
      this.config.jwtAccessSecret,
      {
        algorithm: 'HS256',
        issuer: this.config.jwtIssuer,
        audience: this.config.jwtAudience,
        expiresIn: expiresInSeconds,
      },
    );
    return { token, expiresInSeconds };
  }

  public verifyAccessToken(token: string): AccessTokenClaims {
    let decoded: string | jwt.JwtPayload;
    try {
      decoded = jwt.verify(token, this.config.jwtAccessSecret, {
        algorithms: ['HS256'],
        issuer: this.config.jwtIssuer,
        audience: this.config.jwtAudience,
      });
    } catch (err) {
      const msg =
        err instanceof jwt.TokenExpiredError
          ? 'Access token has expired.'
          : 'Invalid access token.';
      throw new AppException(ErrorCode.UNAUTHORIZED, msg, HttpStatus.UNAUTHORIZED);
    }

    if (!decoded || typeof decoded === 'string') {
      throw new AppException(ErrorCode.UNAUTHORIZED, 'Invalid access token payload.', HttpStatus.UNAUTHORIZED);
    }
    const { sub, sid, jti, roles, emailVerified, tv } = decoded as Partial<AccessTokenClaims>;
    if (
      typeof sub !== 'string' ||
      !sub ||
      typeof sid !== 'string' ||
      !sid ||
      typeof jti !== 'string' ||
      !jti ||
      typeof tv !== 'number'
    ) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Access token is missing required claims.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    return {
      sub,
      sid,
      jti,
      roles: Array.isArray(roles) ? (roles as RoleName[]) : [],
      emailVerified: Boolean(emailVerified),
      tv,
      iss: decoded.iss,
      aud: decoded.aud,
      iat: decoded.iat,
      exp: decoded.exp,
    };
  }
}
