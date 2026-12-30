import { EconomicImpact } from '@bui-help/shared-types';

export const NEWS_ALERT_RULE_REPOSITORY = Symbol('NEWS_ALERT_RULE_REPOSITORY');

export interface NewsAlertRuleDto {
  id: string;
  userId: string;
  name: string;
  currencies: string[];
  categories: string[];
  minimumImpact: EconomicImpact;
  reminderOffsetsMinutes: number[];
  channels: string[];
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateNewsAlertRuleInput {
  userId: string;
  name: string;
  currencies: string[];
  categories: string[];
  minimumImpact: EconomicImpact;
  reminderOffsetsMinutes: number[];
  channels: string[];
  isEnabled: boolean;
}

export interface UpdateNewsAlertRuleInput {
  name?: string;
  currencies?: string[];
  categories?: string[];
  minimumImpact?: EconomicImpact;
  reminderOffsetsMinutes?: number[];
  channels?: string[];
  isEnabled?: boolean;
}

export interface NewsAlertRuleRepository {
  countByUser(userId: string): Promise<number>;
  listByUser(userId: string): Promise<NewsAlertRuleDto[]>;
  listAllEnabled(): Promise<NewsAlertRuleDto[]>;
  findByIdForUser(id: string, userId: string): Promise<NewsAlertRuleDto | null>;
  create(input: CreateNewsAlertRuleInput): Promise<NewsAlertRuleDto>;
  /** Atomically enforces the per-user maximum rule count (returns null if limit reached). */
  createIfUnderLimit(
    input: CreateNewsAlertRuleInput,
    maxRules: number,
  ): Promise<NewsAlertRuleDto | null>;
  updateForUser(
    id: string,
    userId: string,
    patch: UpdateNewsAlertRuleInput,
  ): Promise<NewsAlertRuleDto | null>;
  deleteForUser(id: string, userId: string): Promise<boolean>;
}
