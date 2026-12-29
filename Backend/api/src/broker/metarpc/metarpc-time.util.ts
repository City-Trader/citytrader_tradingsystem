export type EpochUnit = 'SECONDS' | 'MILLISECONDS' | 'INVALID';

export type TimestampSource =
  | 'EXPLICIT_UTC'
  | 'VERIFIED_OFFSET_DERIVED'
  | 'UNSUPPORTED_DST_AMBIGUOUS'
  | 'INVALID';

export interface NormalizedTimestampResult {
  ok: boolean;
  utcSec?: number;
  utcMs?: number;
  source: TimestampSource;
  reason?: string;
}

const MIN_VALID_UNIX_SEC = 946_684_800; // 2000-01-01T00:00:00Z
const MAX_VALID_UNIX_SEC = 4_102_444_800; // 2100-01-01T00:00:00Z
const MIN_VALID_UNIX_MS = MIN_VALID_UNIX_SEC * 1000;
const MAX_VALID_UNIX_MS = MAX_VALID_UNIX_SEC * 1000;

export function detectEpochUnit(value: number): EpochUnit {
  if (!Number.isFinite(value) || value <= 0) {
    return 'INVALID';
  }
  if (value >= MIN_VALID_UNIX_MS && value <= MAX_VALID_UNIX_MS) {
    return 'MILLISECONDS';
  }
  if (value >= MIN_VALID_UNIX_SEC && value <= MAX_VALID_UNIX_SEC) {
    return 'SECONDS';
  }
  return 'INVALID';
}

/**
 * Validates a MetaRPC tick timestamp (documented as Unix epoch milliseconds).
 * Refuses Unix-second values silently masquerading as milliseconds, future timestamps
 * outside clock-skew tolerance, and non-finite/zero values.
 */
export function normalizeMetaRpcTickTimeMs(
  rawTime: number,
  nowMs = Date.now(),
  maxFutureSkewMs = 5_000,
): NormalizedTimestampResult {
  const unit = detectEpochUnit(rawTime);
  if (unit !== 'MILLISECONDS') {
    return {
      ok: false,
      source: 'INVALID',
      reason:
        unit === 'SECONDS'
          ? 'Tick timestamp appears to be in Unix seconds rather than milliseconds.'
          : 'Tick timestamp is invalid or out of range.',
    };
  }
  const utcMs = Math.trunc(rawTime);
  if (utcMs > nowMs + maxFutureSkewMs) {
    return {
      ok: false,
      source: 'INVALID',
      reason: `Tick timestamp is in the future by ${utcMs - nowMs}ms (max skew ${maxFutureSkewMs}ms).`,
    };
  }
  return {
    ok: true,
    utcMs,
    utcSec: Math.floor(utcMs / 1000),
    source: 'EXPLICIT_UTC',
  };
}

/**
 * Normalizes a server-local vs explicit UTC Unix-second timestamp safely.
 *
 * DST Safety Guarantee:
 *  - Always prefers explicit UTC fields (`timeUtc`, `openTimeUtc`, `closeTimeUtc`, `serverTimeUtc`).
 *  - NEVER blindly applies the broker's current `utcServerShiftMinutes` to historical
 *    data that may cross a DST transition. Offset derivation is permitted ONLY when
 *    the caller supplies `verifiedOffsetWindow` confirming the timestamp sits within
 *    a non-DST-ambiguous reference window (e.g. live session check).
 */
export function normalizeMetaRpcUtcSec(input: {
  explicitUtcSec?: number;
  serverLocalSec?: number;
  utcServerShiftMinutes?: number;
  verifiedOffsetWindow?: {
    referenceServerTimeSec: number;
    maxAgeSeconds: number;
  };
}): NormalizedTimestampResult {
  if (input.explicitUtcSec !== undefined) {
    const unit = detectEpochUnit(input.explicitUtcSec);
    if (unit === 'SECONDS') {
      const utcSec = Math.trunc(input.explicitUtcSec);
      return { ok: true, utcSec, utcMs: utcSec * 1000, source: 'EXPLICIT_UTC' };
    }
    return {
      ok: false,
      source: 'INVALID',
      reason: 'Explicit UTC timestamp must be finite Unix epoch seconds.',
    };
  }

  if (input.serverLocalSec === undefined) {
    return {
      ok: false,
      source: 'INVALID',
      reason: 'Neither explicit UTC nor server-local timestamp was provided.',
    };
  }

  const localUnit = detectEpochUnit(input.serverLocalSec);
  if (localUnit !== 'SECONDS') {
    return {
      ok: false,
      source: 'INVALID',
      reason: 'Server-local timestamp must be finite Unix epoch seconds.',
    };
  }

  if (
    input.utcServerShiftMinutes === undefined ||
    !Number.isFinite(input.utcServerShiftMinutes) ||
    Math.abs(input.utcServerShiftMinutes) > 14 * 60
  ) {
    return {
      ok: false,
      source: 'UNSUPPORTED_DST_AMBIGUOUS',
      reason:
        'Explicit UTC timestamp is absent and broker UTC offset is unavailable or invalid; refusing to fabricate UTC time.',
    };
  }

  if (!input.verifiedOffsetWindow) {
    return {
      ok: false,
      source: 'UNSUPPORTED_DST_AMBIGUOUS',
      reason:
        'Explicit UTC timestamp is absent; refusing to apply current broker UTC shift to historical data that may cross DST.',
    };
  }

  const delta = Math.abs(
    input.verifiedOffsetWindow.referenceServerTimeSec - input.serverLocalSec,
  );
  if (delta > input.verifiedOffsetWindow.maxAgeSeconds) {
    return {
      ok: false,
      source: 'UNSUPPORTED_DST_AMBIGUOUS',
      reason: `Historical timestamp is ${delta}s away from current broker reference (max safe window ${input.verifiedOffsetWindow.maxAgeSeconds}s); refusing DST-unsafe offset subtraction.`,
    };
  }

  const utcSec = Math.trunc(input.serverLocalSec - input.utcServerShiftMinutes * 60);
  return {
    ok: true,
    utcSec,
    utcMs: utcSec * 1000,
    source: 'VERIFIED_OFFSET_DERIVED',
  };
}
