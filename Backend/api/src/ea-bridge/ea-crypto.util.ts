import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

export function generateOpaqueToken(prefix: string, byteLength = 32): {
  raw: string;
  hash: string;
  tokenPrefix: string;
} {
  const secretPart = randomBytes(byteLength).toString('base64url');
  const raw = `${prefix}_${secretPart}`;
  const hash = sha256Hex(raw);
  return {
    raw,
    hash,
    tokenPrefix: raw.slice(0, Math.min(12, raw.length)),
  };
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function buildEaCanonicalString(params: {
  timestamp: string;
  nonce: string;
  method: string;
  path: string;
  rawBody: string;
}): string {
  const bodyHash = sha256Hex(params.rawBody);
  return `${params.timestamp}:${params.nonce}:${params.method.toUpperCase()}:${params.path}:${bodyHash}`;
}

export function computeEaSignature(signingSecret: string, canonical: string): string {
  return createHmac('sha256', signingSecret).update(canonical, 'utf8').digest('hex');
}

export function constantTimeEqualHex(expectedHex: string, actualHex: string): boolean {
  const a = expectedHex.trim().toLowerCase();
  const b = actualHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(a) || !/^[0-9a-f]{64}$/.test(b)) {
    return false;
  }
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function verifyEaTimestamp(
  rawTimestamp: string | undefined,
  maxSkewSec: number,
  nowSec = Math.floor(Date.now() / 1000),
): { ok: true; timestampSec: number } | { ok: false; reason: string } {
  if (!rawTimestamp || !/^\d+$/.test(rawTimestamp.trim())) {
    return { ok: false, reason: 'Missing or malformed X-EA-Timestamp header.' };
  }
  const ts = Number(rawTimestamp.trim());
  if (!Number.isSafeInteger(ts) || ts <= 0) {
    return { ok: false, reason: 'Invalid X-EA-Timestamp value.' };
  }
  if (Math.abs(nowSec - ts) > maxSkewSec) {
    return { ok: false, reason: 'EA request timestamp is outside the allowed clock skew window.' };
  }
  return { ok: true, timestampSec: ts };
}

export function isHttpsRequest(params: {
  protocol?: string;
  forwardedProto?: string | string[];
  encrypted?: boolean;
}): boolean {
  if (params.encrypted) return true;
  if (params.protocol?.toLowerCase() === 'https') return true;
  const fwd = Array.isArray(params.forwardedProto)
    ? params.forwardedProto[0]
    : params.forwardedProto;
  return typeof fwd === 'string' && fwd.split(',')[0].trim().toLowerCase() === 'https';
}
