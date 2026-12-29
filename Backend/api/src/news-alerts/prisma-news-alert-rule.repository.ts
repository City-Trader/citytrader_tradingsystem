import { EconomicImpact } from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  CreateNewsAlertRuleInput,
  NewsAlertRuleDto,
  NewsAlertRuleRepository,
  UpdateNewsAlertRuleInput,
} from './news-alert-rule-repository.interface';

function mapRule(row: {
  id: string;
  userId: string;
  name: string;
  currencies: string[];
  categories: string[];
  minimumImpact: string;
  reminderOffsetsMinutes: number[];
  channels: string[];
  isEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}): NewsAlertRuleDto {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    currencies: [...row.currencies],
    categories: [...row.categories],
    minimumImpact: row.minimumImpact as EconomicImpact,
    reminderOffsetsMinutes: [...row.reminderOffsetsMinutes],
    channels: [...row.channels],
    isEnabled: row.isEnabled,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class PrismaNewsAlertRuleRepository implements NewsAlertRuleRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async countByUser(userId: string): Promise<number> {
    return this.prisma.newsAlertRule.count({ where: { userId } });
  }

  public async listByUser(userId: string): Promise<NewsAlertRuleDto[]> {
    const rows = await this.prisma.newsAlertRule.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(mapRule);
  }

  public async listAllEnabled(): Promise<NewsAlertRuleDto[]> {
    const rows = await this.prisma.newsAlertRule.findMany({
      where: { isEnabled: true },
    });
    return rows.map(mapRule);
  }

  public async findByIdForUser(id: string, userId: string): Promise<NewsAlertRuleDto | null> {
    const row = await this.prisma.newsAlertRule.findFirst({ where: { id, userId } });
    return row ? mapRule(row) : null;
  }

  public async create(input: CreateNewsAlertRuleInput): Promise<NewsAlertRuleDto> {
    const created = await this.prisma.newsAlertRule.create({
      data: {
        userId: input.userId,
        name: input.name,
        currencies: input.currencies,
        categories: input.categories,
        minimumImpact: input.minimumImpact,
        reminderOffsetsMinutes: input.reminderOffsetsMinutes,
        channels: input.channels,
        isEnabled: input.isEnabled,
      },
    });
    return mapRule(created);
  }

  public async createIfUnderLimit(
    input: CreateNewsAlertRuleInput,
    maxRules: number,
  ): Promise<NewsAlertRuleDto | null> {
    return this.prisma.$transaction(async (tx) => {
      // Serialize per-user rule creation so concurrent requests cannot bypass maxRules.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`news_alert_rules:${input.userId}`}))`;
      const existingCount = await tx.newsAlertRule.count({ where: { userId: input.userId } });
      if (existingCount >= maxRules) {
        return null;
      }
      const created = await tx.newsAlertRule.create({
        data: {
          userId: input.userId,
          name: input.name,
          currencies: input.currencies,
          categories: input.categories,
          minimumImpact: input.minimumImpact,
          reminderOffsetsMinutes: input.reminderOffsetsMinutes,
          channels: input.channels,
          isEnabled: input.isEnabled,
        },
      });
      return mapRule(created);
    });
  }

  public async updateForUser(
    id: string,
    userId: string,
    patch: UpdateNewsAlertRuleInput,
  ): Promise<NewsAlertRuleDto | null> {
    const existing = await this.prisma.newsAlertRule.findFirst({ where: { id, userId } });
    if (!existing) return null;
    const updated = await this.prisma.newsAlertRule.update({
      where: { id },
      data: {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.currencies !== undefined ? { currencies: patch.currencies } : {}),
        ...(patch.categories !== undefined ? { categories: patch.categories } : {}),
        ...(patch.minimumImpact !== undefined ? { minimumImpact: patch.minimumImpact } : {}),
        ...(patch.reminderOffsetsMinutes !== undefined
          ? { reminderOffsetsMinutes: patch.reminderOffsetsMinutes }
          : {}),
        ...(patch.channels !== undefined ? { channels: patch.channels } : {}),
        ...(patch.isEnabled !== undefined ? { isEnabled: patch.isEnabled } : {}),
      },
    });
    return mapRule(updated);
  }

  public async deleteForUser(id: string, userId: string): Promise<boolean> {
    const res = await this.prisma.newsAlertRule.deleteMany({ where: { id, userId } });
    return res.count > 0;
  }
}
