import pino from 'pino';
import { PINO_REDACT_PATHS } from '../common/logging/log-redaction';
import { redactAuditMetadata } from './audit-repository.interface';

describe('redactAuditMetadata & Pino redaction', () => {
  it('redacts sensitive keys recursively and converts bigint to string', () => {
    const out = redactAuditMetadata({
      action: 'LOGIN',
      password: 'plain-password',
      mrpcApiKey: 'secret-mrpc',
      investorPassword: 'secret-investor',
      masterPassword: 'secret-master',
      mt5Password: 'secret-mt5',
      credentialSecret: 'secret-cred',
      eaToken: 'secret-ea',
      signingSecret: 'secret-signing',
      nested: {
        refreshToken: 'secret-rt',
        accessToken: 'secret-at',
        apiKey: 'secret-key',
        authorization: 'Bearer jwt',
        ticket: BigInt('9007199254740999'),
        safe: 'ok',
      },
    });

    expect(out).toEqual({
      action: 'LOGIN',
      password: '[REDACTED]',
      mrpcApiKey: '[REDACTED]',
      investorPassword: '[REDACTED]',
      masterPassword: '[REDACTED]',
      mt5Password: '[REDACTED]',
      credentialSecret: '[REDACTED]',
      eaToken: '[REDACTED]',
      signingSecret: '[REDACTED]',
      nested: {
        refreshToken: '[REDACTED]',
        accessToken: '[REDACTED]',
        apiKey: '[REDACTED]',
        authorization: '[REDACTED]',
        ticket: '9007199254740999',
        safe: 'ok',
      },
    });
  });

  it('redacts sensitive MT5/EA fields in Pino output using shared PINO_REDACT_PATHS', () => {
    const lines: string[] = [];
    const logger = pino(
      {
        redact: {
          paths: PINO_REDACT_PATHS,
          censor: '[REDACTED]',
        },
      },
      {
        write(chunk: string) {
          lines.push(chunk);
        },
      },
    );

    logger.info({
      mrpcApiKey: 'mrpc-secret-123',
      investorPassword: 'inv-secret-456',
      masterPassword: 'master-secret-789',
      mt5Password: 'mt5-secret-000',
      credentialSecret: 'cred-secret-111',
      eaToken: 'ea-secret-222',
      authorization: 'Bearer jwt-333',
      accessToken: 'acc-444',
      refreshToken: 'ref-555',
      signingSecret: 'sig-666',
      req: {
        headers: {
          authorization: 'Bearer hdr-777',
          'x-ea-signature': 'hmac-888',
          'x-ea-token': 'hdr-ea-999',
        },
      },
      safeField: 'visible',
    });

    const output = lines.join('');
    for (const secret of [
      'mrpc-secret-123',
      'inv-secret-456',
      'master-secret-789',
      'mt5-secret-000',
      'cred-secret-111',
      'ea-secret-222',
      'jwt-333',
      'acc-444',
      'ref-555',
      'sig-666',
      'hdr-777',
      'hmac-888',
      'hdr-ea-999',
    ]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain('visible');
    expect(output).toContain('[REDACTED]');
  });
});
