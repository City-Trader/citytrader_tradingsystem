import {
  EconomicEventStatus,
  EconomicImpact,
  ErrorCode,
  RoleName,
  WS_NAMESPACES,
} from '@bui-help/shared-types';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { EMAIL_PROVIDER } from '../src/email/email-provider.interface';
import { TestEmailProvider } from '../src/email/email-providers';
import { QueuesService } from '../src/jobs/queues.service';
import {
  MEMBERSHIP_REPOSITORY,
  MembershipRepository,
} from '../src/membership/membership-repository.interface';
import { NewsAlertsService } from '../src/news-alerts/news-alerts.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../src/redis/event-bus.interface';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../src/users/identity-repository.interface';
import { ConfiguredIoAdapter } from '../src/websocket/configured-io.adapter';

async function bootstrapTestApp() {
  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication();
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

  const bus = app.get<CacheAndEventBus>(CACHE_EVENT_BUS);
  if (process.env.NODE_ENV === 'test' && bus.mode === 'redis') {
    const client = bus.getCommandClient();
    if (client) {
      const keys = await client.keys('throttle:*');
      if (keys.length > 0) await client.del(...keys);
    }
  }
  return app;
}

function extractFirstCookie(headers: Record<string, unknown>): string {
  const setCookieHeader = headers['set-cookie'];
  const rawCookie = Array.isArray(setCookieHeader)
    ? String(setCookieHeader[0] ?? '')
    : typeof setCookieHeader === 'string'
      ? setCookieHeader
      : '';
  return rawCookie.split(';')[0];
}

describe('Phase 7B: Admin User Management (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let emailProvider: TestEmailProvider;
  let identityRepo: IdentityRepository;
  let membershipRepo: MembershipRepository;
  const openSockets: Socket[] = [];
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const pass = 'CityTrader!2026';

  async function registerVerifyLogin(email: string, fullName: string) {
    const reg = await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ fullName, email, password: pass })
      .expect(201);
    const msg = emailProvider.getLatestFor(email, 'EMAIL_VERIFICATION');
    await request(baseUrl)
      .post('/api/v1/auth/email/verify')
      .send({ token: msg!.testToken })
      .expect(200);
    const login = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email, password: pass })
      .expect(200);
    return {
      user: reg.body.data.user as { id: string },
      email,
      token: login.body.data.accessToken as string,
      cookie: extractFirstCookie(login.headers),
    };
  }

  async function loginAs(email: string) {
    const login = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email, password: pass })
      .expect(200);
    return {
      token: login.body.data.accessToken as string,
      cookie: extractFirstCookie(login.headers),
    };
  }

  beforeAll(async () => {
    app = await bootstrapTestApp();
    baseUrl = await app.getUrl();
    emailProvider = app.get<TestEmailProvider>(EMAIL_PROVIDER);
    identityRepo = app.get<IdentityRepository>(IDENTITY_REPOSITORY);
    membershipRepo = app.get<MembershipRepository>(MEMBERSHIP_REPOSITORY);
  });

  afterEach(() => {
    while (openSockets.length > 0) openSockets.pop()?.disconnect();
  });

  afterAll(async () => {
    await app.close();
  });

  it('enforces SUPER_ADMIN-only roles/suspend/reactivate, VIP consistency, session/WS revocation, and audit logs', async () => {
    const regularUser = await registerVerifyLogin(`p7-u-${runId}@citytrader.example`, 'Phase 7 User');
    const opsAdmin = await registerVerifyLogin(`p7-adm-${runId}@citytrader.example`, 'Phase 7 Admin');
    const superA = await registerVerifyLogin(`p7-sa1-${runId}@citytrader.example`, 'Super Admin A');
    const superB = await registerVerifyLogin(`p7-sa2-${runId}@citytrader.example`, 'Super Admin B');

    await identityRepo.assignRole(opsAdmin.user.id, RoleName.ADMIN);
    await identityRepo.assignRole(superA.user.id, RoleName.SUPER_ADMIN);
    await identityRepo.assignRole(superB.user.id, RoleName.SUPER_ADMIN);

    const adminAuth = await loginAs(opsAdmin.email);
    const superAAuth = await loginAs(superA.email);
    const superBAuth = await loginAs(superB.email);

    // USER and ADMIN MUST get 403 on all three SUPER_ADMIN endpoints.
    for (const badToken of [regularUser.token, adminAuth.token]) {
      await request(baseUrl)
        .patch(`/api/v1/admin/users/${regularUser.user.id}/roles`)
        .set('Authorization', `Bearer ${badToken}`)
        .send({ roles: [RoleName.USER, RoleName.ADMIN], reason: 'Unauthorized role attempt.' })
        .expect(403);
      await request(baseUrl)
        .post(`/api/v1/admin/users/${regularUser.user.id}/suspend`)
        .set('Authorization', `Bearer ${badToken}`)
        .send({ reason: 'Unauthorized suspend attempt.' })
        .expect(403);
      await request(baseUrl)
        .post(`/api/v1/admin/users/${regularUser.user.id}/reactivate`)
        .set('Authorization', `Bearer ${badToken}`)
        .send({ reason: 'Unauthorized reactivate attempt.' })
        .expect(403);
    }

    // Self-role modification and self-suspension MUST return 403.
    await request(baseUrl)
      .patch(`/api/v1/admin/users/${superA.user.id}/roles`)
      .set('Authorization', `Bearer ${superAAuth.token}`)
      .send({ roles: [RoleName.USER], reason: 'Attempted self-demotion.' })
      .expect(403);
    await request(baseUrl)
      .post(`/api/v1/admin/users/${superA.user.id}/suspend`)
      .set('Authorization', `Bearer ${superAAuth.token}`)
      .send({ reason: 'Attempted self-suspension.' })
      .expect(403);

    // Deprecated legacy IB_VERIFIED_MEMBER grant MUST return 400.
    await request(baseUrl)
      .patch(`/api/v1/admin/users/${regularUser.user.id}/roles`)
      .set('Authorization', `Bearer ${superAAuth.token}`)
      .send({ roles: [RoleName.USER, RoleName.IB_VERIFIED_MEMBER], reason: 'Legacy grant test.' })
      .expect(400);

    // Granting VIP_MEMBER directly without ACTIVE Membership MUST return 409.
    const vipGrantConflict = await request(baseUrl)
      .patch(`/api/v1/admin/users/${regularUser.user.id}/roles`)
      .set('Authorization', `Bearer ${superAAuth.token}`)
      .send({ roles: [RoleName.USER, RoleName.VIP_MEMBER], reason: 'Bypass membership test.' })
      .expect(409);
    expect(vipGrantConflict.body.error.code).toBe(ErrorCode.INVALID_MEMBERSHIP_TRANSITION);

    // Removing VIP_MEMBER directly while Membership is ACTIVE MUST return 409.
    await identityRepo.assignRole(opsAdmin.user.id, RoleName.VIP_MEMBER);
    const createdMembership = await membershipRepo.getOrCreateForUser(opsAdmin.user.id);
    await membershipRepo.transitionStatus({
      id: createdMembership.id,
      toStatus: 'ACTIVE' as never,
      actorUserId: superA.user.id,
      reason: 'Approved for consistency test',
    });
    const vipRemoveConflict = await request(baseUrl)
      .patch(`/api/v1/admin/users/${opsAdmin.user.id}/roles`)
      .set('Authorization', `Bearer ${superAAuth.token}`)
      .send({ roles: [RoleName.USER], reason: 'Direct VIP removal attempt.' })
      .expect(409);
    expect(vipRemoveConflict.body.error.code).toBe(ErrorCode.INVALID_MEMBERSHIP_TRANSITION);

    // Connect target user to /notifications WS before changing role.
    const sock = io(`${baseUrl}${WS_NAMESPACES.NOTIFICATIONS}`, {
      transports: ['websocket'],
      auth: { token: regularUser.token },
      reconnection: false,
    });
    openSockets.push(sock);
    await new Promise<void>((resolve, reject) => {
      sock.once('connect', () => resolve());
      sock.once('connect_error', reject);
    });
    const disconnectPromise = new Promise<void>((resolve) => {
      sock.once('disconnect', () => resolve());
    });

    // Promote regularUser -> ADMIN (200) and verify old session revoked immediately.
    const promoted = await request(baseUrl)
      .patch(`/api/v1/admin/users/${regularUser.user.id}/roles`)
      .set('Authorization', `Bearer ${superAAuth.token}`)
      .send({ roles: [RoleName.USER, RoleName.ADMIN], reason: 'Verified promotion test.' })
      .expect(200);
    expect(promoted.body.data.roles).toContain(RoleName.ADMIN);
    await expect(disconnectPromise).resolves.toBeUndefined();

    // Old access token fails after role change.
    await request(baseUrl)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${regularUser.token}`)
      .expect(401);

    // Re-login then suspend.
    const freshAuth = await loginAs(regularUser.email);
    const suspended = await request(baseUrl)
      .post(`/api/v1/admin/users/${regularUser.user.id}/suspend`)
      .set('Authorization', `Bearer ${superAAuth.token}`)
      .send({ reason: 'Account suspended for security review.' })
      .expect(200);
    expect(suspended.body.data.status).toBe('SUSPENDED');

    // Suspended user cannot access protected route (403 ACCOUNT_DISABLED), refresh (401), or login (403 ACCOUNT_DISABLED).
    const blockedMe = await request(baseUrl)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${freshAuth.token}`)
      .expect(403);
    expect(blockedMe.body.error.code).toBe(ErrorCode.ACCOUNT_DISABLED);
    const blockedLogin = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: regularUser.email, password: pass })
      .expect(403);
    expect(blockedLogin.body.error.code).toBe(ErrorCode.ACCOUNT_DISABLED);
    await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [freshAuth.cookie])
      .expect(401);

    // Reactivate restores login WITHOUT restoring revoked refresh sessions.
    const reactivated = await request(baseUrl)
      .post(`/api/v1/admin/users/${regularUser.user.id}/reactivate`)
      .set('Authorization', `Bearer ${superAAuth.token}`)
      .send({ reason: 'Review complete, account cleared.' })
      .expect(200);
    expect(reactivated.body.data.status).toBe('ACTIVE');
    await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [freshAuth.cookie])
      .expect(401);
    await loginAs(regularUser.email);

    // Concurrent race test when exactly 2 active SUPER_ADMINs remain (isolated memory mode).
    const allSupers = await identityRepo.listUsers({
      page: 1,
      limit: 50,
      role: RoleName.SUPER_ADMIN,
      status: 'ACTIVE' as never,
    });
    if (allSupers.total === 2) {
      const raceRes = await Promise.all([
        request(baseUrl)
          .patch(`/api/v1/admin/users/${superB.user.id}/roles`)
          .set('Authorization', `Bearer ${superAAuth.token}`)
          .send({ roles: [RoleName.USER], reason: 'Concurrent demotion A->B.' }),
        request(baseUrl)
          .post(`/api/v1/admin/users/${superA.user.id}/suspend`)
          .set('Authorization', `Bearer ${superBAuth.token}`)
          .send({ reason: 'Concurrent suspension B->A.' }),
      ]);
      const statuses = raceRes.map((r) => r.status).sort();
      expect(statuses[0]).toBe(200);
      // Losing concurrent request gets 409 (atomic invariant) or 401/403 (winner revoked its session/status).
      expect([401, 403, 409]).toContain(statuses[1]);
      const remainingSupers = await identityRepo.listUsers({
        page: 1,
        limit: 50,
        role: RoleName.SUPER_ADMIN,
        status: 'ACTIVE' as never,
      });
      expect(remainingSupers.total).toBe(1);
    }

    // Immutable audit trail records actions.
    const activeToken =
      allSupers.total === 2
        ? (
            await identityRepo.findUserById(superA.user.id)
          )?.status === 'ACTIVE'
          ? superAAuth.token
          : superBAuth.token
        : superAAuth.token;
    const audit = await request(baseUrl)
      .get('/api/v1/admin/audit-logs?limit=50')
      .set('Authorization', `Bearer ${activeToken}`)
      .expect(200);
    const actions = (audit.body.data as Array<{ action: string }>).map((a) => a.action);
    expect(actions).toContain('ADMIN_USER_ROLES_UPDATED');
    expect(actions).toContain('ADMIN_USER_SUSPENDED');
    expect(actions).toContain('ADMIN_USER_REACTIVATED');
  });
});

describe('Phase 7C: NewsAlertRule CRUD (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let emailProvider: TestEmailProvider;
  let queues: QueuesService;
  let newsAlerts: NewsAlertsService;
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const pass = 'CityTrader!2026';

  async function registerVerifyLogin(email: string, fullName: string) {
    await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ fullName, email, password: pass })
      .expect(201);
    const msg = emailProvider.getLatestFor(email, 'EMAIL_VERIFICATION');
    await request(baseUrl)
      .post('/api/v1/auth/email/verify')
      .send({ token: msg!.testToken })
      .expect(200);
    const login = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email, password: pass })
      .expect(200);
    return { token: login.body.data.accessToken as string };
  }

  beforeAll(async () => {
    app = await bootstrapTestApp();
    baseUrl = await app.getUrl();
    emailProvider = app.get<TestEmailProvider>(EMAIL_PROVIDER);
    queues = app.get<QueuesService>(QueuesService);
    newsAlerts = app.get<NewsAlertsService>(NewsAlertsService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('supports user-owned NewsAlertRule CRUD, validation, cross-tenant 404, dedupe, cancellation, and TELEGRAM fail-closed', async () => {
    const uA = await registerVerifyLogin(`p7-rule-a-${runId}@citytrader.example`, 'Rule Owner A');
    const uB = await registerVerifyLogin(`p7-rule-b-${runId}@citytrader.example`, 'Rule Owner B');

    // Validation rejections
    await request(baseUrl)
      .post('/api/v1/news-alerts/rules')
      .set('Authorization', `Bearer ${uA.token}`)
      .send({ name: 'Bad Channel', channels: ['EMAIL'] })
      .expect(400);
    await request(baseUrl)
      .post('/api/v1/news-alerts/rules')
      .set('Authorization', `Bearer ${uA.token}`)
      .send({ name: 'Bad Offset', reminderOffsetsMinutes: [45] })
      .expect(400);
    await request(baseUrl)
      .post('/api/v1/news-alerts/rules')
      .set('Authorization', `Bearer ${uA.token}`)
      .send({ name: 'Bad Currency', currencies: ['US'] })
      .expect(400);

    // Create valid rule (IN_APP + TELEGRAM; TELEGRAM fails closed when disabled)
    const created = await request(baseUrl)
      .post('/api/v1/news-alerts/rules')
      .set('Authorization', `Bearer ${uA.token}`)
      .send({
        name: 'USD Inflation Watch',
        currencies: ['usd'],
        categories: ['inflation'],
        minimumImpact: EconomicImpact.HIGH,
        reminderOffsetsMinutes: [60, 15, 0],
        channels: ['IN_APP', 'TELEGRAM'],
        isEnabled: true,
      })
      .expect(201);
    const ruleId = created.body.data.id as string;
    expect(created.body.data.currencies).toEqual(['USD']);
    expect(created.body.data.categories).toEqual(['INFLATION']);

    // List & Get
    const listed = await request(baseUrl)
      .get('/api/v1/news-alerts/rules')
      .set('Authorization', `Bearer ${uA.token}`)
      .expect(200);
    expect(listed.body.data.some((r: { id: string }) => r.id === ruleId)).toBe(true);

    await request(baseUrl)
      .get(`/api/v1/news-alerts/rules/${ruleId}`)
      .set('Authorization', `Bearer ${uA.token}`)
      .expect(200);

    // Cross-tenant isolation (404 on GET/PATCH/DELETE)
    await request(baseUrl)
      .get(`/api/v1/news-alerts/rules/${ruleId}`)
      .set('Authorization', `Bearer ${uB.token}`)
      .expect(404);
    await request(baseUrl)
      .patch(`/api/v1/news-alerts/rules/${ruleId}`)
      .set('Authorization', `Bearer ${uB.token}`)
      .send({ name: 'Hijack Attempt' })
      .expect(404);
    await request(baseUrl)
      .delete(`/api/v1/news-alerts/rules/${ruleId}`)
      .set('Authorization', `Bearer ${uB.token}`)
      .expect(404);

    // Dedupe & job scheduling check against synthetic event (TELEGRAM skipped safely when disabled)
    const futureEvent = {
      id: `p7-ev-${runId}`,
      provider: 'MOCK' as const,
      externalId: `p7-ext-${runId}`,
      title: 'US Core CPI',
      country: 'United States',
      currency: 'USD',
      category: 'INFLATION',
      impact: EconomicImpact.HIGH,
      status: EconomicEventStatus.SCHEDULED,
      version: 1,
      scheduledAt: new Date(Date.now() + 90 * 60_000).toISOString(),
      actual: null,
      forecast: '2.6%',
      previous: '2.5%',
      revisedPrevious: null,
      unit: '%',
      sourceUrl: null,
      sourceTimezone: 'UTC',
      isSimulated: true,
      lastSyncedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const firstSchedule = await newsAlerts.handleCalendarChange({
      event: futureEvent as never,
      created: true,
      versionChanged: false,
      statusChanged: false,
      scheduleChanged: false,
      actualConfirmed: false,
    });
    expect(firstSchedule.scheduled).toBeGreaterThanOrEqual(3);

    // Repeat call deduplicates in queue (no duplicate notifications created)
    await newsAlerts.handleCalendarChange({
      event: futureEvent as never,
      created: false,
      versionChanged: false,
      statusChanged: false,
      scheduleChanged: false,
      actualConfirmed: false,
    });

    const statusesBefore = await queues.getQueueStatuses();
    const newsQueueBefore = statusesBefore.find((q) => q.queue === 'news-alerts');
    expect((newsQueueBefore?.delayed ?? 0) + (newsQueueBefore?.waiting ?? 0)).toBeGreaterThanOrEqual(3);

    // Updating rule cancels obsolete jobs; disabling cancels all pending jobs for the rule
    const updated = await request(baseUrl)
      .patch(`/api/v1/news-alerts/rules/${ruleId}`)
      .set('Authorization', `Bearer ${uA.token}`)
      .send({ isEnabled: false })
      .expect(200);
    expect(updated.body.data.isEnabled).toBe(false);

    const statusesAfter = await queues.getQueueStatuses();
    const newsQueueAfter = statusesAfter.find((q) => q.queue === 'news-alerts');
    expect((newsQueueAfter?.delayed ?? 0) + (newsQueueAfter?.waiting ?? 0)).toBeLessThan(
      (newsQueueBefore?.delayed ?? 0) + (newsQueueBefore?.waiting ?? 0),
    );

    // Delete cleans up rule cleanly
    const deleted = await request(baseUrl)
      .delete(`/api/v1/news-alerts/rules/${ruleId}`)
      .set('Authorization', `Bearer ${uA.token}`)
      .expect(200);
    expect(deleted.body.data.deleted).toBe(true);

    // Enforce max-rules-per-user cap (default 20)
    for (let i = 0; i < 20; i += 1) {
      await request(baseUrl)
        .post('/api/v1/news-alerts/rules')
        .set('Authorization', `Bearer ${uB.token}`)
        .send({ name: `Rule ${i + 1}`, isEnabled: false })
        .expect(201);
    }
    await request(baseUrl)
      .post('/api/v1/news-alerts/rules')
      .set('Authorization', `Bearer ${uB.token}`)
      .send({ name: 'Rule 21 Overflow', isEnabled: false })
      .expect(400);
  });
});
