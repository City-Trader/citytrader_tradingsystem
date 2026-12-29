import { redactAuditMetadata } from './audit-repository.interface';

describe('redactAuditMetadata', () => {
  it('redacts sensitive keys recursively and converts bigint to string', () => {
    const out = redactAuditMetadata({
      action: 'LOGIN',
      password: 'plain-password',
      nested: {
        refreshToken: 'secret-rt',
        apiKey: 'secret-key',
        authorization: 'Bearer jwt',
        ticket: BigInt('9007199254740999'),
        safe: 'ok',
      },
    });

    expect(out).toEqual({
      action: 'LOGIN',
      password: '[REDACTED]',
      nested: {
        refreshToken: '[REDACTED]',
        apiKey: '[REDACTED]',
        authorization: '[REDACTED]',
        ticket: '9007199254740999',
        safe: 'ok',
      },
    });
  });
});
