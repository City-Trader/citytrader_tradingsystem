import { ErrorCode } from '@bui-help/shared-types';
import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { CredentialVaultService } from '../broker/services/credential-vault.service';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import {
  EA_BRIDGE_REPOSITORY,
  EaBridgeRepository,
} from './ea-bridge-repository.interface';
import {
  buildEaCanonicalString,
  computeEaSignature,
  constantTimeEqualHex,
  isHttpsRequest,
  sha256Hex,
  verifyEaTimestamp,
} from './ea-crypto.util';

export interface AuthenticatedEaContext {
  tokenId: string;
  accountId: string;
  userId: string;
  scopes: string[];
}

export type EaAuthenticatedRequest = Request & {
  rawBody?: string;
  eaAuth?: AuthenticatedEaContext;
};

/**
 * Dedicated authentication guard for MT5 EA Bridge endpoints.
 * Strictly isolated from user JWTs:
 *  - Requires X-EA-Token, X-EA-Timestamp, X-EA-Nonce, X-EA-Signature headers.
 *  - Enforces HTTPS when EA_REQUIRE_HTTPS=true.
 *  - Verifies SHA-256 token hash, expiration, revocation, timestamp skew,
 *    HMAC-SHA256 body+path signature (constant-time), and single-use nonce replay guard.
 *  - Never allows an EA token to act as a user JWT.
 */
@Injectable()
export class EaAuthGuard implements CanActivate {
  constructor(
    private readonly config: AppConfigService,
    @Inject(EA_BRIDGE_REPOSITORY) private readonly eaRepo: EaBridgeRepository,
    private readonly vault: CredentialVaultService,
  ) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.config.eaConnectorEnabled) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        'EA Bridge connector is disabled on this server.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const req = context.switchToHttp().getRequest<EaAuthenticatedRequest>();

    if (
      this.config.eaRequireHttps &&
      !isHttpsRequest({
        protocol: req.protocol,
        forwardedProto: req.headers['x-forwarded-proto'],
        encrypted: (req.socket as { encrypted?: boolean } | undefined)?.encrypted,
      })
    ) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'HTTPS is required for all MT5 EA Bridge communications.',
        HttpStatus.FORBIDDEN,
      );
    }

    const rawToken = this.headerString(req, 'x-ea-token');
    const rawTs = this.headerString(req, 'x-ea-timestamp');
    const nonce = this.headerString(req, 'x-ea-nonce');
    const signature = this.headerString(req, 'x-ea-signature');

    if (!rawToken || !rawTs || !nonce || !signature) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Missing required EA authentication headers (X-EA-Token, X-EA-Timestamp, X-EA-Nonce, X-EA-Signature).',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (nonce.length < 8 || nonce.length > 128) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Invalid X-EA-Nonce length.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const tsCheck = verifyEaTimestamp(rawTs, this.config.eaTimestampSkewSec);
    if (!tsCheck.ok) {
      throw new AppException(ErrorCode.UNAUTHORIZED, tsCheck.reason, HttpStatus.UNAUTHORIZED);
    }

    const tokenRec = await this.eaRepo.findTokenByHash(sha256Hex(rawToken));
    if (!tokenRec) {
      throw new AppException(ErrorCode.UNAUTHORIZED, 'Invalid EA credential token.', HttpStatus.UNAUTHORIZED);
    }
    if (tokenRec.revokedAt !== null) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'EA credential token has been revoked.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    if (tokenRec.expiresAt <= new Date()) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'EA credential token has expired.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const signingSecret = this.vault.decrypt(tokenRec.signingSecretEncrypted);
    const rawBody =
      typeof req.rawBody === 'string'
        ? req.rawBody
        : req.method === 'GET' || req.method === 'HEAD'
          ? ''
          : JSON.stringify(req.body ?? {});

    const pathWithQuery = req.originalUrl || req.url;
    const canonical = buildEaCanonicalString({
      timestamp: rawTs,
      nonce,
      method: req.method,
      path: pathWithQuery,
      rawBody,
    });
    const expectedSig = computeEaSignature(signingSecret, canonical);
    if (!constantTimeEqualHex(expectedSig, signature)) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Invalid EA HMAC-SHA256 signature.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const nonceExp = new Date((tsCheck.timestampSec + this.config.eaTimestampSkewSec * 2) * 1000);
    const fresh = await this.eaRepo.recordNonceIfFresh(tokenRec.id, nonce, nonceExp);
    if (!fresh) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Replayed EA request nonce rejected.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    await this.eaRepo.touchTokenUsage(tokenRec.id, req.ip ?? null);

    req.eaAuth = {
      tokenId: tokenRec.id,
      accountId: tokenRec.brokerAccountId,
      userId: tokenRec.userId,
      scopes: tokenRec.scopes,
    };

    return true;
  }

  private headerString(req: Request, key: string): string {
    const val = req.headers[key];
    return typeof val === 'string' ? val.trim() : '';
  }
}
