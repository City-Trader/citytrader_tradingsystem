import {
  Prisma,
  StrategyStatus as PrismaStrategyStatus,
  SignalStrategyVersion,
} from '@bui-help/database';
import {
  StrategyExecutionMode,
  StrategyStatus,
  StrategyVersionDto,
  Timeframe,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  CreateStrategyVersionInput,
  StrategyRepository,
} from './strategy-repository.interface';

function mapRecord(row: SignalStrategyVersion): StrategyVersionDto {
  return {
    id: row.id,
    code: row.code,
    version: row.version,
    name: row.name,
    description: row.description,
    status: row.status as unknown as StrategyStatus,
    symbols: row.symbols,
    timeframes: row.timeframes as Timeframe[],
    executionMode: row.executionMode as StrategyExecutionMode,
    simulationOnly: row.simulationOnly,
    requiresOwnerRules: row.requiresOwnerRules,
    isTestFixture: row.isTestFixture,
    isActive: row.isActive,
    configJson: (row.configJson ?? {}) as Record<string, unknown>,
    approvedById: row.approvedById,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class PrismaStrategyRepository implements StrategyRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async findAll(): Promise<StrategyVersionDto[]> {
    const rows = await this.prisma.signalStrategyVersion.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(mapRecord);
  }

  public async findById(id: string): Promise<StrategyVersionDto | null> {
    const row = await this.prisma.signalStrategyVersion.findUnique({ where: { id } });
    return row ? mapRecord(row) : null;
  }

  public async findByCodeAndVersion(
    code: string,
    version: string,
  ): Promise<StrategyVersionDto | null> {
    const row = await this.prisma.signalStrategyVersion.findUnique({
      where: { code_version: { code, version } },
    });
    return row ? mapRecord(row) : null;
  }

  public async findActive(): Promise<StrategyVersionDto[]> {
    const rows = await this.prisma.signalStrategyVersion.findMany({
      where: { isActive: true },
    });
    return rows.map(mapRecord);
  }

  public async create(input: CreateStrategyVersionInput): Promise<StrategyVersionDto> {
    const row = await this.prisma.signalStrategyVersion.create({
      data: {
        code: input.code,
        version: input.version,
        name: input.name,
        description: input.description ?? null,
        status: PrismaStrategyStatus.DRAFT,
        symbols: input.symbols,
        timeframes: input.timeframes,
        executionMode: input.executionMode,
        simulationOnly: input.simulationOnly,
        requiresOwnerRules: input.requiresOwnerRules,
        isTestFixture: input.isTestFixture,
        isActive: false,
        configJson: input.configJson as Prisma.InputJsonValue,
      },
    });
    return mapRecord(row);
  }

  public async approve(
    id: string,
    approvedById: string,
    approvedAt: Date,
  ): Promise<StrategyVersionDto | null> {
    const res = await this.prisma.signalStrategyVersion.updateMany({
      where: { id, status: PrismaStrategyStatus.DRAFT },
      data: {
        status: PrismaStrategyStatus.APPROVED,
        approvedById,
        approvedAt,
      },
    });
    if (res.count === 0) return null;
    return this.findById(id);
  }

  public async setActiveStatus(
    id: string,
    status: StrategyStatus,
    isActive: boolean,
  ): Promise<StrategyVersionDto | null> {
    const row = await this.prisma.signalStrategyVersion.update({
      where: { id },
      data: {
        status: status as unknown as PrismaStrategyStatus,
        isActive,
      },
    });
    return mapRecord(row);
  }
}
