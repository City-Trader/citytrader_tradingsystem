import {
  EconomicEventDto,
  EconomicEventStatus,
  EconomicImpact,
} from '@bui-help/shared-types';
import { RichEconomicEvent } from './providers/calendar-providers';

export const CALENDAR_REPOSITORY = Symbol('CALENDAR_REPOSITORY');

export interface CalendarQueryFilter {
  from?: Date;
  to?: Date;
  currency?: string;
  country?: string;
  impact?: EconomicImpact;
  category?: string;
  status?: EconomicEventStatus;
  page: number;
  limit: number;
}

export interface UpsertCalendarEventResult {
  event: EconomicEventDto;
  created: boolean;
  versionChanged: boolean;
  statusChanged: boolean;
  scheduleChanged: boolean;
  actualConfirmed: boolean;
}

export interface CalendarRepository {
  upsertEvent(input: RichEconomicEvent): Promise<UpsertCalendarEventResult>;
  listEvents(filter: CalendarQueryFilter): Promise<{ items: EconomicEventDto[]; total: number }>;
  findById(id: string): Promise<EconomicEventDto | null>;
  countAll(): Promise<number>;
}
