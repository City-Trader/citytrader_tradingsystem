import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  CreateNewsAlertRuleInput,
  NewsAlertRuleDto,
  NewsAlertRuleRepository,
  UpdateNewsAlertRuleInput,
} from './news-alert-rule-repository.interface';

@Injectable()
export class MemoryNewsAlertRuleRepository implements NewsAlertRuleRepository {
  private readonly rules = new Map<string, NewsAlertRuleDto>();

  public async countByUser(userId: string): Promise<number> {
    let count = 0;
    for (const r of this.rules.values()) {
      if (r.userId === userId) count += 1;
    }
    return count;
  }

  public async listByUser(userId: string): Promise<NewsAlertRuleDto[]> {
    return Array.from(this.rules.values())
      .filter((r) => r.userId === userId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((r) => ({ ...r, currencies: [...r.currencies], categories: [...r.categories], reminderOffsetsMinutes: [...r.reminderOffsetsMinutes], channels: [...r.channels] }));
  }

  public async listAllEnabled(): Promise<NewsAlertRuleDto[]> {
    return Array.from(this.rules.values())
      .filter((r) => r.isEnabled)
      .map((r) => ({ ...r, currencies: [...r.currencies], categories: [...r.categories], reminderOffsetsMinutes: [...r.reminderOffsetsMinutes], channels: [...r.channels] }));
  }

  public async findByIdForUser(id: string, userId: string): Promise<NewsAlertRuleDto | null> {
    const found = this.rules.get(id);
    if (!found || found.userId !== userId) return null;
    return { ...found, currencies: [...found.currencies], categories: [...found.categories], reminderOffsetsMinutes: [...found.reminderOffsetsMinutes], channels: [...found.channels] };
  }

  public async create(input: CreateNewsAlertRuleInput): Promise<NewsAlertRuleDto> {
    const now = new Date().toISOString();
    const rule: NewsAlertRuleDto = {
      id: randomUUID(),
      userId: input.userId,
      name: input.name,
      currencies: [...input.currencies],
      categories: [...input.categories],
      minimumImpact: input.minimumImpact,
      reminderOffsetsMinutes: [...input.reminderOffsetsMinutes],
      channels: [...input.channels],
      isEnabled: input.isEnabled,
      createdAt: now,
      updatedAt: now,
    };
    this.rules.set(rule.id, rule);
    return { ...rule, currencies: [...rule.currencies], categories: [...rule.categories], reminderOffsetsMinutes: [...rule.reminderOffsetsMinutes], channels: [...rule.channels] };
  }

  public async createIfUnderLimit(
    input: CreateNewsAlertRuleInput,
    maxRules: number,
  ): Promise<NewsAlertRuleDto | null> {
    let count = 0;
    for (const r of this.rules.values()) {
      if (r.userId === input.userId) count += 1;
    }
    if (count >= maxRules) {
      return null;
    }
    return this.create(input);
  }

  public async updateForUser(
    id: string,
    userId: string,
    patch: UpdateNewsAlertRuleInput,
  ): Promise<NewsAlertRuleDto | null> {
    const existing = this.rules.get(id);
    if (!existing || existing.userId !== userId) return null;
    if (patch.name !== undefined) existing.name = patch.name;
    if (patch.currencies !== undefined) existing.currencies = [...patch.currencies];
    if (patch.categories !== undefined) existing.categories = [...patch.categories];
    if (patch.minimumImpact !== undefined) existing.minimumImpact = patch.minimumImpact;
    if (patch.reminderOffsetsMinutes !== undefined) {
      existing.reminderOffsetsMinutes = [...patch.reminderOffsetsMinutes];
    }
    if (patch.channels !== undefined) existing.channels = [...patch.channels];
    if (patch.isEnabled !== undefined) existing.isEnabled = patch.isEnabled;
    existing.updatedAt = new Date().toISOString();
    return { ...existing, currencies: [...existing.currencies], categories: [...existing.categories], reminderOffsetsMinutes: [...existing.reminderOffsetsMinutes], channels: [...existing.channels] };
  }

  public async deleteForUser(id: string, userId: string): Promise<boolean> {
    const existing = this.rules.get(id);
    if (!existing || existing.userId !== userId) return false;
    this.rules.delete(id);
    return true;
  }
}
