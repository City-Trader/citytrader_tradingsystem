import { ErrorCode, RoleName } from '@bui-help/shared-types';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { AppConfigService } from '../config/app-config.service';
import { MemoryTelegramRepository } from './memory-telegram.repository';
import { MockTelegramProvider } from './telegram-providers';
import { TelegramService } from './telegram.service';

describe('TelegramService security, replay & link conflict checks', () => {
  const user1: AuthenticatedPrincipal = {
    userId: '11111111-1111-4111-8111-111111111111',
    sessionId: 's1',
    tokenVersion: 1,
    email: 'u1@citytrader.example',
    emailVerified: true,
    roles: [RoleName.USER],
    permissions: ['telegram:link'],
    ibStatus: 'NONE',
  };
  const user2: AuthenticatedPrincipal = { ...user1, userId: '22222222-2222-4222-8222-222222222222', email: 'u2@citytrader.example' };

  function makeService() {
    const config = {
      isProduction: false,
      telegramEnabled: false,
      telegramLinkTtlMin: 10,
      telegramBotUsername: 'CityTraderTestBot',
      telegramWebhookSecret: 'super-secret-webhook-token-2026',
    } as unknown as AppConfigService;
    const repo = new MemoryTelegramRepository();
    const provider = new MockTelegramProvider();
    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    return { service: new TelegramService(config, repo, provider, audit), provider, repo };
  }

  it('rejects missing or invalid webhook secrets with timing-safe verification', () => {
    const { service } = makeService();
    expect(() => service.verifyWebhookSecret(undefined)).toThrow(
      expect.objectContaining({ code: ErrorCode.TELEGRAM_WEBHOOK_UNAUTHORIZED }),
    );
    expect(() => service.verifyWebhookSecret('wrong')).toThrow(
      expect.objectContaining({ code: ErrorCode.TELEGRAM_WEBHOOK_UNAUTHORIZED }),
    );
    expect(() => service.verifyWebhookSecret('super-secret-webhook-token-2026')).not.toThrow();
  });

  it('consumes link challenge atomically once, blocks duplicate Telegram IDs, and deduplicates update_id', async () => {
    const { service } = makeService();
    const ch1 = await service.createLinkChallenge(user1, 'c1');
    expect(ch1.verificationCode).toBeTruthy();

    await service.confirmLinkFromTelegram({
      rawSecret: ch1.verificationCode!,
      telegramUserId: '777001',
      chatId: '777001',
    });

    // Replay same challenge -> rejected
    await expect(
      service.confirmLinkFromTelegram({
        rawSecret: ch1.verificationCode!,
        telegramUserId: '777001',
        chatId: '777001',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.TELEGRAM_LINK_INVALID });

    // Second user tries to claim same Telegram ID -> 409 conflict
    const ch2 = await service.createLinkChallenge(user2, 'c2');
    await expect(
      service.confirmLinkFromTelegram({
        rawSecret: ch2.verificationCode!,
        telegramUserId: '777001',
        chatId: '777001',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.TELEGRAM_IDENTITY_CONFLICT });

    // Webhook update replay prevention & forbidden /buy command
    const first = await service.handleWebhookUpdate(
      { update_id: 9001, message: { text: '/buy XAUUSD 1.0', chat: { id: 777001 }, from: { id: 777001 } } },
      'wh-1',
    );
    expect(first.accepted).toBe(true);
    expect(first.duplicate).toBe(false);
    expect(first.reply).toContain('disabled');

    const replay = await service.handleWebhookUpdate(
      { update_id: 9001, message: { text: '/buy XAUUSD 1.0', chat: { id: 777001 }, from: { id: 777001 } } },
      'wh-2',
    );
    expect(replay.duplicate).toBe(true);
  });
});
