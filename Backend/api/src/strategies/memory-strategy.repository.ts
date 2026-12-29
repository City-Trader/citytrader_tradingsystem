import {
  StrategyExecutionMode,
  StrategyStatus,
  StrategyVersionDto,
  Timeframe,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  CreateStrategyVersionInput,
  StrategyRepository,
} from './strategy-repository.interface';

@Injectable()
export class MemoryStrategyRepository implements StrategyRepository {
  private readonly records = new Map<string, StrategyVersionDto>();

  constructor() {
    const now = new Date().toISOString();
    const placeholder: StrategyVersionDto = {
      id: randomUUID(),
      code: 'OWNER_STRATEGY_PLACEHOLDER',
      version: '0.1.0',
      name: 'Placeholder Strategy (Awaiting Owner Rules)',
      description:
        'Inactive placeholder. Do not activate until the project owner supplies and approves exact strategy rules.',
      status: StrategyStatus.DRAFT,
      symbols: ['XAUUSD'],
      timeframes: [Timeframe.M5],
      executionMode: StrategyExecutionMode.CANDLE_CLOSE,
      simulationOnly: true,
      requiresOwnerRules: true,
      isTestFixture: false,
      isActive: false,
      configJson: { status: 'AWAITING_OWNER_STRATEGY_RULES' },
      approvedById: null,
      approvedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(placeholder.id, placeholder);
  }

  public async findAll(): Promise<StrategyVersionDto[]> {
    return Array.from(this.records.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }

  public async findById(id: string): Promise<StrategyVersionDto | null> {
    return this.records.get(id) ?? null;
  }

  public async findByCodeAndVersion(
    code: string,
    version: string,
  ): Promise<StrategyVersionDto | null> {
    for (const r of this.records.values()) {
      if (r.code === code && r.version === version) return r;
    }
    return null;
  }

  public async findActive(): Promise<StrategyVersionDto[]> {
    return Array.from(this.records.values()).filter((r) => r.isActive);
  }

  public async create(input: CreateStrategyVersionInput): Promise<StrategyVersionDto> {
    const existing = await this.findByCodeAndVersion(input.code, input.version);
    if (existing) {
      const err = new Error('Strategy code + version already exists.') as Error & { code?: string };
      err.code = 'P2002';
      throw err;
    }
    const now = new Date().toISOString();
    const record: StrategyVersionDto = {
      id: randomUUID(),
      code: input.code,
      version: input.version,
      name: input.name,
      description: input.description ?? null,
      status: StrategyStatus.DRAFT,
      symbols: [...input.symbols],
      timeframes: [...input.timeframes],
      executionMode: input.executionMode,
      simulationOnly: input.simulationOnly,
      requiresOwnerRules: input.requiresOwnerRules,
      isTestFixture: input.isTestFixture,
      isActive: false,
      configJson: { ...input.configJson },
      approvedById: null,
      approvedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(record.id, record);
    return record;
  }

  public async approve(
    id: string,
    approvedById: string,
    approvedAt: Date,
  ): Promise<StrategyVersionDto | null> {
    const rec = this.records.get(id);
    if (!rec) return null;
    rec.status = StrategyStatus.APPROVED;
    rec.approvedById = approvedById;
    rec.approvedAt = approvedAt.toISOString();
    rec.updatedAt = new Date().toISOString();
    return rec;
  }

  public async setActiveStatus(
    id: string,
    status: StrategyStatus,
    isActive: boolean,
  ): Promise<StrategyVersionDto | null> {
    const rec = this.records.get(id);
    if (!rec) return null;
    rec.status = status;
    rec.isActive = isActive;
    rec.updatedAt = new Date().toISOString();
    return rec;
  }
}
