import {
  ErrorCode,
  RoleName,
  UserStatus,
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
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../src/users/identity-repository.interface';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../src/redis/event-bus.interface';
import { ConfiguredIoAdapter } from '../src/websocket/configured-io.adapter';

function extractCookieValue(setCookieHeader: string[] | string | undefined, name: string): string | null {
  if (!setCookieHeader) return null;
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const raw of list) {
    const firstPart = raw.split(';')[0];
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0 && firstPart.slice(0, eqIdx).trim() === name) {
      const value = firstPart.slice(eqIdx + 1).trim();
      return value || null;
    }
  }
  return null;
}

describe('Phase 3: Auth, RBAC, Sessions, IB Verification & Security (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let emailProvider: TestEmailProvider;
  let identityRepo: IdentityRepository;
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const openSockets: Socket[] = [];

  const cookieName = 'buihelp_refresh_token';
  const userAEmail = `trader-a-${runId}@example.com`;
  const disabledEmail = `disabled-${runId}@example.com`;
  const strongPass = 'StrongPass!2026';
  const newStrongPass = 'UpdatedPass!2027';

  function trackSocket(socket: Socket): Socket {
    openSockets.push(socket);
    return socket;
  }

  async function registerAndVerify(email: string, fullName: string, password = strongPass) {
    const reg = await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ fullName, email, password })
      .expect(201);
    const msg = emailProvider.getLatestFor(email, 'EMAIL_VERIFICATION');
    expect(msg?.testToken).toBeTruthy();
    await request(baseUrl)
      .post('/api/v1/auth/email/verify')
      .send({ token: msg!.testToken })
      .expect(200);
    return reg.body.data.user as { id: string; email: string };
  }

  async function login(email: string, password = strongPass) {
    const res = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const cookie = extractCookieValue(res.headers['set-cookie'], cookieName);
    expect(cookie).toBeTruthy();
    return {
      accessToken: res.body.data.accessToken as string,
      refreshCookie: cookie!,
      user: res.body.data.user as { id: string; roles: RoleName[]; ibStatus: string },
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

  afterEach(() => {
    while (openSockets.length > 0) {
      openSockets.pop()?.disconnect();
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects weak passwords, mass-assigned roles, duplicate registration, and handles email verification replay/cooldown', async () => {
    // Reject role escalation on public registration
    await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Attacker',
        email: `bad-${runId}@example.com`,
        password: strongPass,
        roles: ['ADMIN'],
      })
      .expect(400);

    // Reject weak password
    await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Weak User',
        email: `weak-${runId}@example.com`,
        password: 'password',
      })
      .expect(400);

    // Register User A cleanly
    const regA = await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ fullName: 'Trader A', email: userAEmail.toUpperCase(), password: strongPass })
      .expect(201);
    expect(regA.body.data.user.email).toBe(userAEmail);
    expect(regA.body.data.user.roles).toEqual([RoleName.USER]);
    expect(regA.body.data.user.emailVerified).toBe(false);
    expect(regA.body.data.user.passwordHash).toBeUndefined();
    expect(regA.body.data.verificationToken).toBeUndefined();

    // Concurrent duplicate registration rejected with 409
    const dup = await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ fullName: 'Trader A Dup', email: userAEmail, password: strongPass })
      .expect(409);
    expect(dup.body.error.code).toBe(ErrorCode.EMAIL_ALREADY_REGISTERED);

    // Invalid token rejected
    const badVerify = await request(baseUrl)
      .post('/api/v1/auth/email/verify')
      .send({ token: 'invalid-verification-token-value-12345' })
      .expect(400);
    expect(badVerify.body.error.code).toBe(ErrorCode.VERIFICATION_TOKEN_INVALID);

    // Login while unverified succeeds, resend hits cooldown, IB submit blocked
    const unverifiedLogin = await login(userAEmail);
    await request(baseUrl)
      .post('/api/v1/auth/email/resend')
      .set('Authorization', `Bearer ${unverifiedLogin.accessToken}`)
      .send({})
      .expect(429);

    const ibBlocked = await request(baseUrl)
      .post('/api/v1/ib/verify')
      .set('Authorization', `Bearer ${unverifiedLogin.accessToken}`)
      .send({ mt5AccountId: `569${runId.slice(-6)}`, brokerServer: 'Example-MT5', email: userAEmail })
      .expect(403);
    expect(ibBlocked.body.error.code).toBe(ErrorCode.EMAIL_VERIFICATION_REQUIRED);

    // Verify email with valid token -> replay fails (save token for later tests? no, keep separate login <= 9 total)
    const verifyMsg = emailProvider.getLatestFor(userAEmail, 'EMAIL_VERIFICATION');
    expect(verifyMsg?.testToken).toBeTruthy();

    await request(baseUrl)
      .post('/api/v1/auth/email/verify')
      .send({ token: verifyMsg!.testToken })
      .expect(200);

    const replay = await request(baseUrl)
      .post('/api/v1/auth/email/verify')
      .send({ token: verifyMsg!.testToken })
      .expect(400);
    expect(replay.body.error.code).toBe(ErrorCode.VERIFICATION_TOKEN_INVALID);

    // Keep verified unverifiedLogin active session cookie? It's still valid; logout cleanly via /auth/logout
    await request(baseUrl)
      .post('/api/v1/auth/logout')
      .set('Cookie', `${cookieName}=${unverifiedLogin.refreshCookie}`)
      .expect(200);
  });

  it('enforces login security, refresh rotation, reuse detection, concurrent refresh safety, and CSRF origin checks', async () => {
    // Unknown email & wrong password return identical generic error code
    const unknown = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: `nobody-${runId}@example.com`, password: strongPass })
      .expect(401);
    expect(unknown.body.error.code).toBe(ErrorCode.INVALID_CREDENTIALS);

    const wrongPwd = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: userAEmail, password: 'WrongPassword!123' })
      .expect(401);
    expect(wrongPwd.body.error.code).toBe(ErrorCode.INVALID_CREDENTIALS);

    // Disabled user rejected after password verification
    const disUser = await registerAndVerify(disabledEmail, 'Disabled User');
    await identityRepo.setUserStatus(disUser.id, UserStatus.SUSPENDED);
    const disLogin = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: disabledEmail, password: strongPass })
      .expect(403);
    expect(disLogin.body.error.code).toBe(ErrorCode.ACCOUNT_DISABLED);

    // CSRF untrusted Origin rejected on cookie-authenticated endpoints
    const session1 = await login(userAEmail);
    const csrfBad = await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://attacker.example')
      .set('Cookie', `${cookieName}=${session1.refreshCookie}`)
      .expect(403);
    expect(csrfBad.body.error.code).toBe(ErrorCode.CSRF_ORIGIN_REJECTED);

    // Valid rotation issues new refresh token
    const rot1 = await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `${cookieName}=${session1.refreshCookie}`)
      .expect(200);
    const newCookie = extractCookieValue(rot1.headers['set-cookie'], cookieName)!;
    expect(newCookie).toBeTruthy();
    expect(newCookie).not.toBe(session1.refreshCookie);

    // Concurrent refresh race on the newly rotated cookie -> at most 1 succeeds (never split sessions)
    const [r1, r2] = await Promise.all([
      request(baseUrl).post('/api/v1/auth/refresh').set('Cookie', `${cookieName}=${newCookie}`),
      request(baseUrl).post('/api/v1/auth/refresh').set('Cookie', `${cookieName}=${newCookie}`),
    ]);
    const okCount = [r1, r2].filter((r) => r.status === 200).length;
    expect(okCount).toBeLessThanOrEqual(1);
    const winnerCookie =
      r1.status === 200
        ? extractCookieValue(r1.headers['set-cookie'], cookieName)
        : r2.status === 200
          ? extractCookieValue(r2.headers['set-cookie'], cookieName)
          : null;

    // Reusing the OLD rotated token triggers family revocation!
    const reused = await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${cookieName}=${session1.refreshCookie}`)
      .expect(401);
    expect(reused.body.error.code).toBe(ErrorCode.SESSION_REVOKED);

    // Even the latest winner token in the compromised family is now revoked!
    const afterReuse = await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${cookieName}=${winnerCookie ?? newCookie}`)
      .expect(401);
    expect(afterReuse.body.error.code).toBe(ErrorCode.SESSION_REVOKED);
  });

  it('supports profile allowlist, session revocation, password reset/change, and live WS disconnect on revocation', async () => {
    const auth = await login(userAEmail);

    // Mass-assignment blocked on PATCH /users/me
    await request(baseUrl)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .send({ fullName: 'Trader Alpha', roles: ['ADMIN'] })
      .expect(400);

    const patched = await request(baseUrl)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .send({ fullName: 'Trader Alpha', timezone: 'Asia/Phnom_Penh', preferredLocale: 'km' })
      .expect(200);
    expect(patched.body.data.fullName).toBe('Trader Alpha');
    expect(patched.body.data.timezone).toBe('Asia/Phnom_Penh');

    // Connect live WebSocket with this session token
    const ws = trackSocket(
      io(`${baseUrl}${WS_NAMESPACES.ACCOUNT}`, {
        transports: ['websocket'],
        auth: { token: auth.accessToken },
        reconnection: false,
      }),
    );
    await new Promise((resolve, reject) => {
      ws.once(WS_EVENTS.NAMESPACE_STATUS, resolve);
      ws.once('connect_error', reject);
    });

    const disconnectedPromise = new Promise<string>((resolve) => {
      ws.once('disconnect', (reason) => resolve(reason));
    });

    // Logout revokes current session and drops live WS
    await request(baseUrl)
      .post('/api/v1/auth/logout')
      .set('Cookie', `${cookieName}=${auth.refreshCookie}`)
      .expect(200);

    await disconnectedPromise;

    // Access token from logged-out session is now rejected on REST & WS
    await request(baseUrl)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .expect(401);

    const revokedWs = trackSocket(
      io(`${baseUrl}${WS_NAMESPACES.ACCOUNT}`, {
        transports: ['websocket'],
        auth: { token: auth.accessToken },
        reconnection: false,
      }),
    );
    const revokedErr = await new Promise<Error & { data?: { code?: string } }>((resolve) => {
      revokedWs.once('connect_error', resolve);
    });
    expect(revokedErr.data?.code).toBe(ErrorCode.SESSION_REVOKED);

    // Forgot password returns identical generic 200 for unknown vs known emails
    const fpUnknown = await request(baseUrl)
      .post('/api/v1/auth/forgot-password')
      .send({ email: `unknown-${runId}@example.com` })
      .expect(200);
    const fpKnown = await request(baseUrl)
      .post('/api/v1/auth/forgot-password')
      .send({ email: userAEmail })
      .expect(200);
    expect(fpUnknown.body.data.message).toBe(fpKnown.body.data.message);

    const resetMsg = emailProvider.getLatestFor(userAEmail, 'PASSWORD_RESET');
    expect(resetMsg?.testToken).toBeTruthy();

    await request(baseUrl)
      .post('/api/v1/auth/reset-password')
      .send({ token: resetMsg!.testToken, newPassword: newStrongPass })
      .expect(200);

    // Old password fails, new password works
    await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: userAEmail, password: strongPass })
      .expect(401);
    const freshAuth = await login(userAEmail, newStrongPass);

    // Change password requires currentPassword and restores strongPass
    await request(baseUrl)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${freshAuth.accessToken}`)
      .send({ currentPassword: 'WrongCurrent!1', newPassword: strongPass })
      .expect(401);

    await request(baseUrl)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${freshAuth.accessToken}`)
      .send({ currentPassword: newStrongPass, newPassword: strongPass })
      .expect(200);
  });

  it('enforces strict login rate limiting (429 RATE_LIMITED)', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await request(baseUrl)
        .post('/api/v1/auth/login')
        .send({ email: `rl-${runId}@example.com`, password: 'WrongPassword!1' });
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
  });
});
