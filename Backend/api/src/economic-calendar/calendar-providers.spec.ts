import { EconomicEventStatus, EconomicImpact, ErrorCode } from '@bui-help/shared-types';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { MemoryCalendarRepository } from './memory-calendar.repository';
import {
  mapTradingEconomicsImportance,
  normalizeTradingEconomicsItem,
  TradingEconomicsCalendarProvider,
} from './providers/calendar-providers';

describe('Economic calendar normalization, safety & deduplication', () => {
  it('maps Trading Economics numeric Importance explicitly and defaults unknowns to UNKNOWN', () => {
    expect(mapTradingEconomicsImportance(1)).toBe(EconomicImpact.LOW);
    expect(mapTradingEconomicsImportance(2)).toBe(EconomicImpact.MEDIUM);
    expect(mapTradingEconomicsImportance(3)).toBe(EconomicImpact.HIGH);
    expect(mapTradingEconomicsImportance(0)).toBe(EconomicImpact.UNKNOWN);
    expect(mapTradingEconomicsImportance(99)).toBe(EconomicImpact.UNKNOWN);
    expect(mapTradingEconomicsImportance(null)).toBe(EconomicImpact.UNKNOWN);
  });

  it('keeps missing Actual/Forecast/Previous as null and parses Date as UTC', () => {
    const ev = normalizeTradingEconomicsItem({
      CalendarId: '319098',
      Date: '2026-12-30T13:30:00',
      Country: 'United States',
      Category: 'Inflation Rate',
      Event: 'CPI YoY',
      Currency: 'USD',
      Importance: 3,
      Actual: '',
      Forecast: '2.7%',
      Previous: '2.6%',
      Revised: '',
      Unit: '%',
      SourceURL: 'https://www.bls.gov/',
    });
    expect(ev).not.toBeNull();
    expect(ev!.scheduledAtUtc).toBe('2026-12-30T13:30:00.000Z');
    expect(ev!.actual).toBeNull();
    expect(ev!.revisedPrevious).toBeNull();
    expect(ev!.status).toBe(EconomicEventStatus.SCHEDULED);
    expect(ev!.isSimulated).toBe(false);
  });

  it('fails honestly with PROVIDER_NOT_CONFIGURED when Trading Economics API key is missing', async () => {
    const config = {
      tradingEconomicsApiKey: '',
      calendarRequestTimeoutMs: 5000,
    } as unknown as AppConfigService;
    const provider = new TradingEconomicsCalendarProvider(config);
    expect(provider.isConfigured).toBe(false);
    await expect(
      provider.fetchRichEvents(new Date(), new Date(Date.now() + 86_400_000)),
    ).rejects.toMatchObject({ code: ErrorCode.PROVIDER_NOT_CONFIGURED });
  });

  it('deduplicates by provider+externalId and bumps version on schedule or actual revision', async () => {
    const repo = new MemoryCalendarRepository();
    const base = {
      provider: 'MOCK',
      externalEventId: 'evt-1',
      name: '[SIMULATED] US CPI',
      country: 'United States',
      currency: 'USD',
      category: 'CPI',
      impact: EconomicImpact.HIGH,
      status: EconomicEventStatus.SCHEDULED,
      scheduledAtUtc: '2026-12-30T13:30:00.000Z',
      actual: null,
      forecast: '2.7%',
      previous: '2.6%',
      revisedPrevious: null,
      unit: '%',
      sourceUrl: null,
      sourceTimezone: 'UTC',
      isSimulated: true,
      rawPayloadJson: null,
    };
    const r1 = await repo.upsertEvent(base);
    expect(r1.created).toBe(true);
    expect(r1.event.version).toBe(1);

    const r2 = await repo.upsertEvent(base);
    expect(r2.created).toBe(false);
    expect(r2.versionChanged).toBe(false);
    expect(r2.event.version).toBe(1);

    const r3 = await repo.upsertEvent({
      ...base,
      status: EconomicEventStatus.RELEASED,
      actual: '2.8%',
    });
    expect(r3.versionChanged).toBe(true);
    expect(r3.actualConfirmed).toBe(true);
    expect(r3.event.version).toBe(2);
    expect(await repo.countAll()).toBe(1);

    // Ensure AppException type usage doesn't regress
    expect(new AppException(ErrorCode.PROVIDER_UNAVAILABLE, 'x', 503).code).toBe(ErrorCode.PROVIDER_UNAVAILABLE);
  });
});
