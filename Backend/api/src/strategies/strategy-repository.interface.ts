import {
  StrategyExecutionMode,
  StrategyStatus,
  StrategyVersionDto,
  Timeframe,
} from '@bui-help/shared-types';

export const STRATEGY_REPOSITORY = Symbol('STRATEGY_REPOSITORY');

export interface CreateStrategyVersionInput {
  code: string;
  version: string;
  name: string;
  description?: string | null;
  symbols: string[];
  timeframes: Timeframe[];
  executionMode: StrategyExecutionMode;
  simulationOnly: boolean;
  requiresOwnerRules: boolean;
  isTestFixture: boolean;
  configJson: Record<string, unknown>;
}

export interface StrategyRepository {
  findAll(): Promise<StrategyVersionDto[]>;
  findById(id: string): Promise<StrategyVersionDto | null>;
  findByCodeAndVersion(code: string, version: string): Promise<StrategyVersionDto | null>;
  findActive(): Promise<StrategyVersionDto[]>;
  create(input: CreateStrategyVersionInput): Promise<StrategyVersionDto>;
  approve(id: string, approvedById: string, approvedAt: Date): Promise<StrategyVersionDto | null>;
  setActiveStatus(
    id: string,
    status: StrategyStatus,
    isActive: boolean,
  ): Promise<StrategyVersionDto | null>;
}
