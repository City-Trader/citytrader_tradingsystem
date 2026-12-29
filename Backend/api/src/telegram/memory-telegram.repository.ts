import { TelegramSyncStatus } from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  TelegramAccountRecord,
  TelegramChallengeRecord,
  TelegramRepository,
} from './telegram-repository.interface';

@Injectable()
export class MemoryTelegramRepository implements TelegramRepository {
  private readonly byUserId = new Map<string, TelegramAccountRecord>();
  private readonly byTgUserId = new Map<string, string>();
  private readonly challengesByHash = new Map<string, TelegramChallengeRecord>();
  private readonly receipts = new Set<string>();

  public async getByUserId(userId: string): Promise<TelegramAccountRecord | null> {
    const r = this.byUserId.get(userId);
    return r ? { ...r } : null;
  }

  public async getByTelegramUserId(telegramUserId: string): Promise<TelegramAccountRecord | null> {
    const uid = this.byTgUserId.get(telegramUserId);
    return uid ? this.getByUserId(uid) : null;
  }

  public async createChallenge(userId: string, secretHash: string, expiresAt: Date): Promise<TelegramChallengeRecord> {
    const rec: TelegramChallengeRecord = {
      id: randomUUID(),
      userId,
      secretHash,
      expiresAt: expiresAt.toISOString(),
      consumedAt: null,
      revokedAt: null,
    };
    this.challengesByHash.set(secretHash, rec);
    return { ...rec };
  }

  public async revokePendingChallengesForUser(userId: string): Promise<void> {
    const now = new Date().toISOString();
    for (const c of this.challengesByHash.values()) {
      if (c.userId === userId && !c.consumedAt && !c.revokedAt) {
        c.revokedAt = now;
      }
    }
  }

  public async consumeChallengeAtomically(
    secretHash: string,
  ): Promise<{ ok: true; challenge: TelegramChallengeRecord } | { ok: false; reason: 'NOT_FOUND' | 'EXPIRED' | 'CONSUMED' | 'REVOKED' }> {
    const c = this.challengesByHash.get(secretHash);
    if (!c) return { ok: false, reason: 'NOT_FOUND' };
    if (c.revokedAt) return { ok: false, reason: 'REVOKED' };
    if (c.consumedAt) return { ok: false, reason: 'CONSUMED' };
    if (new Date(c.expiresAt).getTime() <= Date.now()) return { ok: false, reason: 'EXPIRED' };
    c.consumedAt = new Date().toISOString();
    return { ok: true, challenge: { ...c } };
  }

  public async linkAccount(input: {
    userId: string;
    telegramUserId: string;
    chatId: string;
    username: string | null;
    firstName: string | null;
  }): Promise<TelegramAccountRecord> {
    const rec: TelegramAccountRecord = {
      userId: input.userId,
      telegramUserId: input.telegramUserId,
      chatId: input.chatId,
      username: input.username,
      firstName: input.firstName,
      verifiedAt: new Date().toISOString(),
      isActive: true,
      notifySignals: true,
      notifyNews30m: true,
      notifyNews5m: true,
      notifyNewsRelease: true,
      vipGroupAuthorized: false,
      syncStatus: TelegramSyncStatus.PENDING,
      vipJoinedAt: null,
      lastSyncAt: new Date().toISOString(),
      lastError: null,
    };
    this.byUserId.set(input.userId, rec);
    this.byTgUserId.set(input.telegramUserId, input.userId);
    return { ...rec };
  }

  public async unlinkAccount(userId: string): Promise<TelegramAccountRecord | null> {
    const cur = this.byUserId.get(userId);
    if (!cur) return null;
    if (cur.telegramUserId) this.byTgUserId.delete(cur.telegramUserId);
    cur.telegramUserId = null;
    cur.chatId = null;
    cur.username = null;
    cur.firstName = null;
    cur.isActive = false;
    cur.verifiedAt = null;
    cur.vipGroupAuthorized = false;
    cur.syncStatus = TelegramSyncStatus.NOT_LINKED;
    cur.lastSyncAt = new Date().toISOString();
    return { ...cur };
  }

  public async updateSyncState(
    userId: string,
    patch: {
      syncStatus: TelegramSyncStatus;
      vipGroupAuthorized?: boolean;
      vipJoinedAt?: Date | null;
      lastError?: string | null;
    },
  ): Promise<TelegramAccountRecord | null> {
    const cur = this.byUserId.get(userId);
    if (!cur) return null;
    cur.syncStatus = patch.syncStatus;
    if (patch.vipGroupAuthorized !== undefined) cur.vipGroupAuthorized = patch.vipGroupAuthorized;
    if (patch.vipJoinedAt !== undefined) cur.vipJoinedAt = patch.vipJoinedAt ? patch.vipJoinedAt.toISOString() : null;
    if (patch.lastError !== undefined) cur.lastError = patch.lastError;
    cur.lastSyncAt = new Date().toISOString();
    return { ...cur };
  }

  public async recordUpdateReceiptIfNew(updateId: bigint): Promise<boolean> {
    const key = updateId.toString();
    if (this.receipts.has(key)) return false;
    this.receipts.add(key);
    return true;
  }
}
