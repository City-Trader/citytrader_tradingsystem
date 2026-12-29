import { TelegramSyncStatus } from '@bui-help/shared-types';

export const TELEGRAM_REPOSITORY = Symbol('TELEGRAM_REPOSITORY');

export interface TelegramAccountRecord {
  userId: string;
  telegramUserId: string | null;
  chatId: string | null;
  username: string | null;
  firstName: string | null;
  verifiedAt: string | null;
  isActive: boolean;
  notifySignals: boolean;
  notifyNews30m: boolean;
  notifyNews5m: boolean;
  notifyNewsRelease: boolean;
  vipGroupAuthorized: boolean;
  syncStatus: TelegramSyncStatus;
  vipJoinedAt: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
}

export interface TelegramChallengeRecord {
  id: string;
  userId: string;
  secretHash: string;
  expiresAt: string;
  consumedAt: string | null;
  revokedAt: string | null;
}

export interface TelegramRepository {
  getByUserId(userId: string): Promise<TelegramAccountRecord | null>;
  getByTelegramUserId(telegramUserId: string): Promise<TelegramAccountRecord | null>;
  createChallenge(userId: string, secretHash: string, expiresAt: Date): Promise<TelegramChallengeRecord>;
  revokePendingChallengesForUser(userId: string): Promise<void>;
  consumeChallengeAtomically(
    secretHash: string,
    telegramUserId: string,
  ): Promise<{ ok: true; challenge: TelegramChallengeRecord } | { ok: false; reason: 'NOT_FOUND' | 'EXPIRED' | 'CONSUMED' | 'REVOKED' }>;
  linkAccount(input: {
    userId: string;
    telegramUserId: string;
    chatId: string;
    username: string | null;
    firstName: string | null;
  }): Promise<TelegramAccountRecord>;
  unlinkAccount(userId: string): Promise<TelegramAccountRecord | null>;
  updateSyncState(
    userId: string,
    patch: {
      syncStatus: TelegramSyncStatus;
      vipGroupAuthorized?: boolean;
      vipJoinedAt?: Date | null;
      lastError?: string | null;
    },
  ): Promise<TelegramAccountRecord | null>;
  recordUpdateReceiptIfNew(updateId: bigint, chatId: bigint | null, command: string | null): Promise<boolean>;
}
