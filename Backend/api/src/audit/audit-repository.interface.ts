import { AuditActionType, AuditOutcome } from '@bui-help/shared-types';

export const AUDIT_REPOSITORY = Symbol('AUDIT_REPOSITORY');

export interface AuditLogInput {
  actorUserId?: string | null;
  actorRole?: string | null;
  action: AuditActionType | string;
  resourceType: string;
  resourceId?: string | null;
  targetUserId?: string | null;
  outcome: AuditOutcome;
  correlationId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AuditLogRecord {
  id: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  targetUserId: string | null;
  outcome: AuditOutcome;
  correlationId: string;
  ipAddress: string | null;
  userAgent: string | null;
  metadataRedactedJson: Record<string, unknown> | null;
  createdAt: string;
}

export interface AuditQueryParams {
  page: number;
  limit: number;
  action?: string;
  actorUserId?: string;
  targetUserId?: string;
  resourceType?: string;
  outcome?: AuditOutcome;
  from?: Date;
  to?: Date;
}

export interface AuditRepository {
  create(input: AuditLogInput): Promise<void>;
  findMany(params: AuditQueryParams): Promise<{ items: AuditLogRecord[]; total: number }>;
}

const SENSITIVE_KEY_PATTERN =
  /pass(word)?|investor[-_]?pass(word)?|master[-_]?pass(word)?|mt5[-_]?pass(word)?|token|secret|cookie|authorization|otp|code|hash|credential|api[-_]?key|mrpc[-_]?api[-_]?key|terminal[-_]?guid|signature/i;

export function redactAuditMetadata(
  input: Record<string, unknown> | undefined,
  depth = 0,
): Record<string, unknown> | null {
  if (!input || depth > 5) {
    return null;
  }
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      output[key] = '[REDACTED]';
      continue;
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      output[key] = redactAuditMetadata(value as Record<string, unknown>, depth + 1);
    } else if (Array.isArray(value)) {
      output[key] = value.map((item) =>
        item && typeof item === 'object' && !Array.isArray(item)
          ? redactAuditMetadata(item as Record<string, unknown>, depth + 1)
          : item,
      );
    } else if (typeof value === 'bigint') {
      output[key] = value.toString();
    } else {
      output[key] = value;
    }
  }
  return output;
}
