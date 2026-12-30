import {
  IBVerificationMethod,
  IBVerificationStatus,
  RoleName,
  UserStatus,
} from './enums';

export type Permission =
  | 'market:basic:read'
  | 'market:member:read'
  | 'ib:submit'
  | 'ib:read:own'
  | 'ib:review'
  | 'key-levels:read'
  | 'signals:read'
  | 'signals:history:read'
  | 'risk:estimate'
  | 'accounts:read:own'
  | 'accounts:manage:own'
  | 'ea:connect:own'
  | 'ea:disconnect:own'
  | 'trading:preview:own'
  | 'trading:execute:demo'
  | 'trading:execute:ea-demo'
  | 'trading:risk:manage:own'
  | 'trading:admin'
  | 'calendar:read'
  | 'calendar:admin'
  | 'notifications:read'
  | 'notifications:manage-own'
  | 'telegram:link'
  | 'membership:read-own'
  | 'membership:admin'
  | 'journal:read-own'
  | 'journal:write-own'
  | 'analytics:read-own'
  | 'jobs:admin'
  | 'strategies:read'
  | 'strategies:manage'
  | 'strategies:activate'
  | 'users:read'
  | 'users:manage'
  | 'audit:read'
  | 'roles:manage';

export interface EntitlementsDto {
  emailVerified: boolean;
  /** @deprecated Legacy IB status retained for backward compatibility; no longer gates access. */
  ibStatus: IBVerificationStatus | 'NONE';
  vipMember?: boolean;
  entitlements: {
    basicChartAccess: boolean;
    memberChartAccess: boolean;
    customSignals: boolean;
    riskCalculator: boolean;
    telegramVip: boolean;
    /** Always false. IB verification and Telegram never authorize MT5 trading. */
    tradeExecution: false;
  };
  featureAvailability: {
    marketChartMvp: true;
    ibVerification: true;
    signalEngine: true;
    riskCalculator: true;
    economicCalendar: boolean;
    newsAlerts: boolean;
    notifications: boolean;
    telegramBot: boolean;
    vipMembership: boolean;
    tradingJournal: boolean;
    tradingAnalytics: boolean;
    brokerHistoryImport: boolean;
    telegramVip: boolean;
    mt5Trading: false;
  };
  featureStates?: {
    marketData: 'AVAILABLE' | 'MOCK_ONLY' | 'NOT_CONFIGURED' | 'DISABLED' | 'BLOCKED' | 'UNAVAILABLE' | 'CONFIGURED' | 'DEGRADED';
    keyLevels: 'AVAILABLE' | 'MOCK_ONLY' | 'NOT_CONFIGURED' | 'DISABLED' | 'BLOCKED' | 'UNAVAILABLE' | 'CONFIGURED' | 'DEGRADED';
    indicators: 'AVAILABLE' | 'MOCK_ONLY' | 'NOT_CONFIGURED' | 'DISABLED' | 'BLOCKED' | 'UNAVAILABLE' | 'CONFIGURED' | 'DEGRADED';
    signalEngine: 'AVAILABLE' | 'MOCK_ONLY' | 'NOT_CONFIGURED' | 'DISABLED' | 'BLOCKED' | 'UNAVAILABLE' | 'CONFIGURED' | 'DEGRADED';
    productionStrategies: 'AVAILABLE' | 'MOCK_ONLY' | 'NOT_CONFIGURED' | 'DISABLED' | 'BLOCKED' | 'UNAVAILABLE' | 'CONFIGURED' | 'DEGRADED';
    riskCalculator: 'AVAILABLE' | 'MOCK_ONLY' | 'NOT_CONFIGURED' | 'DISABLED' | 'BLOCKED' | 'UNAVAILABLE' | 'CONFIGURED' | 'DEGRADED';
    mt5Trading: 'AVAILABLE' | 'MOCK_ONLY' | 'NOT_CONFIGURED' | 'DISABLED' | 'BLOCKED' | 'UNAVAILABLE' | 'CONFIGURED' | 'DEGRADED';
    economicCalendar?: 'AVAILABLE' | 'MOCK_ONLY' | 'CONFIGURED' | 'DEGRADED' | 'UNAVAILABLE';
    newsAlerts?: 'AVAILABLE' | 'MOCK_ONLY' | 'CONFIGURED' | 'DEGRADED' | 'UNAVAILABLE';
    notifications?: 'AVAILABLE' | 'MOCK_ONLY' | 'CONFIGURED' | 'DEGRADED' | 'UNAVAILABLE';
    telegramBot?: 'AVAILABLE' | 'MOCK_ONLY' | 'CONFIGURED' | 'DEGRADED' | 'UNAVAILABLE';
    vipMembership?: 'AVAILABLE' | 'MOCK_ONLY' | 'CONFIGURED' | 'DEGRADED' | 'UNAVAILABLE';
    tradingJournal?: 'AVAILABLE' | 'MOCK_ONLY' | 'CONFIGURED' | 'DEGRADED' | 'UNAVAILABLE';
    tradingAnalytics?: 'AVAILABLE' | 'MOCK_ONLY' | 'CONFIGURED' | 'DEGRADED' | 'UNAVAILABLE';
    brokerHistoryImport?: 'AVAILABLE' | 'MOCK_ONLY' | 'CONFIGURED' | 'DEGRADED' | 'UNAVAILABLE';
  };
}

export interface SafeUserDto {
  id: string;
  email: string;
  fullName: string | null;
  status: UserStatus;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  timezone: string;
  preferredLocale: string;
  roles: RoleName[];
  permissions: Permission[];
  ibStatus: IBVerificationStatus | 'NONE';
  entitlements: EntitlementsDto['entitlements'];
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionSummaryDto {
  id: string;
  familyId: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  isCurrent: boolean;
}

export interface IBVerificationReviewDto {
  id: string;
  fromStatus: IBVerificationStatus;
  toStatus: IBVerificationStatus;
  decision: string;
  reviewerId: string | null;
  reason: string | null;
  evidenceReference: string | null;
  notes: string | null;
  createdAt: string;
}

export interface IBVerificationDto {
  id: string;
  userId?: string;
  mt5AccountId: string;
  brokerServer: string;
  email: string;
  status: IBVerificationStatus;
  verificationMethod: IBVerificationMethod;
  providerReference: string | null;
  evidenceReference: string | null;
  evidenceNotes: string | null;
  rejectionReason: string | null;
  revocationReason: string | null;
  reviewedById: string | null;
  submittedAt: string;
  verifiedAt: string | null;
  revokedAt: string | null;
  updatedAt: string;
  isSimulated?: boolean;
  reviews?: IBVerificationReviewDto[];
}

export type AuditActionType =
  | 'USER_REGISTERED'
  | 'EMAIL_VERIFICATION_SUCCEEDED'
  | 'EMAIL_VERIFICATION_FAILED'
  | 'EMAIL_VERIFICATION_RESENT'
  | 'LOGIN_SUCCEEDED'
  | 'LOGIN_FAILED'
  | 'LOGOUT'
  | 'LOGOUT_ALL'
  | 'TOKEN_REFRESHED'
  | 'REFRESH_TOKEN_REUSE_DETECTED'
  | 'SESSION_REVOKED'
  | 'PASSWORD_RESET_REQUESTED'
  | 'PASSWORD_RESET_COMPLETED'
  | 'PASSWORD_CHANGED'
  | 'PROFILE_UPDATED'
  | 'ROLE_CHANGED'
  | 'IB_VERIFICATION_SUBMITTED'
  | 'IB_VERIFICATION_APPROVED'
  | 'IB_VERIFICATION_REJECTED'
  | 'IB_VERIFICATION_REVOKED'
  | 'STRATEGY_CREATED'
  | 'STRATEGY_VERSION_CREATED'
  | 'STRATEGY_APPROVED'
  | 'STRATEGY_ACTIVATED'
  | 'STRATEGY_DISABLED'
  | 'SIGNAL_CREATED'
  | 'SIGNAL_TRANSITIONED'
  | 'BROKER_ACCOUNT_CONNECTED'
  | 'BROKER_ACCOUNT_DISCONNECTED'
  | 'BROKER_ACCOUNT_SYNCED'
  | 'BROKER_CREDENTIALS_UPDATED'
  | 'TRADE_ACTION_PREVIEWED'
  | 'TRADE_ACTION_CONFIRMED'
  | 'TRADE_ACTION_CANCELLED'
  | 'TRADE_ACTION_EXECUTED'
  | 'TRADE_ACTION_RECONCILIATION_REQUIRED'
  | 'TRADE_ACTION_BLOCKED_SAFETY'
  | 'TRADING_EMERGENCY_DISABLED'
  | 'TRADING_EMERGENCY_CLEARED'
  | 'EA_ENROLLMENT_CREATED'
  | 'EA_ENROLLMENT_COMPLETED'
  | 'EA_ENROLLMENT_REJECTED'
  | 'EA_TOKEN_REVOKED'
  | 'EA_DEMO_AUTH_CHANGED'
  | 'EA_EXECUTION_REQUESTED'
  | 'EA_EXECUTION_UPDATED'
  | 'EA_EXECUTION_RECONCILED'
  | 'EA_RISK_LIMITS_UPDATED'
  | 'CALENDAR_SYNC_COMPLETED'
  | 'CALENDAR_SYNC_FAILED'
  | 'CALENDAR_EVENT_MANUAL_UPSERT'
  | 'TELEGRAM_LINK_REQUESTED'
  | 'TELEGRAM_LINKED'
  | 'TELEGRAM_UNLINKED'
  | 'MEMBERSHIP_APPROVED'
  | 'MEMBERSHIP_REVOKED'
  | 'MEMBERSHIP_RESYNC_REQUESTED'
  | 'MEMBERSHIP_EXPIRED'
  | 'JOURNAL_IMPORT_CONFIRMED'
  | 'JOB_RETRIED'
  | 'JOB_QUEUE_PAUSED'
  | 'JOB_QUEUE_RESUMED'
  | 'ACCESS_DENIED';
