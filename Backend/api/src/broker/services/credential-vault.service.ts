import { ErrorCode } from '@bui-help/shared-types';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';

export interface EncryptedEnvelope {
  ciphertext: string;
  keyVersion: number;
}

/**
 * AES-256-GCM authenticated encryption vault for broker credential references/secrets.
 * Format: v<keyVersion>:<iv_base64>:<authTag_base64>:<ciphertext_base64>
 *
 * Security rules:
 *  - Never logs plaintext secrets or raw encryption keys.
 *  - Fails closed in production if CREDENTIAL_ENCRYPTION_KEY is missing or weak.
 *  - Uses a fresh random 12-byte IV on every encryption.
 */
@Injectable()
export class CredentialVaultService {
  private readonly logger = new Logger(CredentialVaultService.name);
  private readonly ephemeralDevKey = randomBytes(32);

  constructor(private readonly config: AppConfigService) {}

  public encrypt(plaintext: string): EncryptedEnvelope {
    const key = this.resolveKey();
    const keyVersion = this.config.credentialEncryptionKeyVersion;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      ciphertext: `v${keyVersion}:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`,
      keyVersion,
    };
  }

  public decrypt(ciphertext: string): string {
    const parts = ciphertext.split(':');
    if (parts.length !== 4 || !parts[0].startsWith('v')) {
      throw new AppException(
        ErrorCode.INTERNAL_ERROR,
        'Stored credential envelope is invalid.',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    const key = this.resolveKey();
    const iv = Buffer.from(parts[1], 'base64');
    const authTag = Buffer.from(parts[2], 'base64');
    const encrypted = Buffer.from(parts[3], 'base64');

    try {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      return decrypted.toString('utf8');
    } catch {
      throw new AppException(
        ErrorCode.INTERNAL_ERROR,
        'Stored credentials could not be decrypted.',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  public hasConfiguredKey(): boolean {
    const raw = this.config.credentialEncryptionKey;
    return raw.length >= 32 && !raw.includes('dev-only') && !raw.includes('replace-with');
  }

  private resolveKey(): Buffer {
    const raw = this.config.credentialEncryptionKey;
    if (raw.length > 0) {
      if (this.config.isProduction && (raw.length < 32 || raw.includes('dev-only'))) {
        throw new AppException(
          ErrorCode.ENCRYPTION_KEY_MISSING,
          'Strong CREDENTIAL_ENCRYPTION_KEY is required in production.',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      // Derive a fixed 32-byte key deterministically using SHA-256 (supports base64, hex, or passphrase >= 32 chars).
      return createHash('sha256').update(raw, 'utf8').digest();
    }

    if (this.config.isProduction) {
      throw new AppException(
        ErrorCode.ENCRYPTION_KEY_MISSING,
        'CREDENTIAL_ENCRYPTION_KEY must be configured in production before storing credentials.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    this.logger.warn(
      'CREDENTIAL_ENCRYPTION_KEY not set; using ephemeral in-memory dev key (credentials will not survive restart).',
    );
    return this.ephemeralDevKey;
  }
}
