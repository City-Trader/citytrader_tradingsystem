import {
  EconomicCalendarProviderType,
  EconomicEventStatus,
  EconomicImpact,
  JournalEntrySource,
  JournalEntryStatus,
  JournalImportStatus,
  JournalTradeDirection,
  MembershipStatus,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationStatus,
  NotificationType,
  TelegramSyncStatus,
} from './enums';

export const PHASE6_ANALYTICS_VERSION = '1.0.0';

export const PHASE6_QUEUE_NAMES = [
  'calendar-sync',
  'calendar-backfill',
  'news-alerts',
  'notification-delivery',
  'telegram-delivery',
  'vip-membership-reconcile',
  'journal-import',
  'analytics-recalculate',
] as const;

export type Phase6QueueName = (typeof PHASE6_QUEUE_NAMES)[number];

export interface EconomicEventDto {
  id: string;
  provider: string;
  externalId: string;
  title: string;
  country: string;
  currency: string;
  category: string;
  impact: EconomicImpact;
  status: EconomicEventStatus;
  version: number;
  scheduledAt: string;
  actual: string | null;
  forecast: string | null;
  previous: string | null;
  revisedPrevious: string | null;
  unit: string | null;
  sourceUrl: string | null;
  sourceTimezone: string | null;
  isSimulated: boolean;
  lastSyncedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface EconomicCalendarStatusDto {
  provider: EconomicCalendarProviderType;
  isConfigured: boolean;
  isSimulated: boolean;
  healthState: 'HEALTHY' | 'STALE' | 'DEGRADED' | 'NOT_CONFIGURED';
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastErrorMessage: string | null;
  cachedEventCount: number;
  highImpactCurrencies: string[];
  disclaimer: string;
}

export interface NotificationPreferenceDto {
  enabled: boolean;
  currencies: string[];
  minimumImpact: EconomicImpact;
  reminderOffsetsMinutes: number[];
  timezone: string;
  quietHoursEnabled: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  inAppEnabled: boolean;
  telegramEnabled: boolean;
  marketingOptIn: boolean;
  updatedAt: string;
}

export interface NotificationDto {
  id: string;
  sequence: string;
  channel: NotificationChannel;
  category: NotificationCategory;
  type: NotificationType;
  title: string;
  body: string;
  payload: Record<string, unknown> | null;
  status: NotificationStatus;
  deliveryStatus: NotificationDeliveryStatus;
  providerMessageId: string | null;
  attemptCount: number;
  readAt: string | null;
  sentAt: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TelegramLinkChallengeResponseDto {
  challengeId: string;
  deepLinkUrl: string | null;
  botUsername: string | null;
  /** Returned only in non-production MOCK/TEST mode for automated local verification. */
  verificationCode?: string;
  expiresAt: string;
  deliveryMode: 'MOCK' | 'POLLING' | 'WEBHOOK';
  note: string;
}

export interface TelegramStatusDto {
  enabled: boolean;
  deliveryMode: 'MOCK' | 'POLLING' | 'WEBHOOK';
  linked: boolean;
  telegramUserId: string | null;
  username: string | null;
  firstName: string | null;
  verifiedAt: string | null;
  syncStatus: TelegramSyncStatus;
  vipGroupAuthorized: boolean;
  vipJoinedAt: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  notifySignals: boolean;
  notifyNews30m: boolean;
  notifyNews5m: boolean;
  notifyNewsRelease: boolean;
  isSimulated: boolean;
}

export interface MembershipHistoryDto {
  id: string;
  fromStatus: MembershipStatus;
  toStatus: MembershipStatus;
  actorUserId: string | null;
  reason: string | null;
  createdAt: string;
}

export interface MembershipSyncAttemptDto {
  id: string;
  action: string;
  syncStatus: TelegramSyncStatus;
  providerRef: string | null;
  errorMessage: string | null;
  attemptedAt: string;
}

export interface MembershipDto {
  id: string;
  userId: string;
  status: MembershipStatus;
  source: string;
  telegramSyncStatus: TelegramSyncStatus;
  approvedById: string | null;
  reason: string | null;
  startsAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
  history?: MembershipHistoryDto[];
  syncAttempts?: MembershipSyncAttemptDto[];
}

export interface JournalEntryDto {
  id: string;
  userId: string;
  brokerAccountId: string | null;
  source: JournalEntrySource;
  provider: string | null;
  externalTradeId: string | null;
  symbol: string | null;
  direction: JournalTradeDirection | null;
  volume: string | null;
  entryPrice: string | null;
  exitPrice: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  openedAt: string | null;
  closedAt: string | null;
  grossProfit: string | null;
  commission: string | null;
  swap: string | null;
  otherFees: string | null;
  netProfit: string | null;
  accountCurrency: string;
  initialRiskAmount: string | null;
  plannedRiskReward: string | null;
  realizedRMultiple: string | null;
  strategyId: string | null;
  entryDate: string;
  title: string;
  notes: string;
  emotion: string | null;
  mistakeCategory: string | null;
  setup: string | null;
  tags: string[];
  status: JournalEntryStatus;
  isSimulated: boolean;
  importJobId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JournalImportJobDto {
  id: string;
  userId: string;
  brokerAccountId: string | null;
  idempotencyKey: string;
  source: JournalEntrySource;
  timezone: string;
  accountCurrency: string;
  status: JournalImportStatus;
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  errorRows: number;
  importedRows: number;
  errorReport: Array<{ rowNumber: number; field?: string; message: string }>;
  confirmedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JobQueueStatusDto {
  queue: Phase6QueueName;
  driver: 'bullmq' | 'memory';
  paused: boolean;
  waiting: number;
  active: number;
  delayed: number;
  completed: number;
  failed: number;
  lastError: string | null;
}

export interface FailedJobDto {
  id: string;
  queue: Phase6QueueName;
  name: string;
  failedReason: string;
  attemptsMade: number;
  timestamp: string;
}

export interface NotificationsSyncAck {
  ok: true;
  latestSequence: string;
  unreadCount: number;
  events: NotificationDto[];
}
