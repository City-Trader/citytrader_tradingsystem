import { EconomicImpact } from '@bui-help/shared-types';

export const ECONOMIC_CALENDAR_PROVIDER = Symbol('ECONOMIC_CALENDAR_PROVIDER');

export interface NormalizedEconomicEvent {
  provider: string;
  externalEventId: string;
  name: string;
  country: string;
  currency: string;
  impact: EconomicImpact;
  scheduledAtUtc: string;
  actual: string | null;
  forecast: string | null;
  previous: string | null;
}

/**
 * Economic Calendar Provider contract (Phase 6).
 */
export interface EconomicCalendarProvider {
  readonly providerName: string;
  readonly isConfigured: boolean;
  fetchEvents(fromUtc: Date, toUtc: Date): Promise<NormalizedEconomicEvent[]>;
}
