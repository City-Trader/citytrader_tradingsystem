import { ErrorCode, JournalTradeDirection } from '@bui-help/shared-types';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { EMAIL_PROVIDER } from '../src/email/email-provider.interface';
import { TestEmailProvider } from '../src/email/email-providers';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../src/redis/event-bus.interface';
import { ConfiguredIoAdapter } from '../src/websocket/configured-io.adapter';

describe('Phase 6: Trading Journal, CSV Import/Export & Analytics (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let emailProvider: TestEmailProvider;
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const pass = 'CityTrader!2026';

  async function registerVerifyLogin(email: string, fullName: string) {
    await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ fullName, email, password: pass })
      .expect(201);
    const msg = emailProvider.getLatestFor(email, 'EMAIL_VERIFICATION');
    await request(baseUrl).post('/api/v1/auth/email/verify').send({ token: msg!.testToken }).expect(200);
    const login = await request(baseUrl).post('/api/v1/auth/login').send({ email, password: pass }).expect(200);
    return login.body.data.accessToken as string;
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

  it('enforces journal IDOR, CSV import preview/confirm dedupe, formula-safe export, honest broker-history 503 & Decimal analytics', async () => {
    const tokenA = await registerVerifyLogin(`p6-jr-a-${runId}@citytrader.example`, 'Journal Trader A');
    const tokenB = await registerVerifyLogin(`p6-jr-b-${runId}@citytrader.example`, 'Journal Trader B');

    // 1. Honest empty analytics state
    const empty = await request(baseUrl)
      .get('/api/v1/analytics/overview')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(empty.body.data.totalClosedTrades).toBe(0);
    expect(empty.body.data.completeness).toBe('EMPTY');
    expect(empty.body.data.trueEquityDrawdown).toBeNull();

    // 2. Honest broker-history unavailable response
    const bh = await request(baseUrl)
      .post('/api/v1/journal/import/broker-history')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(503);
    expect(bh.body.error.code).toBe(ErrorCode.BROKER_HISTORY_NOT_AVAILABLE);

    // 3. Create manual journal entry (include formula-injection title to test CSV export neutralization!)
    const e1 = await request(baseUrl)
      .post('/api/v1/journal/entries')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        symbol: 'XAUUSD',
        direction: JournalTradeDirection.BUY,
        grossProfit: '207.00',
        commission: '-7.00',
        accountCurrency: 'USD',
        initialRiskAmount: '100.00',
        closedAt: '2026-12-20T09:00:00.000Z',
        title: '=CMD|calc',
        notes: 'Followed plan',
        strategyId: 'STRAT_ONE',
      })
      .expect(201);
    expect(e1.body.data.netProfit).toBe('200.0000');
    expect(e1.body.data.realizedRMultiple).toBe('2.0000');

    // IDOR: user B gets 404 on user A's journal entry
    await request(baseUrl)
      .get(`/api/v1/journal/entries/${e1.body.data.id}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    // 4. CSV import preview (1 valid, 1 duplicate in-file, 1 invalid row)
    const csv = [
      'externalTradeId,symbol,direction,netProfit,initialRiskAmount,closedAt,strategyId,notes',
      `csv-1-${runId},XAUUSD,SELL,-100.00,100.00,2026-12-21T14:00:00Z,STRAT_ONE,Stop hit`,
      `csv-1-${runId},XAUUSD,SELL,-100.00,100.00,2026-12-21T14:00:00Z,STRAT_ONE,Duplicate row`,
      `csv-bad-${runId},XAUUSD,HOLD,10.00,100.00,2026-12-22T10:00:00Z,STRAT_ONE,Bad direction`,
    ].join('\n');

    const prev = await request(baseUrl)
      .post('/api/v1/journal/import/preview')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ csvContent: csv, idempotencyKey: `imp-${runId}`, timezone: 'UTC', accountCurrency: 'USD' })
      .expect(200);
    expect(prev.body.data.validRows).toBe(1);
    expect(prev.body.data.duplicateRows).toBe(1);
    expect(prev.body.data.errorRows).toBe(1);

    const conf = await request(baseUrl)
      .post('/api/v1/journal/import/confirm')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ jobId: prev.body.data.id })
      .expect(200);
    expect(conf.body.data.importedRows).toBe(1);

    // Confirming again is idempotent (no duplicate entry created)
    await request(baseUrl)
      .post('/api/v1/journal/import/confirm')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ jobId: prev.body.data.id })
      .expect(200);

    // 5. Analytics reflects exact 2 closed trades (+200, -100 -> winRate 50%, net 100, PF 2.0000)
    const overview = await request(baseUrl)
      .get('/api/v1/analytics/overview?currency=USD')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(overview.body.data.totalClosedTrades).toBe(2);
    expect(overview.body.data.winRatePercent).toBe('50.00');
    expect(overview.body.data.totalNetProfit).toBe('100.0000');
    expect(overview.body.data.profitFactor).toBe('2.0000');
    expect(overview.body.data.maxRealizedPnlDrawdown).toBe('100.0000');

    // User B analytics MUST remain completely empty (user isolation)
    const overviewB = await request(baseUrl)
      .get('/api/v1/analytics/overview?currency=USD')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
    expect(overviewB.body.data.totalClosedTrades).toBe(0);

    // Breakdown endpoints
    await request(baseUrl).get('/api/v1/analytics/pnl-curve?currency=USD').set('Authorization', `Bearer ${tokenA}`).expect(200);
    await request(baseUrl).get('/api/v1/analytics/drawdown?currency=USD').set('Authorization', `Bearer ${tokenA}`).expect(200);
    await request(baseUrl).get('/api/v1/analytics/daily?currency=USD').set('Authorization', `Bearer ${tokenA}`).expect(200);
    await request(baseUrl).get('/api/v1/analytics/weekly?currency=USD').set('Authorization', `Bearer ${tokenA}`).expect(200);
    await request(baseUrl).get('/api/v1/analytics/monthly?currency=USD').set('Authorization', `Bearer ${tokenA}`).expect(200);
    await request(baseUrl).get('/api/v1/analytics/symbols?currency=USD').set('Authorization', `Bearer ${tokenA}`).expect(200);
    await request(baseUrl).get('/api/v1/analytics/strategies?currency=USD').set('Authorization', `Bearer ${tokenA}`).expect(200);
    await request(baseUrl).get('/api/v1/analytics/sessions?currency=USD').set('Authorization', `Bearer ${tokenA}`).expect(200);

    // 6. CSV export neutralizes formula injection
    const exported = await request(baseUrl)
      .get('/api/v1/journal/export')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(exported.text).toContain("'=CMD|calc");
    expect(exported.text).not.toMatch(/,=CMD\|calc/);
  });
});
