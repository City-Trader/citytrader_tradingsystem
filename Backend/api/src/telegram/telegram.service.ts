import {
  AuditOutcome,
  ErrorCode,
  TelegramLinkChallengeResponseDto,
  TelegramStatusDto,
  TelegramSyncStatus,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { TELEGRAM_PROVIDER, TelegramProvider } from './telegram-providers';
import {
  TELEGRAM_REPOSITORY,
  TelegramRepository,
} from './telegram-repository.interface';

const FORBIDDEN_TRADE_COMMANDS = new Set(['/buy', '/sell', '/closeall', '/trade', '/autotrade']);
const ALLOWED_COMMANDS = new Set([
  '/start',
  '/help',
  '/link',
  '/unlink',
  '/status',
  '/news',
  '/signals',
  '/preferences',
  '/stop',
]);

function hashChallenge(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

@Injectable()
export class TelegramService {
  constructor(
    private readonly config: AppConfigService,
    @Inject(TELEGRAM_REPOSITORY) private readonly repo: TelegramRepository,
    @Inject(TELEGRAM_PROVIDER) private readonly provider: TelegramProvider,
    private readonly audit: AuditService,
  ) {}

  public async createLinkChallenge(
    principal: AuthenticatedPrincipal,
    correlationId: string,
  ): Promise<TelegramLinkChallengeResponseDto> {
    await this.repo.revokePendingChallengesForUser(principal.userId);
    const rawSecret = randomBytes(24).toString('base64url');
    const secretHash = hashChallenge(rawSecret);
    const expiresAt = new Date(Date.now() + this.config.telegramLinkTtlMin * 60_000);
    const challenge = await this.repo.createChallenge(principal.userId, secretHash, expiresAt);
    const botUsername = this.config.telegramBotUsername || null;
    const deepLinkUrl = botUsername
      ? `https://t.me/${botUsername}?start=${rawSecret}`
      : null;

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'TELEGRAM_LINK_REQUESTED',
      resourceType: 'TELEGRAM_ACCOUNT',
      resourceId: challenge.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { expiresAt: expiresAt.toISOString(), deliveryMode: this.provider.mode },
    });

    // Expose raw verification code ONLY in non-production MOCK/TEST mode.
    const exposeForLocalMock = !this.config.isProduction && this.provider.mode === 'MOCK';
    return {
      challengeId: challenge.id,
      deepLinkUrl,
      botUsername,
      ...(exposeForLocalMock ? { verificationCode: rawSecret } : {}),
      expiresAt: expiresAt.toISOString(),
      deliveryMode: this.provider.mode,
      note: 'One-time link secret expires automatically. Never share City Trader passwords via Telegram.',
    };
  }

  public async confirmLinkFromTelegram(input: {
    rawSecret: string;
    telegramUserId: string;
    chatId: string;
    username?: string | null;
    firstName?: string | null;
    correlationId?: string;
  }): Promise<TelegramStatusDto> {
    if (!/^\d+$/.test(input.telegramUserId) || !/^-?\d+$/.test(input.chatId)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Stable numeric Telegram user ID and chat ID are required.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const secretHash = hashChallenge(input.rawSecret.trim());
    const consumed = await this.repo.consumeChallengeAtomically(secretHash, input.telegramUserId);
    if (!consumed.ok) {
      if (consumed.reason === 'EXPIRED') {
        throw new AppException(
          ErrorCode.TELEGRAM_LINK_EXPIRED,
          'Telegram link challenge has expired.',
          HttpStatus.GONE,
        );
      }
      throw new AppException(
        ErrorCode.TELEGRAM_LINK_INVALID,
        'Telegram link challenge is invalid or already used.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const userId = consumed.challenge.userId;

    // Prevent one Telegram ID from silently linking to multiple City Trader users
    const existingByTg = await this.repo.getByTelegramUserId(input.telegramUserId);
    if (existingByTg && existingByTg.userId !== userId && existingByTg.isActive) {
      throw new AppException(
        ErrorCode.TELEGRAM_IDENTITY_CONFLICT,
        'This Telegram account is already linked to another City Trader account.',
        HttpStatus.CONFLICT,
      );
    }

    // Do not silently overwrite an existing active link for a different Telegram ID
    const existingByUser = await this.repo.getByUserId(userId);
    if (
      existingByUser &&
      existingByUser.isActive &&
      existingByUser.telegramUserId &&
      existingByUser.telegramUserId !== input.telegramUserId
    ) {
      throw new AppException(
        ErrorCode.TELEGRAM_IDENTITY_CONFLICT,
        'Unlink your current Telegram account before linking a different Telegram ID.',
        HttpStatus.CONFLICT,
      );
    }

    await this.repo.revokePendingChallengesForUser(userId);
    await this.repo.linkAccount({
      userId,
      telegramUserId: input.telegramUserId,
      chatId: input.chatId,
      username: input.username ?? null,
      firstName: input.firstName ?? null,
    });

    await this.audit.log({
      actorUserId: userId,
      actorRole: 'USER',
      action: 'TELEGRAM_LINKED',
      resourceType: 'TELEGRAM_ACCOUNT',
      resourceId: userId,
      targetUserId: userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: input.correlationId ?? 'telegram-link',
      metadata: { telegramUserId: input.telegramUserId, isSimulated: this.provider.isSimulated },
    });

    return this.getStatusForUser(userId);
  }

  public async unlink(
    principal: AuthenticatedPrincipal,
    correlationId: string,
  ): Promise<TelegramStatusDto> {
    await this.repo.revokePendingChallengesForUser(principal.userId);
    await this.repo.unlinkAccount(principal.userId);
    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'TELEGRAM_UNLINKED',
      resourceType: 'TELEGRAM_ACCOUNT',
      resourceId: principal.userId,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
    });
    return this.getStatusForUser(principal.userId);
  }

  public async getStatusForUser(userId: string): Promise<TelegramStatusDto> {
    const rec = await this.repo.getByUserId(userId);
    return {
      enabled: this.config.telegramEnabled || this.provider.mode === 'MOCK',
      deliveryMode: this.provider.mode,
      linked: Boolean(rec?.isActive && rec.telegramUserId),
      telegramUserId: rec?.telegramUserId ?? null,
      username: rec?.username ?? null,
      firstName: rec?.firstName ?? null,
      verifiedAt: rec?.verifiedAt ?? null,
      syncStatus: rec?.syncStatus ?? TelegramSyncStatus.NOT_LINKED,
      vipGroupAuthorized: Boolean(rec?.vipGroupAuthorized),
      vipJoinedAt: rec?.vipJoinedAt ?? null,
      lastSyncAt: rec?.lastSyncAt ?? null,
      lastError: rec?.lastError ?? null,
      notifySignals: rec?.notifySignals ?? true,
      notifyNews30m: rec?.notifyNews30m ?? true,
      notifyNews5m: rec?.notifyNews5m ?? true,
      notifyNewsRelease: rec?.notifyNewsRelease ?? true,
      isSimulated: this.provider.isSimulated,
    };
  }

  public verifyWebhookSecret(providedHeader: string | undefined): void {
    const expected = this.config.telegramWebhookSecret;
    if (!expected) {
      throw new AppException(
        ErrorCode.TELEGRAM_WEBHOOK_UNAUTHORIZED,
        'Telegram webhook secret is not configured.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    if (!providedHeader) {
      throw new AppException(
        ErrorCode.TELEGRAM_WEBHOOK_UNAUTHORIZED,
        'Missing Telegram webhook secret token.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    const a = Buffer.from(providedHeader, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new AppException(
        ErrorCode.TELEGRAM_WEBHOOK_UNAUTHORIZED,
        'Invalid Telegram webhook secret token.',
        HttpStatus.UNAUTHORIZED,
      );
    }
  }

  public async handleWebhookUpdate(
    update: Record<string, unknown>,
    correlationId: string,
  ): Promise<{ accepted: boolean; duplicate: boolean; reply?: string }> {
    const rawId = update.update_id;
    if (typeof rawId !== 'number' && typeof rawId !== 'string') {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Telegram update_id is required.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const updateId = BigInt(String(rawId));
    const msg = (update.message ?? null) as Record<string, unknown> | null;
    const text = typeof msg?.text === 'string' ? msg.text.trim() : '';
    const cmd = text.startsWith('/') ? text.split(/\s+/)[0].toLowerCase().split('@')[0] : null;
    const chat = (msg?.chat ?? null) as Record<string, unknown> | null;
    const from = (msg?.from ?? null) as Record<string, unknown> | null;
    const chatId = chat?.id !== undefined ? String(chat.id) : null;
    const tgUserId = from?.id !== undefined ? String(from.id) : null;

    const isNew = await this.repo.recordUpdateReceiptIfNew(
      updateId,
      chatId && /^-?\d+$/.test(chatId) ? BigInt(chatId) : null,
      cmd,
    );
    if (!isNew) {
      return { accepted: true, duplicate: true };
    }

    if (cmd && FORBIDDEN_TRADE_COMMANDS.has(cmd)) {
      const reply = 'Trade execution via Telegram is strictly disabled. Use the City Trader WebApp for account analytics.';
      if (chatId) await this.provider.sendMessage(chatId, reply);
      return { accepted: true, duplicate: false, reply };
    }

    if (cmd === '/start' || cmd === '/link') {
      const parts = text.split(/\s+/);
      if (parts.length >= 2 && tgUserId && chatId) {
        try {
          await this.confirmLinkFromTelegram({
            rawSecret: parts[1],
            telegramUserId: tgUserId,
            chatId,
            username: typeof from?.username === 'string' ? from.username : null,
            firstName: typeof from?.first_name === 'string' ? from.first_name : null,
            correlationId,
          });
          const reply = 'Your Telegram account is now securely linked to City Trader.';
          await this.provider.sendMessage(chatId, reply);
          return { accepted: true, duplicate: false, reply };
        } catch (err) {
          const reply = err instanceof Error ? err.message : 'Unable to link Telegram account.';
          await this.provider.sendMessage(chatId, reply);
          return { accepted: true, duplicate: false, reply };
        }
      }
      const reply = 'Welcome to City Trader! Request a one-time link code inside your WebApp Settings.';
      if (chatId) await this.provider.sendMessage(chatId, reply);
      return { accepted: true, duplicate: false, reply };
    }

    if (cmd && ALLOWED_COMMANDS.has(cmd)) {
      const linked = tgUserId ? await this.repo.getByTelegramUserId(tgUserId) : null;
      if (cmd === '/help') {
        const reply = 'Commands: /start /help /link /unlink /status /news /signals /preferences /stop (read-only — no trade commands).';
        if (chatId) await this.provider.sendMessage(chatId, reply);
        return { accepted: true, duplicate: false, reply };
      }
      if (!linked || !linked.isActive) {
        const reply = 'Link your verified City Trader account first via the WebApp.';
        if (chatId) await this.provider.sendMessage(chatId, reply);
        return { accepted: true, duplicate: false, reply };
      }
      const reply =
        cmd === '/status'
          ? `Linked. VIP sync: ${linked.syncStatus}. Live trading: disabled.`
          : cmd === '/news'
            ? 'Check upcoming high-impact economic calendar alerts in the City Trader WebApp (informational only).'
            : cmd === '/signals'
              ? 'Signals are delivered per your verified entitlement. Mock feeds are always labeled simulated.'
              : cmd === '/preferences'
                ? 'Manage quiet hours, currencies, and alert offsets in the City Trader WebApp.'
                : cmd === '/stop'
                  ? 'To pause alerts or unlink completely, update preferences in the City Trader WebApp.'
                  : 'Use DELETE /api/v1/telegram/link in the WebApp to safely unlink.';
      if (chatId) await this.provider.sendMessage(chatId, reply);
      return { accepted: true, duplicate: false, reply };
    }

    return { accepted: true, duplicate: false };
  }
}
