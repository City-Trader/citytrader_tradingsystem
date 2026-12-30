import {
  EconomicCalendarProviderType,
  EconomicEventStatus,
  EconomicImpact,
  ErrorCode,
} from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  EconomicCalendarProvider,
  NormalizedEconomicEvent,
} from '../../broker/interfaces/economic-calendar-provider.interface';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';

export interface RichEconomicEvent extends NormalizedEconomicEvent {
  category: string;
  status: EconomicEventStatus;
  revisedPrevious: string | null;
  unit: string | null;
  sourceUrl: string | null;
  sourceTimezone: string | null;
  isSimulated: boolean;
  rawPayloadJson: Record<string, unknown> | null;
}

export interface RichEconomicCalendarProvider extends EconomicCalendarProvider {
  readonly providerType: EconomicCalendarProviderType;
  readonly isSimulated: boolean;
  fetchRichEvents(fromUtc: Date, toUtc: Date): Promise<RichEconomicEvent[]>;
}

/**
 * Deterministic mock economic calendar provider for development and CI.
 * Always marked `isSimulated: true`. Never presented as confirmed real-world releases.
 */
@Injectable()
export class MockEconomicCalendarProvider implements RichEconomicCalendarProvider {
  public readonly providerName = 'MOCK';
  public readonly providerType = EconomicCalendarProviderType.MOCK;
  public readonly isConfigured = true;
  public readonly isSimulated = true;

  public async fetchEvents(fromUtc: Date, toUtc: Date): Promise<NormalizedEconomicEvent[]> {
    const rich = await this.fetchRichEvents(fromUtc, toUtc);
    return rich.map((e) => ({
      provider: e.provider,
      externalEventId: e.externalEventId,
      name: e.name,
      country: e.country,
      currency: e.currency,
      impact: e.impact,
      scheduledAtUtc: e.scheduledAtUtc,
      actual: e.actual,
      forecast: e.forecast,
      previous: e.previous,
    }));
  }

  public async fetchRichEvents(fromUtc: Date, toUtc: Date): Promise<RichEconomicEvent[]> {
    const anchorMs = Math.max(Date.now(), fromUtc.getTime());
    const base = new Date(anchorMs);
    base.setUTCSeconds(0, 0);

    const events: RichEconomicEvent[] = [
      {
        provider: 'MOCK',
        externalEventId: 'mock-us-cpi-yoy-01',
        name: '[SIMULATED] US CPI YoY',
        country: 'United States',
        currency: 'USD',
        category: 'CPI',
        impact: EconomicImpact.HIGH,
        status: EconomicEventStatus.SCHEDULED,
        scheduledAtUtc: new Date(base.getTime() + 45 * 60_000).toISOString(),
        actual: null,
        forecast: '2.7%',
        previous: '2.6%',
        revisedPrevious: null,
        unit: '%',
        sourceUrl: null,
        sourceTimezone: 'UTC',
        isSimulated: true,
        rawPayloadJson: { mockFixture: true, category: 'CPI' },
      },
      {
        provider: 'MOCK',
        externalEventId: 'mock-us-nfp-01',
        name: '[SIMULATED] US Non-Farm Payrolls',
        country: 'United States',
        currency: 'USD',
        category: 'NFP',
        impact: EconomicImpact.HIGH,
        status: EconomicEventStatus.SCHEDULED,
        scheduledAtUtc: new Date(base.getTime() + 3 * 3600_000).toISOString(),
        actual: null,
        forecast: '185K',
        previous: '176K',
        revisedPrevious: '172K',
        unit: 'K',
        sourceUrl: null,
        sourceTimezone: 'UTC',
        isSimulated: true,
        rawPayloadJson: { mockFixture: true, category: 'NFP' },
      },
      {
        provider: 'MOCK',
        externalEventId: 'mock-us-fomc-01',
        name: '[SIMULATED] FOMC Rate Decision',
        country: 'United States',
        currency: 'USD',
        category: 'FOMC',
        impact: EconomicImpact.HIGH,
        status: EconomicEventStatus.SCHEDULED,
        scheduledAtUtc: new Date(base.getTime() + 24 * 3600_000).toISOString(),
        actual: null,
        forecast: '4.25%',
        previous: '4.25%',
        revisedPrevious: null,
        unit: '%',
        sourceUrl: null,
        sourceTimezone: 'UTC',
        isSimulated: true,
        rawPayloadJson: { mockFixture: true, category: 'FOMC' },
      },
      {
        provider: 'MOCK',
        externalEventId: 'mock-us-ppi-01',
        name: '[SIMULATED] US PPI MoM',
        country: 'United States',
        currency: 'USD',
        category: 'PPI',
        impact: EconomicImpact.MEDIUM,
        status: EconomicEventStatus.RELEASED,
        scheduledAtUtc: new Date(base.getTime() - 2 * 3600_000).toISOString(),
        actual: '0.2%',
        forecast: '0.3%',
        previous: '0.2%',
        revisedPrevious: null,
        unit: '%',
        sourceUrl: null,
        sourceTimezone: 'UTC',
        isSimulated: true,
        rawPayloadJson: { mockFixture: true, category: 'PPI' },
      },
      {
        provider: 'MOCK',
        externalEventId: 'mock-eu-gdp-01',
        name: '[SIMULATED] Euro Area GDP QoQ',
        country: 'Euro Area',
        currency: 'EUR',
        category: 'GDP',
        impact: EconomicImpact.LOW,
        status: EconomicEventStatus.SCHEDULED,
        scheduledAtUtc: new Date(base.getTime() + 6 * 3600_000).toISOString(),
        actual: null,
        forecast: '0.3%',
        previous: '0.2%',
        revisedPrevious: null,
        unit: '%',
        sourceUrl: null,
        sourceTimezone: 'UTC',
        isSimulated: true,
        rawPayloadJson: { mockFixture: true, category: 'GDP' },
      },
    ];

    return events.filter((ev) => {
      const t = new Date(ev.scheduledAtUtc).getTime();
      return t >= fromUtc.getTime() && t <= toUtc.getTime();
    });
  }
}

/**
 * Manual admin-only calendar provider boundary. Events are pushed via admin upsert endpoints.
 */
@Injectable()
export class ManualImportCalendarProvider implements RichEconomicCalendarProvider {
  public readonly providerName = 'MANUAL_IMPORT';
  public readonly providerType = EconomicCalendarProviderType.MANUAL_IMPORT;
  public readonly isConfigured = true;
  public readonly isSimulated = false;

  public async fetchEvents(): Promise<NormalizedEconomicEvent[]> {
    return [];
  }

  public async fetchRichEvents(): Promise<RichEconomicEvent[]> {
    return [];
  }
}

/**
 * Official Trading Economics Calendar API adapter.
 * - Uses hardcoded trusted base URL `https://api.tradingeconomics.com` (SSRF-safe).
 * - Maps official numeric `Importance` (1=LOW, 2=MEDIUM, 3=HIGH, else UNKNOWN).
 * - Converts empty string values to null (never fabricates zero).
 * - Rejects cleanly with PROVIDER_NOT_CONFIGURED when API key is missing.
 */
const TE_TRUSTED_ORIGIN = 'https://api.tradingeconomics.com';

export function mapTradingEconomicsImportance(raw: unknown): EconomicImpact {
  if (raw === 1 || raw === '1') return EconomicImpact.LOW;
  if (raw === 2 || raw === '2') return EconomicImpact.MEDIUM;
  if (raw === 3 || raw === '3') return EconomicImpact.HIGH;
  return EconomicImpact.UNKNOWN;
}

function cleanTeValue(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  return s === '' ? null : s;
}

export function normalizeTradingEconomicsItem(raw: Record<string, unknown>): RichEconomicEvent | null {
  const calendarId = cleanTeValue(raw.CalendarId);
  const dateStr = cleanTeValue(raw.Date);
  const eventName = cleanTeValue(raw.Event);
  const country = cleanTeValue(raw.Country);
  if (!calendarId || !dateStr || !eventName || !country) return null;

  const isoUtc = dateStr.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(dateStr) ? dateStr : `${dateStr}Z`;
  const parsedDate = new Date(isoUtc);
  if (Number.isNaN(parsedDate.getTime())) return null;

  const actual = cleanTeValue(raw.Actual);
  const revised = cleanTeValue(raw.Revised);
  const status = actual
    ? revised
      ? EconomicEventStatus.REVISED
      : EconomicEventStatus.RELEASED
    : EconomicEventStatus.SCHEDULED;

  const rawSourceUrl = cleanTeValue(raw.SourceURL);
  const safeSourceUrl =
    rawSourceUrl && /^https:\/\//i.test(rawSourceUrl) ? rawSourceUrl.slice(0, 512) : null;

  return {
    provider: EconomicCalendarProviderType.TRADING_ECONOMICS,
    externalEventId: calendarId,
    name: eventName.slice(0, 255),
    country: country.slice(0, 64),
    currency: (cleanTeValue(raw.Currency) ?? 'UNKNOWN').toUpperCase().slice(0, 16),
    category: (cleanTeValue(raw.Category) ?? 'UNKNOWN').toUpperCase().slice(0, 64),
    impact: mapTradingEconomicsImportance(raw.Importance),
    status,
    scheduledAtUtc: parsedDate.toISOString(),
    actual,
    forecast: cleanTeValue(raw.Forecast),
    previous: cleanTeValue(raw.Previous),
    revisedPrevious: revised,
    unit: cleanTeValue(raw.Unit),
    sourceUrl: safeSourceUrl,
    sourceTimezone: 'UTC',
    isSimulated: false,
    rawPayloadJson: raw,
  };
}

@Injectable()
export class TradingEconomicsCalendarProvider implements RichEconomicCalendarProvider {
  public readonly providerName = 'TRADING_ECONOMICS';
  public readonly providerType = EconomicCalendarProviderType.TRADING_ECONOMICS;
  public readonly isSimulated = false;

  constructor(private readonly config: AppConfigService) {}

  public get isConfigured(): boolean {
    return Boolean(this.config.tradingEconomicsApiKey);
  }

  public async fetchEvents(fromUtc: Date, toUtc: Date): Promise<NormalizedEconomicEvent[]> {
    const rich = await this.fetchRichEvents(fromUtc, toUtc);
    return rich.map((e) => ({
      provider: e.provider,
      externalEventId: e.externalEventId,
      name: e.name,
      country: e.country,
      currency: e.currency,
      impact: e.impact,
      scheduledAtUtc: e.scheduledAtUtc,
      actual: e.actual,
      forecast: e.forecast,
      previous: e.previous,
    }));
  }

  public async fetchRichEvents(fromUtc: Date, toUtc: Date): Promise<RichEconomicEvent[]> {
    if (!this.isConfigured) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        'TRADING_ECONOMICS_API_KEY is not configured. Official economic calendar sync is unavailable.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const fromDay = fromUtc.toISOString().slice(0, 10);
    const toDay = toUtc.toISOString().slice(0, 10);
    const url = new URL(`${TE_TRUSTED_ORIGIN}/calendar/country/all/${fromDay}/${toDay}`);
    if (url.toString().length > 260) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Trading Economics request URL exceeded the 260-character provider limit.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.calendarRequestTimeoutMs);
    try {
      const res = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Client ${this.config.tradingEconomicsApiKey}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (res.status === 429) {
        throw new AppException(
          ErrorCode.RATE_LIMITED,
          'Economic calendar provider rate limit exceeded.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (!res.ok) {
        throw new AppException(
          ErrorCode.PROVIDER_UNAVAILABLE,
          `Economic calendar provider returned HTTP ${res.status}.`,
          HttpStatus.BAD_GATEWAY,
        );
      }
      const body = (await res.json()) as unknown;
      if (!Array.isArray(body)) {
        throw new AppException(
          ErrorCode.PROVIDER_UNAVAILABLE,
          'Economic calendar provider returned unexpected payload shape.',
          HttpStatus.BAD_GATEWAY,
        );
      }
      const out: RichEconomicEvent[] = [];
      for (const row of body) {
        if (typeof row === 'object' && row !== null) {
          const norm = normalizeTradingEconomicsItem(row as Record<string, unknown>);
          if (norm) out.push(norm);
        }
      }
      return out;
    } catch (err) {
      if (err instanceof AppException) throw err;
      throw new AppException(
        ErrorCode.PROVIDER_UNAVAILABLE,
        err instanceof Error ? `Calendar provider unreachable: ${err.message}` : 'Calendar provider failed.',
        HttpStatus.BAD_GATEWAY,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
