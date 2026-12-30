/**
 * Decimal-safe financial and timestamp formatting utilities.
 * Never converts 64-bit MT5 ticket IDs with Number(ticket).
 * Never silently mixes USD and USC currencies.
 * Missing or invalid values return "N/A" rather than fabricated numbers.
 */

export type SupportedAccountCurrency = 'USD' | 'USC' | (string & {});

const DECIMAL_RE = /^([+-])?(\d+)(?:\.(\d+))?$/;

export interface ParsedDecimal {
  negative: boolean;
  intPart: string;
  fracPart: string;
  isZero: boolean;
}

export function parseDecimalString(value: string | null | undefined): ParsedDecimal | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim().replaceAll(',', '');
  if (!trimmed) return null;
  const match = DECIMAL_RE.exec(trimmed);
  if (!match) return null;

  const sign = match[1] ?? '';
  const rawInt = match[2].replace(/^0+(?=\d)/, '') || '0';
  const rawFrac = match[3] ?? '';
  const isZero = /^0+$/.test(rawInt) && (rawFrac === '' || /^0+$/.test(rawFrac));
  return {
    negative: sign === '-' && !isZero,
    intPart: rawInt,
    fracPart: rawFrac,
    isZero,
  };
}

function addGrouping(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function roundDecimalParts(
  intPart: string,
  fracPart: string,
  fractionDigits: number,
): { intPart: string; fracPart: string } {
  if (fractionDigits <= 0) {
    const roundUp = fracPart.length > 0 && fracPart[0] >= '5';
    const nextInt = roundUp ? (BigInt(intPart) + BigInt(1)).toString() : intPart;
    return { intPart: nextInt, fracPart: '' };
  }
  if (fracPart.length <= fractionDigits) {
    return { intPart, fracPart: fracPart.padEnd(fractionDigits, '0') };
  }
  const kept = fracPart.slice(0, fractionDigits);
  const nextDigit = fracPart[fractionDigits];
  if (nextDigit < '5') {
    return { intPart, fracPart: kept };
  }
  const scaled = BigInt(intPart + kept) + BigInt(1);
  const padded = scaled.toString().padStart(fractionDigits + 1, '0');
  return {
    intPart: padded.slice(0, padded.length - fractionDigits),
    fracPart: padded.slice(padded.length - fractionDigits),
  };
}

export function formatDecimalString(
  value: string | null | undefined,
  options: { fractionDigits?: number; preserveAllDigits?: boolean } = {},
): string {
  const parsed = parseDecimalString(value);
  if (!parsed) return 'N/A';

  const { fractionDigits, preserveAllDigits = false } = options;
  let intPart = parsed.intPart;
  let fracPart = parsed.fracPart;

  if (!preserveAllDigits && typeof fractionDigits === 'number') {
    const rounded = roundDecimalParts(intPart, fracPart, fractionDigits);
    intPart = rounded.intPart;
    fracPart = rounded.fracPart;
  }

  const isZeroAfterRound =
    /^0+$/.test(intPart) && (fracPart === '' || /^0+$/.test(fracPart));
  const prefix = parsed.negative && !isZeroAfterRound ? '−' : '';
  const body = fracPart.length > 0 ? `${addGrouping(intPart)}.${fracPart}` : addGrouping(intPart);
  return `${prefix}${body}`;
}

export function getDecimalSign(value: string | null | undefined): 'up' | 'down' | 'flat' {
  const parsed = parseDecimalString(value);
  if (!parsed || parsed.isZero) return 'flat';
  return parsed.negative ? 'down' : 'up';
}

export function formatCurrency(
  value: string | null | undefined,
  currency: SupportedAccountCurrency,
  options: { signed?: boolean; fractionDigits?: number } = {},
): string {
  const parsed = parseDecimalString(value);
  if (!parsed) return 'N/A';

  const digits = options.fractionDigits ?? 2;
  const rounded = roundDecimalParts(parsed.intPart, parsed.fracPart, digits);
  const isZero =
    /^0+$/.test(rounded.intPart) && (rounded.fracPart === '' || /^0+$/.test(rounded.fracPart));
  const formattedAbs =
    rounded.fracPart.length > 0
      ? `${addGrouping(rounded.intPart)}.${rounded.fracPart}`
      : addGrouping(rounded.intPart);

  const signPrefix =
    parsed.negative && !isZero ? '−' : options.signed && !isZero ? '+' : '';

  if (currency === 'USD') {
    return `${signPrefix}$${formattedAbs}`;
  }
  // Keep USC (cents) and any other currency strictly distinct from USD.
  return `${signPrefix}${formattedAbs} ${currency}`;
}

export function formatPrice(
  value: string | number | null | undefined,
  digits = 2,
): string {
  if (value === null || value === undefined) return 'N/A';
  const asString = typeof value === 'number' ? (Number.isFinite(value) ? value.toFixed(digits) : '') : value;
  return formatDecimalString(asString, { fractionDigits: digits });
}

export function formatPercent(
  value: string | null | undefined,
  options: { fractionDigits?: number; signed?: boolean } = {},
): string {
  const parsed = parseDecimalString(value);
  if (!parsed) return 'N/A';
  const digits = options.fractionDigits ?? 2;
  const rounded = roundDecimalParts(parsed.intPart, parsed.fracPart, digits);
  const isZero =
    /^0+$/.test(rounded.intPart) && (rounded.fracPart === '' || /^0+$/.test(rounded.fracPart));
  const absText =
    rounded.fracPart.length > 0
      ? `${addGrouping(rounded.intPart)}.${rounded.fracPart}`
      : addGrouping(rounded.intPart);
  const signPrefix =
    parsed.negative && !isZero ? '−' : options.signed && !isZero ? '+' : '';
  return `${signPrefix}${absText}%`;
}

export function formatRMultiple(value: string | null | undefined): string {
  const formatted = formatDecimalString(value, { fractionDigits: 2 });
  return formatted === 'N/A' ? 'N/A' : `${formatted}R`;
}

export function formatLotSize(value: string | null | undefined, digits = 2): string {
  return formatDecimalString(value, { fractionDigits: digits });
}

/**
 * MT5 ticket IDs are 64-bit integers serialized as strings.
 * Always keep them as strings — never coerce with Number(ticket).
 */
export function formatTicketId(ticket: string | null | undefined): string {
  if (ticket === null || ticket === undefined) return 'N/A';
  const trimmed = String(ticket).trim();
  return trimmed.length > 0 ? trimmed : 'N/A';
}

/**
 * Masks an MT5 account login ID so full broker logins are not exposed in screenshots or lists.
 * Example: "500123456" -> "•••••3456", "1234" -> "••34".
 */
export function maskAccountLogin(login: string | null | undefined): string {
  if (!login) return 'N/A';
  const trimmed = login.trim();
  if (!trimmed) return 'N/A';
  if (trimmed.length <= 2) return '•'.repeat(trimmed.length);
  const visibleCount = trimmed.length <= 5 ? 2 : 4;
  return `${'•'.repeat(Math.min(trimmed.length - visibleCount, 6))}${trimmed.slice(-visibleCount)}`;
}

/**
 * Exact BigInt fixed-point subtraction (a - b) on decimal strings.
 * Preserves financial precision without floating-point rounding drift.
 * Returns null if either input is missing or not a valid decimal string.
 */
export function subtractDecimalStrings(
  a: string | null | undefined,
  b: string | null | undefined,
): string | null {
  const pa = parseDecimalString(a);
  const pb = parseDecimalString(b);
  if (!pa || !pb) return null;

  const scale = Math.max(pa.fracPart.length, pb.fracPart.length);
  const toScaled = (p: ParsedDecimal): bigint => {
    const mag = BigInt(p.intPart + p.fracPart.padEnd(scale, '0'));
    return p.negative ? -mag : mag;
  };

  const diff = toScaled(pa) - toScaled(pb);
  if (diff === BigInt(0)) return scale > 0 ? `0.${'0'.repeat(scale)}` : '0';
  const neg = diff < BigInt(0);
  const absStr = (neg ? -diff : diff).toString();
  if (scale === 0) return neg ? `-${absStr}` : absStr;
  const padded = absStr.padStart(scale + 1, '0');
  const intPart = padded.slice(0, padded.length - scale);
  const fracPart = padded.slice(padded.length - scale);
  return `${neg ? '-' : ''}${intPart}.${fracPart}`;
}

/**
 * Computes a purely visual 0..100 meter position using BigInt fixed-point scaling.
 * Returns null if any value is missing, invalid, or the range is flat (high <= low).
 */
export function computeRangePercent(
  current: string | null | undefined,
  low: string | null | undefined,
  high: string | null | undefined,
): number | null {
  const c = parseDecimalString(current);
  const l = parseDecimalString(low);
  const h = parseDecimalString(high);
  if (!c || !l || !h) return null;

  const scale = Math.max(c.fracPart.length, l.fracPart.length, h.fracPart.length);
  const toScaledBigInt = (d: ParsedDecimal): bigint => {
    const magnitude = BigInt(d.intPart + d.fracPart.padEnd(scale, '0'));
    return d.negative ? -magnitude : magnitude;
  };

  const cVal = toScaledBigInt(c);
  const lVal = toScaledBigInt(l);
  const hVal = toScaledBigInt(h);
  const span = hVal - lVal;
  if (span <= BigInt(0)) return null;

  const basisPoints = ((cVal - lVal) * BigInt(10000)) / span;
  const clamped =
    basisPoints < BigInt(0)
      ? BigInt(0)
      : basisPoints > BigInt(10000)
        ? BigInt(10000)
        : basisPoints;
  return Number(clamped) / 100;
}

export function formatUtcDateTime(
  isoOrMs: string | number | null | undefined,
  options: { includeSeconds?: boolean; includeDate?: boolean } = {},
): string {
  if (isoOrMs === null || isoOrMs === undefined || isoOrMs === '') return 'N/A';
  const date = new Date(isoOrMs);
  if (Number.isNaN(date.getTime())) return 'N/A';

  const { includeSeconds = false, includeDate = true } = options;
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    ...(includeDate ? { day: '2-digit', month: 'short', year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' } : {}),
    hour12: false,
  });
  return `${formatter.format(date)} UTC`;
}

export function formatLocalDateTime(
  isoOrMs: string | number | null | undefined,
  timeZone?: string,
): string {
  if (isoOrMs === null || isoOrMs === undefined || isoOrMs === '') return 'N/A';
  const date = new Date(isoOrMs);
  if (Number.isNaN(date.getTime())) return 'N/A';

  const formatter = new Intl.DateTimeFormat('en-GB', {
    ...(timeZone ? { timeZone } : {}),
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return formatter.format(date);
}

export function formatAgeMs(ageMs: number | null | undefined): string {
  if (ageMs === null || ageMs === undefined || !Number.isFinite(ageMs) || ageMs < 0) {
    return 'N/A';
  }
  if (ageMs < 1000) return `${Math.round(ageMs)} ms`;
  const seconds = Math.floor(ageMs / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

/**
 * Neutralizes CSV spreadsheet formula injection (=, +, -, @, tab, CR) and quotes cell safely.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) || /^\s+[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function getUserInitials(fullName: string | null | undefined, email?: string | null): string {
  const source = fullName?.trim() || email?.trim() || '';
  if (!source) return 'CT';
  const parts = source.split(/[\s.@_-]+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}
