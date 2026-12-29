import {
  ErrorCode,
  IBVerificationStatus,
  RoleName,
} from '@bui-help/shared-types';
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

describe('Phase 3: IB Verification, Admin Review, RBAC & Audit (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let emailProvider: TestEmailProvider;
  let identityRepo: IdentityRepository;
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const strongPass = 'StrongPass!2026';

  const userAEmail = `ib-a-${runId}@example.com`;
  const userBEmail = `ib-b-${runId}@example.com`;
  const adminEmail = `ib-admin-${runId}@example.com`;

  async function registerAndVerify(email: string, fullName: string) {
    const reg = await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ fullName, email, password: strongPass })
      .expect(201);
    const msg = emailProvider.getLatestFor(email, 'EMAIL_VERIFICATION');
    expect(msg?.testToken).toBeTruthy();
    await request(baseUrl)
      .post('/api/v1/auth/email/verify')
      .send({ token: msg!.testToken })
      .expect(200);
    return reg.body.data.user as { id: string; email: string };
  }

  async function login(email: string) {
    const res = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email, password: strongPass })
      .expect(200);
    return {
      accessToken: res.body.data.accessToken as string,
      user: res.body.data.user as { id: string; roles: RoleName[] },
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
        if (keys.length > 0) {
          await client.del(...keys);
        }
      }
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('executes full IB verification workflow, RBAC, concurrent review safety, conflict check, revocation, and audit logging', async () => {
    await registerAndVerify(userAEmail, 'Trader A');
    await registerAndVerify(userBEmail, 'Trader B');
    const adminUser = await registerAndVerify(adminEmail, 'Ops Admin');
    await identityRepo.assignRole(adminUser.id, RoleName.ADMIN);

    const authA = await login(userAEmail);
    const authB = await login(userBEmail);
    const authAdmin = await login(adminEmail);

    const sharedMt5Id = `88${Date.now().toString().slice(-7)}`;

    // Reject MT5 trading password field on IB submission
    await request(baseUrl)
      .post('/api/v1/ib/verify')
      .set('Authorization', `Bearer ${authA.accessToken}`)
      .send({
        mt5AccountId: sharedMt5Id,
        brokerServer: 'Example-MT5-Server',
        email: userAEmail,
        tradingPassword: 'MUST_BE_REJECTED',
      })
      .expect(400);

    // User A submits IB verification -> PENDING
    const subA = await request(baseUrl)
      .post('/api/v1/ib/verify')
      .set('Authorization', `Bearer ${authA.accessToken}`)
      .send({
        mt5AccountId: sharedMt5Id,
        brokerServer: 'Example-MT5-Server',
        email: userAEmail,
      })
      .expect(201);
    expect(subA.body.data.status).toBe(IBVerificationStatus.PENDING);
    expect(subA.body.data.verificationMethod).toBe('MANUAL_ADMIN_REVIEW');
    const verIdA = subA.body.data.id as string;

    // Duplicate PENDING blocked
    const dupSub = await request(baseUrl)
      .post('/api/v1/ib/verify')
      .set('Authorization', `Bearer ${authA.accessToken}`)
      .send({
        mt5AccountId: sharedMt5Id,
        brokerServer: 'Example-MT5-Server',
        email: userAEmail,
      })
      .expect(409);
    expect(dupSub.body.error.code).toBe(ErrorCode.IB_ALREADY_PENDING);

    // User B cannot see User A's verification via /ib/status
    const statusB = await request(baseUrl)
      .get('/api/v1/ib/status')
      .set('Authorization', `Bearer ${authB.accessToken}`)
      .expect(200);
    expect(statusB.body.data.status).toBe('NONE');

    // Normal USER forbidden from all admin endpoints
    await request(baseUrl)
      .get('/api/v1/admin/ib-verifications')
      .set('Authorization', `Bearer ${authA.accessToken}`)
      .expect(403);
    await request(baseUrl)
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${authA.accessToken}`)
      .expect(403);
    await request(baseUrl)
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', `Bearer ${authA.accessToken}`)
      .expect(403);

    // Concurrent approve & reject race -> strictly 1 succeeds, 1 gets 409 INVALID_IB_TRANSITION
    const [approveRes, rejectRes] = await Promise.all([
      request(baseUrl)
        .post(`/api/v1/admin/ib-verifications/${verIdA}/approve`)
        .set('Authorization', `Bearer ${authAdmin.accessToken}`)
        .send({ evidenceReference: 'IB-PORTAL-REF-001', notes: 'Confirmed on IB report.' }),
      request(baseUrl)
        .post(`/api/v1/admin/ib-verifications/${verIdA}/reject`)
        .set('Authorization', `Bearer ${authAdmin.accessToken}`)
        .send({ reason: 'Race condition rejection test.' }),
    ]);
    expect([approveRes.status, rejectRes.status].sort((a, b) => a - b)).toEqual([200, 409]);

    let activeVerId = verIdA;
    if (approveRes.status !== 200) {
      const resub = await request(baseUrl)
        .post('/api/v1/ib/verify')
        .set('Authorization', `Bearer ${authA.accessToken}`)
        .send({
          mt5AccountId: sharedMt5Id,
          brokerServer: 'Example-MT5-Server',
          email: userAEmail,
        })
        .expect(201);
      activeVerId = resub.body.data.id as string;
      await request(baseUrl)
        .post(`/api/v1/admin/ib-verifications/${activeVerId}/approve`)
        .set('Authorization', `Bearer ${authAdmin.accessToken}`)
        .send({ evidenceReference: 'IB-PORTAL-REF-002' })
        .expect(200);
    }

    // Verify User A now has IB_VERIFIED_MEMBER role & entitlements, NEVER tradeExecution/ADMIN
    const meA = await request(baseUrl)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${authA.accessToken}`)
      .expect(200);
    expect(meA.body.data.roles).toContain(RoleName.IB_VERIFIED_MEMBER);
    expect(meA.body.data.roles).not.toContain(RoleName.ADMIN);
    expect(meA.body.data.ibStatus).toBe(IBVerificationStatus.VERIFIED);
    expect(meA.body.data.entitlements.memberChartAccess).toBe(true);
    expect(meA.body.data.entitlements.tradeExecution).toBe(false);

    // User B cannot claim User A's verified account (no owner leak)
    const conflict = await request(baseUrl)
      .post('/api/v1/ib/verify')
      .set('Authorization', `Bearer ${authB.accessToken}`)
      .send({
        mt5AccountId: sharedMt5Id,
        brokerServer: 'Example-MT5-Server',
        email: userBEmail,
      })
      .expect(409);
    expect(conflict.body.error.code).toBe(ErrorCode.IB_ACCOUNT_CONFLICT);
    expect(JSON.stringify(conflict.body)).not.toContain(userAEmail);

    // Admin revokes User A's membership -> entitlements immediately removed
    await request(baseUrl)
      .post(`/api/v1/admin/ib-verifications/${activeVerId}/revoke`)
      .set('Authorization', `Bearer ${authAdmin.accessToken}`)
      .send({ reason: 'Account moved out of IB group.' })
      .expect(200);

    const meARevoked = await request(baseUrl)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${authA.accessToken}`)
      .expect(200);
    expect(meARevoked.body.data.roles).not.toContain(RoleName.IB_VERIFIED_MEMBER);
    // Product requirement change: verified-email users keep chart access without IB verification;
    // customSignals / VIP remains false unless granted independent VIP_MEMBER role.
    expect(meARevoked.body.data.entitlements.memberChartAccess).toBe(true);
    expect(meARevoked.body.data.entitlements.customSignals).toBe(false);
    expect(meARevoked.body.data.entitlements.tradeExecution).toBe(false);

    // Invalid transition after REVOKED -> approve blocked
    await request(baseUrl)
      .post(`/api/v1/admin/ib-verifications/${activeVerId}/approve`)
      .set('Authorization', `Bearer ${authAdmin.accessToken}`)
      .send({ evidenceReference: 'SHOULD-FAIL' })
      .expect(409);

    // Check admin endpoints & audit logs contain ZERO raw passwords/tokens
    const adminList = await request(baseUrl)
      .get('/api/v1/admin/ib-verifications?page=1&limit=10')
      .set('Authorization', `Bearer ${authAdmin.accessToken}`)
      .expect(200);
    expect(adminList.body.meta.total).toBeGreaterThanOrEqual(1);

    const adminUsers = await request(baseUrl)
      .get('/api/v1/admin/users?page=1&limit=10')
      .set('Authorization', `Bearer ${authAdmin.accessToken}`)
      .expect(200);
    expect(JSON.stringify(adminUsers.body.data)).not.toContain('passwordHash');

    const audits = await request(baseUrl)
      .get('/api/v1/admin/audit-logs?limit=100')
      .set('Authorization', `Bearer ${authAdmin.accessToken}`)
      .expect(200);
    const actions = new Set((audits.body.data as Array<{ action: string }>).map((a) => a.action));
    expect(actions.has('IB_VERIFICATION_SUBMITTED')).toBe(true);
    expect(actions.has('IB_VERIFICATION_APPROVED')).toBe(true);
    expect(actions.has('IB_VERIFICATION_REVOKED')).toBe(true);
    expect(actions.has('ACCESS_DENIED')).toBe(true);
    const auditBlob = JSON.stringify(audits.body.data);
    expect(auditBlob).not.toContain(strongPass);
    expect(auditBlob).not.toContain(authA.accessToken);
  });
});
