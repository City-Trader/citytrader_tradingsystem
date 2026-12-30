import { TelegramSyncStatus } from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  TelegramAccountRecord,
  TelegramChallengeRecord,
  TelegramRepository,
} from './telegram-repository.interface';

function toRecord(row: {
  userId: string;
  telegramUserId: bigint | null;
  chatId: bigint | null;
  username: string | null;
  firstName: string | null;
  verifiedAt: Date | null;
  isActive: boolean;
  notifySignals: boolean;
  notifyNews30m: boolean;
  notifyNews5m: boolean;
  notifyNewsRelease: boolean;
  vipGroupAuthorized: boolean;
  syncStatus: string;
  vipJoinedAt: Date | null;
  lastSyncAt: Date | null;
  lastError: string | null;
}): TelegramAccountRecord {
  return {
    userId: row.userId,
    telegramUserId: row.telegramUserId ? row.telegramUserId.toString() : null,
    chatId: row.chatId ? row.chatId.toString() : null,
    username: row.username,
    firstName: row.firstName,
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    isActive: row.isActive,
    notifySignals: row.notifySignals,
    notifyNews30m: row.notifyNews30m,
    notifyNews5m: row.notifyNews5m,
    notifyNewsRelease: row.notifyNewsRelease,
    vipGroupAuthorized: row.vipGroupAuthorized,
    syncStatus: row.syncStatus as TelegramSyncStatus,
    vipJoinedAt: row.vipJoinedAt ? row.vipJoinedAt.toISOString() : null,
    lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
    lastError: row.lastError,
  };
}

@Injectable()
export class PrismaTelegramRepository implements TelegramRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async getByUserId(userId: string): Promise<TelegramAccountRecord | null> {
    const row = await this.prisma.telegramAccount.findUnique({ where: { userId } });
    return row ? toRecord(row) : null;
  }

  public async getByTelegramUserId(telegramUserId: string): Promise<TelegramAccountRecord | null> {
    const row = await this.prisma.telegramAccount.findUnique({
      where: { telegramUserId: BigInt(telegramUserId) },
    });
    return row ? toRecord(row) : null;
  }

  public async createChallenge(userId: string, secretHash: string, expiresAt: Date): Promise<TelegramChallengeRecord> {
    const row = await this.prisma.telegramLinkChallenge.create({
      data: { userId, secretHash, expiresAt },
    });
    return {
      id: row.id,
      userId: row.userId,
      secretHash: row.secretHash,
      expiresAt: row.expiresAt.toISOString(),
      consumedAt: null,
      revokedAt: null,
    };
  }

  public async revokePendingChallengesForUser(userId: string): Promise<void> {
    await this.prisma.telegramLinkChallenge.updateMany({
      where: { userId, consumedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  public async consumeChallengeAtomically(
    secretHash: string,
    telegramUserId: string,
  ): Promise<{ ok: true; challenge: TelegramChallengeRecord } | { ok: false; reason: 'NOT_FOUND' | 'EXPIRED' | 'CONSUMED' | 'REVOKED' }> {
    const existing = await this.prisma.telegramLinkChallenge.findUnique({ where: { secretHash } });
    if (!existing) return { ok: false, reason: 'NOT_FOUND' };
    if (existing.revokedAt) return { ok: false, reason: 'REVOKED' };
    if (existing.consumedAt) return { ok: false, reason: 'CONSUMED' };
    const now = new Date();
    if (existing.expiresAt <= now) return { ok: false, reason: 'EXPIRED' };

    const updated = await this.prisma.telegramLinkChallenge.updateMany({
      where: { id: existing.id, consumedAt: null, revokedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now, telegramUserId: BigInt(telegramUserId) },
    });
    if (updated.count === 0) return { ok: false, reason: 'CONSUMED' };
    return {
      ok: true,
      challenge: {
        id: existing.id,
        userId: existing.userId,
        secretHash: existing.secretHash,
        expiresAt: existing.expiresAt.toISOString(),
        consumedAt: now.toISOString(),
        revokedAt: null,
      },
    };
  }

  public async linkAccount(input: {
    userId: string;
    telegramUserId: string;
    chatId: string;
    username: string | null;
    firstName: string | null;
  }): Promise<TelegramAccountRecord> {
    const now = new Date();
    const row = await this.prisma.telegramAccount.upsert({
      where: { userId: input.userId },
      update: {
        telegramUserId: BigInt(input.telegramUserId),
        chatId: BigInt(input.chatId),
        username: input.username,
        firstName: input.firstName,
        verifiedAt: now,
        isActive: true,
        syncStatus: TelegramSyncStatus.PENDING,
        lastSyncAt: now,
        lastError: null,
      },
      create: {
        userId: input.userId,
        telegramUserId: BigInt(input.telegramUserId),
        chatId: BigInt(input.chatId),
        username: input.username,
        firstName: input.firstName,
        verifiedAt: now,
        isActive: true,
        syncStatus: TelegramSyncStatus.PENDING,
        lastSyncAt: now,
      },
    });
    return toRecord(row);
  }

  public async unlinkAccount(userId: string): Promise<TelegramAccountRecord | null> {
    const existing = await this.prisma.telegramAccount.findUnique({ where: { userId } });
    if (!existing) return null;
    const row = await this.prisma.telegramAccount.update({
      where: { userId },
      data: {
        telegramUserId: null,
        chatId: null,
        username: null,
        firstName: null,
        verifiedAt: null,
        isActive: false,
        vipGroupAuthorized: false,
        syncStatus: TelegramSyncStatus.NOT_LINKED,
        lastSyncAt: new Date(),
      },
    });
    return toRecord(row);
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
    const existing = await this.prisma.telegramAccount.findUnique({ where: { userId } });
    if (!existing) return null;
    const row = await this.prisma.telegramAccount.update({
      where: { userId },
      data: {
        syncStatus: patch.syncStatus,
        ...(patch.vipGroupAuthorized !== undefined ? { vipGroupAuthorized: patch.vipGroupAuthorized } : {}),
        ...(patch.vipJoinedAt !== undefined ? { vipJoinedAt: patch.vipJoinedAt } : {}),
        ...(patch.lastError !== undefined ? { lastError: patch.lastError } : {}),
        lastSyncAt: new Date(),
      },
    });
    return toRecord(row);
  }

  public async recordUpdateReceiptIfNew(
    updateId: bigint,
    chatId: bigint | null,
    command: string | null,
  ): Promise<boolean> {
    try {
      await this.prisma.telegramUpdateReceipt.create({
        data: { updateId, chatId, command },
      });
      return true;
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        return false;
      }
      throw err;
    }
  }
}
