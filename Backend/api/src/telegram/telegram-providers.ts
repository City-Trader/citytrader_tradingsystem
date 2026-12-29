import { ErrorCode } from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import { Bot } from 'grammy';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';

export const TELEGRAM_PROVIDER = Symbol('TELEGRAM_PROVIDER');

export interface TelegramSendResult {
  ok: boolean;
  messageId?: string;
  retryAfterSec?: number;
  permanentError?: boolean;
  isUncertain?: boolean;
  error?: string;
}

export interface TelegramVipResult {
  ok: boolean;
  providerRef?: string;
  error?: string;
}

export interface TelegramProvider {
  readonly mode: 'MOCK' | 'POLLING' | 'WEBHOOK';
  readonly isSimulated: boolean;
  readonly isConfigured: boolean;
  sendMessage(chatId: string, text: string): Promise<TelegramSendResult>;
  approveJoinRequest(chatId: string, telegramUserId: string): Promise<TelegramVipResult>;
  revokeVipMember(chatId: string, telegramUserId: string): Promise<TelegramVipResult>;
  checkVipAdminPermissions(chatId: string): Promise<{ canManage: boolean; detail: string }>;
}

/**
 * Deterministic mock Telegram provider for local development and CI tests.
 * Never makes external network calls and clearly flags `isSimulated: true`.
 */
@Injectable()
export class MockTelegramProvider implements TelegramProvider {
  public readonly mode = 'MOCK' as const;
  public readonly isSimulated = true;
  public readonly isConfigured = true;
  public readonly sentMessages: Array<{ chatId: string; text: string; messageId: string }> = [];
  public readonly removedMembers: Array<{ chatId: string; telegramUserId: string }> = [];
  public readonly approvedJoins: Array<{ chatId: string; telegramUserId: string }> = [];
  private seq = 0;

  public async sendMessage(chatId: string, text: string): Promise<TelegramSendResult> {
    this.seq += 1;
    const messageId = `mock-tg-${this.seq}`;
    this.sentMessages.push({ chatId, text, messageId });
    return { ok: true, messageId };
  }

  public async approveJoinRequest(chatId: string, telegramUserId: string): Promise<TelegramVipResult> {
    this.approvedJoins.push({ chatId, telegramUserId });
    return { ok: true, providerRef: `mock-join-${telegramUserId}` };
  }

  public async revokeVipMember(chatId: string, telegramUserId: string): Promise<TelegramVipResult> {
    this.removedMembers.push({ chatId, telegramUserId });
    return { ok: true, providerRef: `mock-revoke-${telegramUserId}` };
  }

  public async checkVipAdminPermissions(): Promise<{ canManage: boolean; detail: string }> {
    return { canManage: true, detail: 'Simulated mock VIP admin permissions.' };
  }
}

/**
 * Official Telegram Bot API provider powered by grammY.
 * Handles 429 retry_after cleanly, refuses to retry permanent 4xx errors,
 * and never logs or exposes TELEGRAM_BOT_TOKEN.
 */
@Injectable()
export class TelegramBotApiProvider implements TelegramProvider {
  public readonly isSimulated = false;
  private bot: Bot | null = null;

  constructor(private readonly config: AppConfigService) {
    if (config.telegramEnabled && config.telegramBotToken && config.telegramDeliveryMode !== 'MOCK') {
      this.bot = new Bot(config.telegramBotToken);
    }
  }

  public get mode(): 'MOCK' | 'POLLING' | 'WEBHOOK' {
    return this.config.telegramDeliveryMode;
  }

  public get isConfigured(): boolean {
    return Boolean(this.bot && this.config.telegramEnabled && this.config.telegramBotToken);
  }

  private ensureBot(): Bot {
    if (!this.bot) {
      throw new AppException(
        ErrorCode.TELEGRAM_NOT_CONFIGURED,
        'Telegram Bot API is not configured or TELEGRAM_ENABLED=false.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return this.bot;
  }

  public async sendMessage(chatId: string, text: string): Promise<TelegramSendResult> {
    const bot = this.ensureBot();
    try {
      const sent = await bot.api.sendMessage(chatId, text);
      return { ok: true, messageId: String(sent.message_id) };
    } catch (err) {
      const e = err as { error_code?: number; description?: string; parameters?: { retry_after?: number } };
      if (e.error_code === 429) {
        return {
          ok: false,
          retryAfterSec: e.parameters?.retry_after ?? 5,
          error: 'Telegram rate limit exceeded (429).',
        };
      }
      if (e.error_code && e.error_code >= 400 && e.error_code < 500) {
        return {
          ok: false,
          permanentError: true,
          error: e.description ?? `Telegram client error ${e.error_code}.`,
        };
      }
      // Network timeout / 5xx — uncertain delivery outcome; do NOT blindly duplicate!
      return {
        ok: false,
        isUncertain: true,
        error: e.description ?? 'Uncertain Telegram delivery failure.',
      };
    }
  }

  public async approveJoinRequest(chatId: string, telegramUserId: string): Promise<TelegramVipResult> {
    const bot = this.ensureBot();
    try {
      await bot.api.approveChatJoinRequest(chatId, Number(telegramUserId));
      return { ok: true, providerRef: `approved:${chatId}:${telegramUserId}` };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to approve Telegram join request.',
      };
    }
  }

  public async revokeVipMember(chatId: string, telegramUserId: string): Promise<TelegramVipResult> {
    const bot = this.ensureBot();
    try {
      await bot.api.banChatMember(chatId, Number(telegramUserId));
      // Unban immediately so the user may re-apply cleanly if re-approved in the future.
      await bot.api.unbanChatMember(chatId, Number(telegramUserId), { only_if_banned: true });
      return { ok: true, providerRef: `removed:${chatId}:${telegramUserId}` };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to remove Telegram VIP member.',
      };
    }
  }

  public async checkVipAdminPermissions(chatId: string): Promise<{ canManage: boolean; detail: string }> {
    if (!this.isConfigured || !chatId) {
      return { canManage: false, detail: 'Telegram bot or TELEGRAM_VIP_CHAT_ID not configured.' };
    }
    try {
      const bot = this.ensureBot();
      const me = await bot.api.getMe();
      const member = await bot.api.getChatMember(chatId, me.id);
      const isAdmin = member.status === 'administrator' || member.status === 'creator';
      return {
        canManage: isAdmin,
        detail: isAdmin ? 'Bot has admin permissions on VIP chat.' : `Bot status is "${member.status}".`,
      };
    } catch (err) {
      return {
        canManage: false,
        detail: err instanceof Error ? err.message : 'Could not verify VIP chat admin permissions.',
      };
    }
  }
}
