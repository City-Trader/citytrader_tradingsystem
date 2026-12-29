import { ErrorCode } from '@bui-help/shared-types';
import { AppConfigService } from '../../config/app-config.service';
import { CredentialVaultService } from './credential-vault.service';

function makeConfig(overrides: Partial<Record<string, unknown>>): AppConfigService {
  return {
    isProduction: false,
    credentialEncryptionKey: 'test-only-encryption-key-at-least-32-chars-long!',
    credentialEncryptionKeyVersion: 1,
    ...overrides,
  } as unknown as AppConfigService;
}

describe('CredentialVaultService (AES-256-GCM)', () => {
  it('encrypts with random IVs and round-trips plaintext accurately', () => {
    const vault = new CredentialVaultService(makeConfig({}));
    const first = vault.encrypt('investor-secret-123');
    const second = vault.encrypt('investor-secret-123');

    expect(first.keyVersion).toBe(1);
    expect(first.ciphertext.startsWith('v1:')).toBe(true);
    expect(first.ciphertext).not.toContain('investor-secret-123');
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(vault.decrypt(first.ciphertext)).toBe('investor-secret-123');
    expect(vault.decrypt(second.ciphertext)).toBe('investor-secret-123');
  });

  it('rejects tampered ciphertext or authTag without leaking secrets', () => {
    const vault = new CredentialVaultService(makeConfig({}));
    const enc = vault.encrypt('super-secret-value');
    const parts = enc.ciphertext.split(':');
    const corrupted = `${parts[0]}:${parts[1]}:${parts[2]}:${Buffer.from('tampered').toString('base64')}`;

    expect(() => vault.decrypt(corrupted)).toThrow('Stored credentials could not be decrypted.');
    expect(() => vault.decrypt('not-an-envelope')).toThrow('Stored credential envelope is invalid.');
  });

  it('fails closed in production when encryption key is missing or weak', () => {
    const missingVault = new CredentialVaultService(
      makeConfig({ isProduction: true, credentialEncryptionKey: '' }),
    );
    expect(() => missingVault.encrypt('secret')).toThrow(
      expect.objectContaining({ code: ErrorCode.ENCRYPTION_KEY_MISSING }),
    );

    const weakVault = new CredentialVaultService(
      makeConfig({ isProduction: true, credentialEncryptionKey: 'short' }),
    );
    expect(() => weakVault.encrypt('secret')).toThrow(
      expect.objectContaining({ code: ErrorCode.ENCRYPTION_KEY_MISSING }),
    );
  });
});
