import {
  EconomicEventStatus,
  EconomicImpact,
  ErrorCode,
  RoleName,
  WS_EVENTS,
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
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../src/redis/event-bus.interface';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../src/users/identity-repository.interface';
import { ConfiguredIoAdapter } from '../src/websocket/configured-io.adapter';

describe('Phase 6: Economic Calendar, News Alerts, Notifications & /notifications WS (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let emailProvider: TestEmailProvider;
  let identityRepo: IdentityRepository;
  const openSockets: Socket[] = [];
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

  afterEach(() => {
    while (openSockets.length > 0) openSockets.pop()?.disconnect();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves MOCK calendar, protects /upcoming & /status, enforces notification isolation, and activates /notifications WS', async () => {
    const uA = await registerVerifyLogin(`p6-cal-a-${runId}@citytrader.example`, 'Calendar User A');
    const uB = await registerVerifyLogin(`p6-cal-b-${runId}@citytrader.example`, 'Calendar User B');
    const admin = await registerVerifyLogin(`p6-cal-adm-${runId}@citytrader.example`, 'Calendar Admin');
    await identityRepo.assignRole(admin.user.id, RoleName.ADMIN);
    const admLogin = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: `p6-cal-adm-${runId}@citytrader.example`, password: pass })
      .expect(200);
    const adminToken = admLogin.body.data.accessToken as string;

    // 1. Economic calendar status + events + static route ordering
    const status = await request(baseUrl)
      .get('/api/v1/economic-calendar/status')
      .set('Authorization', `Bearer ${uA.token}`)
      .expect(200);
    expect(status.body.data.provider).toBe('MOCK');
    expect(status.body.data.isSimulated).toBe(true);

    const list = await request(baseUrl)
      .get('/api/v1/economic-calendar/events?currency=USD&impact=HIGH')
      .set('Authorization', `Bearer ${uA.token}`)
      .expect(200);
    expect(list.body.data.length).toBeGreaterThanOrEqual(1);
    expect(list.body.data[0].isSimulated).toBe(true);

    const upcoming = await request(baseUrl)
      .get('/api/v1/economic-calendar/upcoming?currency=USD')
      .set('Authorization', `Bearer ${uA.token}`)
      .expect(200);
    expect(Array.isArray(upcoming.body.data)).toBe(true);

    const firstId = list.body.data[0].id as string;
    await request(baseUrl)
      .get(`/api/v1/economic-calendar/events/${firstId}`)
      .set('Authorization', `Bearer ${uA.token}`)
      .expect(200);

    // 2. Notification preferences (default marketingOptIn=false)
    const prefs = await request(baseUrl)
      .get('/api/v1/notifications/preferences')
      .set('Authorization', `Bearer ${uA.token}`)
      .expect(200);
    expect(prefs.body.data.marketingOptIn).toBe(false);

    await request(baseUrl)
      .patch('/api/v1/notifications/preferences')
      .set('Authorization', `Bearer ${uA.token}`)
      .send({ currencies: ['USD'], minimumImpact: EconomicImpact.HIGH, inAppEnabled: true, enabled: true })
      .expect(200);

    // 3. Connect user A to /notifications WS (must be active: true)
    const sockA = io(`${baseUrl}${WS_NAMESPACES.NOTIFICATIONS}`, {
      transports: ['websocket'],
      auth: { token: uA.token },
      reconnection: false,
    });
    openSockets.push(sockA);
    const nsStatus = await new Promise<{ namespace: string; active: boolean }>((resolve, reject) => {
      sockA.once(WS_EVENTS.NAMESPACE_STATUS, resolve);
      sockA.once('connect_error', reject);
    });
    expect(nsStatus.namespace).toBe(WS_NAMESPACES.NOTIFICATIONS);
    expect(nsStatus.active).toBe(true);

    // 4. Reject unauthenticated /notifications WS connection
    const anonSock = io(`${baseUrl}${WS_NAMESPACES.NOTIFICATIONS}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    openSockets.push(anonSock);
    const anonErr = await new Promise<Error & { data?: { code?: string } }>((resolve) => {
      anonSock.once('connect_error', resolve);
    });
    expect(anonErr.data?.code).toBe(ErrorCode.UNAUTHORIZED);

    // 5. Admin manual event upsert with confirmed actual -> triggers release notification for user A ONLY
    const extId = `manual-cpi-${runId}`;
    const eventTime = new Date(Date.now() + 30 * 60_000).toISOString();
    await request(baseUrl)
      .post('/api/v1/economic-calendar/events/manual')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        externalEventId: extId,
        name: 'Manual US CPI Release',
        country: 'United States',
        currency: 'USD',
        category: 'CPI',
        impact: EconomicImpact.HIGH,
        status: EconomicEventStatus.SCHEDULED,
        scheduledAt: eventTime,
        forecast: '2.7%',
        previous: '2.6%',
        isSimulated: true,
      })
      .expect(200);

    const createdNotifPromise = new Promise<{ id: string }>((resolve) => {
      sockA.once(WS_EVENTS.NOTIFICATIONS_CREATED, resolve);
    });

    await request(baseUrl)
      .post('/api/v1/economic-calendar/events/manual')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        externalEventId: extId,
        name: 'Manual US CPI Release',
        country: 'United States',
        currency: 'USD',
        category: 'CPI',
        impact: EconomicImpact.HIGH,
        status: EconomicEventStatus.RELEASED,
        scheduledAt: eventTime,
        actual: '2.9%',
        forecast: '2.7%',
        previous: '2.6%',
        isSimulated: true,
      })
      .expect(200);

    const received = await createdNotifPromise;
    expect(received.id).toBeTruthy();

    // User B MUST NOT see User A's notification (404 IDOR check)
    await request(baseUrl)
      .patch(`/api/v1/notifications/${received.id}/read`)
      .set('Authorization', `Bearer ${uB.token}`)
      .expect(404);

    // Durable replay via notifications:sync
    const syncAck = await new Promise<{ ok: boolean; events: Array<{ id: string }> }>((resolve) => {
      sockA.emit(WS_EVENTS.NOTIFICATIONS_SYNC_REQUEST, { sinceSequence: '0', limit: 20 }, resolve);
    });
    expect(syncAck.ok).toBe(true);
    expect(syncAck.events.some((e) => e.id === received.id)).toBe(true);

    // Mark read & verify unreadCount drops
    await request(baseUrl)
      .patch(`/api/v1/notifications/${received.id}/read`)
      .set('Authorization', `Bearer ${uA.token}`)
      .expect(200);

    const unread = await request(baseUrl)
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${uA.token}`)
      .expect(200);
    expect(unread.body.data.unreadCount).toBe(0);

    // Session revocation disconnects /notifications immediately
    const disconnectPromise = new Promise<void>((resolve) => {
      sockA.once('disconnect', () => resolve());
    });
    await request(baseUrl)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${uA.token}`)
      .expect(200);
    await expect(disconnectPromise).resolves.toBeUndefined();
  });
});
