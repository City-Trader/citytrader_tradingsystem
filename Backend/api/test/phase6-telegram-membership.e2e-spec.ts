import { ErrorCode, MembershipStatus, RoleName } from '@bui-help/shared-types';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { EMAIL_PROVIDER } from '../src/email/email-provider.interface';
import { TestEmailProvider } from '../src/email/email-providers';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../src/redis/event-bus.interface';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../src/users/identity-repository.interface';
import { ConfiguredIoAdapter } from '../src/websocket/configured-io.adapter';

describe('Phase 6: Telegram Linking, VIP Membership & Admin Jobs (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let emailProvider: TestEmailProvider;
  let identityRepo: IdentityRepository;
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const pass = 'CityTrader!2026';

  async function registerVerifyLogin(email: string, fullName: string) {
    const reg = await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ fullName, email, password: pass })
      .expect(201);
    const msg = emailProvider.getLatestFor(email, 'EMAIL_VERIFICATION');
    await request(baseUrl).post('/api/v1/auth/email/verify').send({ token: msg!.testToken }).expect(200);
    const login = await request(baseUrl).post('/api/v1/auth/login').send({ email, password: pass }).expect(200);
    return {
      user: reg.body.data.user as { id: string },
      token: login.body.data.accessToken as string,
    };
  }

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useWebSocketAdapter(new ConfiguredIoAdapter(app));
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    emailProvider = app.get<TestEmailProvider>(EMAIL_PROVIDER);
    identityRepo = app.get<IdentityRepository>(IDENTITY_REPOSITORY);

    const bus = app.get<CacheAndEventBus>(CACHE_EVENT_BUS);
    if (process.env.NODE_ENV === 'test' && bus.mode === 'redis') {
      const client = bus.getCommandClient();
      if (client) {
        const keys = await client.keys('throttle:*');
        if (keys.length > 0) await client.del(...keys);
      }
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('links Telegram via replay-safe challenge, verifies webhook secret, manages VIP approve/revoke, and guards admin jobs', async () => {
    const member = await registerVerifyLogin(`p6-tg-${runId}@citytrader.example`, 'TG Member');
    const admin = await registerVerifyLogin(`p6-tg-adm-${runId}@citytrader.example`, 'TG Admin');
    await identityRepo.assignRole(admin.user.id, RoleName.ADMIN);
    const admLogin = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: `p6-tg-adm-${runId}@citytrader.example`, password: pass })
      .expect(200);
    const adminToken = admLogin.body.data.accessToken as string;

    // 1. Create one-time Telegram link challenge
    const chRes = await request(baseUrl)
      .post('/api/v1/telegram/link')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    const code = chRes.body.data.verificationCode as string;
    expect(code).toBeTruthy();

    // 2. Reject webhook missing secret header
    await request(baseUrl)
      .post('/api/v1/telegram/webhook')
      .send({ update_id: 1, message: { text: '/start' } })
      .expect(401);

    // 3. Complete link via authenticated webhook
    const tgId = Number(`88${Date.now().toString().slice(-6)}`);
    const updateIdBase = Number(Date.now().toString().slice(-9));
    const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET!;
    await request(baseUrl)
      .post('/api/v1/telegram/webhook')
      .set('x-telegram-bot-api-secret-token', webhookSecret)
      .send({
        update_id: updateIdBase,
        message: {
          text: `/start ${code}`,
          chat: { id: tgId },
          from: { id: tgId, username: 'citymember', first_name: 'City' },
        },
      })
      .expect(200);

    const status = await request(baseUrl)
      .get('/api/v1/telegram/status')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(status.body.data.linked).toBe(true);
    expect(status.body.data.telegramUserId).toBe(String(tgId));

    // 4. Duplicate update_id is deduplicated cleanly
    const dupRes = await request(baseUrl)
      .post('/api/v1/telegram/webhook')
      .set('x-telegram-bot-api-secret-token', webhookSecret)
      .send({ update_id: updateIdBase, message: { text: '/status', chat: { id: tgId }, from: { id: tgId } } })
      .expect(200);
    expect(dupRes.body.data.duplicate).toBe(true);

    // 5. Forbidden /buy command rejected cleanly
    const buyRes = await request(baseUrl)
      .post('/api/v1/telegram/webhook')
      .set('x-telegram-bot-api-secret-token', webhookSecret)
      .send({ update_id: updateIdBase + 1, message: { text: '/buy XAUUSD 1.0', chat: { id: tgId }, from: { id: tgId } } })
      .expect(200);
    expect(buyRes.body.data.reply).toContain('disabled');

    // 6. VIP Membership lifecycle: PENDING -> ACTIVE -> REVOKED
    const myMem = await request(baseUrl)
      .get('/api/v1/membership/me')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    const membershipId = myMem.body.data.id as string;
    expect(myMem.body.data.status).toBe(MembershipStatus.PENDING);

    // Regular member cannot approve own membership (403)
    await request(baseUrl)
      .post(`/api/v1/admin/memberships/${membershipId}/approve`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ reason: 'self-approve attempt' })
      .expect(403);

    const approved = await request(baseUrl)
      .post(`/api/v1/admin/memberships/${membershipId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Verified City Trader member' })
      .expect(200);
    expect(approved.body.data.status).toBe(MembershipStatus.ACTIVE);

    const meActive = await request(baseUrl)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(meActive.body.data.roles).toContain(RoleName.VIP_MEMBER);
    expect(meActive.body.data.entitlements.customSignals).toBe(true);
    expect(meActive.body.data.entitlements.tradeExecution).toBe(false);

    const revoked = await request(baseUrl)
      .post(`/api/v1/admin/memberships/${membershipId}/revoke`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Access ended' })
      .expect(200);
    expect(revoked.body.data.status).toBe(MembershipStatus.REVOKED);

    const meAfter = await request(baseUrl)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(meAfter.body.data.roles).not.toContain(RoleName.VIP_MEMBER);
    expect(meAfter.body.data.entitlements.customSignals).toBe(false);
    expect(meAfter.body.data.entitlements.memberChartAccess).toBe(true);
    expect(meAfter.body.data.entitlements.tradeExecution).toBe(false);

    // 6b. Expiration also removes VIP_MEMBER role & customSignals immediately
    await request(baseUrl)
      .post(`/api/v1/admin/memberships/${membershipId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Short-lived VIP grant', expiresAt: new Date(Date.now() - 60_000).toISOString() })
      .expect(200);
    const expiredCheck = await request(baseUrl)
      .get('/api/v1/membership/me')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(expiredCheck.body.data.status).toBe(MembershipStatus.EXPIRED);
    const meExpired = await request(baseUrl)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(meExpired.body.data.roles).not.toContain(RoleName.VIP_MEMBER);
    expect(meExpired.body.data.entitlements.customSignals).toBe(false);

    // 7. Admin jobs endpoints (RBAC enforced + allowlist enforced)
    await request(baseUrl)
      .get('/api/v1/admin/jobs/status')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(403);

    const jobsStatus = await request(baseUrl)
      .get('/api/v1/admin/jobs/status')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(jobsStatus.body.data.queues.length).toBe(8);

    const badQueue = await request(baseUrl)
      .post('/api/v1/admin/jobs/not-a-queue/pause')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    expect(badQueue.body.error.code).toBe(ErrorCode.JOB_QUEUE_NOT_ALLOWED);

    // 8. Explicit unlink clears Telegram identity
    const unlinked = await request(baseUrl)
      .delete('/api/v1/telegram/link')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(unlinked.body.data.linked).toBe(false);
  });
});
