import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function generateOpaqueToken(bytes = 48): string {
  return randomBytes(bytes).toString('base64url');
}

export function hashSecretToken(rawToken: string, secretKey: string): string {
  return createHmac('sha256', secretKey).update(rawToken).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Parses compact TTL strings like `15m`, `7d`, `24h`, `60s`, or numeric seconds into milliseconds.
 */
export function parseDurationToMs(raw: string): number {
  const trimmed = raw.trim();
  const match = /^(\d+)(ms|s|m|h|d)?$/i.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid duration format: '${raw}'`);
  }
  const value = Number(match[1]);
  const unit = (match[2] ?? 's').toLowerCase();
  switch (unit) {
    case 'ms':
      return value;
    case 's':
      return value * 1000;
    case 'm':
      return value * 60 * 1000;
    case 'h':
      return value * 60 * 60 * 1000;
    case 'd':
      return value * 24 * 60 * 60 * 1000;
    default:
      throw new Error(`Unsupported duration unit: '${unit}'`);
  }
}

export function parseDurationToSeconds(raw: string): number {
  return Math.max(1, Math.floor(parseDurationToMs(raw) / 1000));
}
