import {
  AuditOutcome,
  ErrorCode,
  StrategyExecutionMode,
  StrategyStatus,
  StrategyVersionDto,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { CreateStrategyDto, CreateStrategyVersionDto } from './dto/strategy.dto';
import { DeterministicFixtureStrategy } from './providers/deterministic-fixture.strategy';
import { TradingStrategy } from './providers/strategy-provider.interface';
import { STRATEGY_REPOSITORY, StrategyRepository } from './strategy-repository.interface';

@Injectable()
export class StrategyRegistryService {
  private readonly logger = new Logger(StrategyRegistryService.name);
  private readonly implementations = new Map<string, TradingStrategy>();

  constructor(
    private readonly config: AppConfigService,
    @Inject(STRATEGY_REPOSITORY) private readonly repo: StrategyRepository,
    private readonly audit: AuditService,
    fixtureStrategy: DeterministicFixtureStrategy,
  ) {
    // Only register deterministic fixture strategy outside production.
    if (!config.isProduction) {
      this.registerImplementation(fixtureStrategy);
    }
  }

  public registerImplementation(strategy: TradingStrategy): void {
    if (strategy.isTestFixture && this.config.isProduction) {
      throw new Error('Test fixture strategies are forbidden in production.');
    }
    this.implementations.set(`${strategy.code}@${strategy.version}`, strategy);
  }

  public getImplementation(code: string, version: string): TradingStrategy | null {
    return this.implementations.get(`${code}@${version}`) ?? null;
  }

  public async listStrategies(): Promise<StrategyVersionDto[]> {
    return this.repo.findAll();
  }

  public async getStrategyOrThrow(id: string): Promise<StrategyVersionDto> {
    const rec = await this.repo.findById(id);
    if (!rec) {
      throw new AppException(
        ErrorCode.STRATEGY_NOT_FOUND,
        `Strategy version '${id}' not found.`,
        HttpStatus.NOT_FOUND,
      );
    }
    return rec;
  }

  public async getActiveStrategies(): Promise<StrategyVersionDto[]> {
    return this.repo.findActive();
  }

  public async createStrategy(
    dto: CreateStrategyDto,
    actorUserId: string,
    requestId?: string,
  ): Promise<StrategyVersionDto> {
    if (dto.isTestFixture && this.config.isProduction) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Test fixture strategies cannot be created in production.',
        HttpStatus.FORBIDDEN,
      );
    }
    try {
      const created = await this.repo.create({
        code: dto.code.trim(),
        version: dto.version.trim(),
        name: dto.name.trim(),
        description: dto.description ?? null,
        symbols: dto.symbols.map((s) => s.trim().toUpperCase()),
        timeframes: dto.timeframes,
        executionMode: dto.executionMode ?? StrategyExecutionMode.CANDLE_CLOSE,
        simulationOnly: dto.simulationOnly ?? true,
        requiresOwnerRules: dto.requiresOwnerRules ?? true,
        isTestFixture: dto.isTestFixture ?? false,
        configJson: dto.configJson ?? {},
      });
      await this.audit.log({
        action: 'STRATEGY_CREATED',
        outcome: AuditOutcome.SUCCESS,
        actorUserId,
        resourceType: 'SignalStrategyVersion',
        resourceId: created.id,
        correlationId: requestId ?? 'system',
        metadata: { code: created.code, version: created.version, status: created.status },
      });
      return created;
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          `Strategy '${dto.code}@${dto.version}' already exists.`,
          HttpStatus.CONFLICT,
        );
      }
      throw err;
    }
  }

  public async createVersion(
    baseStrategyId: string,
    dto: CreateStrategyVersionDto,
    actorUserId: string,
    requestId?: string,
  ): Promise<StrategyVersionDto> {
    const base = await this.getStrategyOrThrow(baseStrategyId);
    const created = await this.createStrategy(
      {
        code: base.code,
        version: dto.version,
        name: dto.name ?? base.name,
        description: dto.description ?? base.description ?? undefined,
        symbols: dto.symbols ?? base.symbols,
        timeframes: dto.timeframes ?? base.timeframes,
        executionMode: dto.executionMode ?? base.executionMode,
        simulationOnly: base.simulationOnly,
        requiresOwnerRules: base.requiresOwnerRules,
        isTestFixture: base.isTestFixture,
        configJson: dto.configJson ?? base.configJson,
      },
      actorUserId,
      requestId,
    );
    await this.audit.log({
      action: 'STRATEGY_VERSION_CREATED',
      outcome: AuditOutcome.SUCCESS,
      actorUserId,
      resourceType: 'SignalStrategyVersion',
      resourceId: created.id,
      correlationId: requestId ?? 'system',
      metadata: { baseStrategyId, code: created.code, version: created.version },
    });
    return created;
  }

  public async approveStrategy(
    id: string,
    actorUserId: string,
    requestId?: string,
  ): Promise<StrategyVersionDto> {
    const existing = await this.getStrategyOrThrow(id);
    if (existing.status !== StrategyStatus.DRAFT) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Only DRAFT strategy versions can be approved (current: ${existing.status}).`,
        HttpStatus.CONFLICT,
      );
    }
    if (existing.requiresOwnerRules && !existing.isTestFixture) {
      throw new AppException(
        ErrorCode.STRATEGY_NOT_APPROVED,
        'Strategy still requires owner-supplied trading rules before approval.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const updated = await this.repo.approve(id, actorUserId, new Date());
    if (!updated) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Concurrent status change prevented approval.',
        HttpStatus.CONFLICT,
      );
    }
    await this.audit.log({
      action: 'STRATEGY_APPROVED',
      outcome: AuditOutcome.SUCCESS,
      actorUserId,
      resourceType: 'SignalStrategyVersion',
      resourceId: updated.id,
      correlationId: requestId ?? 'system',
      metadata: { code: updated.code, version: updated.version },
    });
    return updated;
  }

  public async activateStrategy(
    id: string,
    actorUserId: string,
    requestId?: string,
  ): Promise<StrategyVersionDto> {
    const existing = await this.getStrategyOrThrow(id);

    if (existing.isTestFixture) {
      if (this.config.isProduction || !this.config.signalsEnableTestFixtureStrategy) {
        await this.audit.log({
          action: 'ACCESS_DENIED',
          outcome: AuditOutcome.DENIED,
          actorUserId,
          resourceType: 'SignalStrategyVersion',
          resourceId: id,
          correlationId: requestId ?? 'system',
          metadata: { reason: 'TEST_FIXTURE_NOT_ALLOWED' },
        });
        throw new AppException(
          ErrorCode.STRATEGY_NOT_APPROVED,
          'Test fixture strategy activation requires non-production SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY=true.',
          HttpStatus.FORBIDDEN,
        );
      }
    } else {
      if (existing.requiresOwnerRules || existing.status !== StrategyStatus.APPROVED || !existing.approvedAt) {
        await this.audit.log({
          action: 'ACCESS_DENIED',
          outcome: AuditOutcome.DENIED,
          actorUserId,
          resourceType: 'SignalStrategyVersion',
          resourceId: id,
          correlationId: requestId ?? 'system',
          metadata: { reason: 'UNAPPROVED_STRATEGY', status: existing.status, requiresOwnerRules: existing.requiresOwnerRules },
        });
        throw new AppException(
          ErrorCode.STRATEGY_NOT_APPROVED,
          'Strategy cannot be activated until approved with owner-supplied rules.',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      if (!existing.simulationOnly && this.config.marketDataProvider === 'MOCK') {
        throw new AppException(
          ErrorCode.STRATEGY_NOT_APPROVED,
          'Non-simulation strategy cannot be activated while MARKET_DATA_PROVIDER=MOCK.',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }

    const impl = this.getImplementation(existing.code, existing.version);
    if (!impl) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        `No registered StrategyProvider implementation found for '${existing.code}@${existing.version}'.`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const updated = await this.repo.setActiveStatus(id, StrategyStatus.ACTIVE, true);
    if (!updated) {
      throw new AppException(ErrorCode.STRATEGY_NOT_FOUND, 'Strategy not found.', HttpStatus.NOT_FOUND);
    }
    this.logger.warn(
      { strategy: `${updated.code}@${updated.version}`, isTestFixture: updated.isTestFixture },
      'Strategy activated (analytics/signals only — live trading remains disabled).',
    );
    await this.audit.log({
      action: 'STRATEGY_ACTIVATED',
      outcome: AuditOutcome.SUCCESS,
      actorUserId,
      resourceType: 'SignalStrategyVersion',
      resourceId: updated.id,
      correlationId: requestId ?? 'system',
      metadata: {
        code: updated.code,
        version: updated.version,
        isTestFixture: updated.isTestFixture,
        simulationOnly: updated.simulationOnly,
      },
    });
    return updated;
  }

  public async disableStrategy(
    id: string,
    actorUserId: string,
    requestId?: string,
  ): Promise<StrategyVersionDto> {
    const existing = await this.getStrategyOrThrow(id);
    const updated = await this.repo.setActiveStatus(id, StrategyStatus.DISABLED, false);
    if (!updated) {
      throw new AppException(ErrorCode.STRATEGY_NOT_FOUND, 'Strategy not found.', HttpStatus.NOT_FOUND);
    }
    await this.audit.log({
      action: 'STRATEGY_DISABLED',
      outcome: AuditOutcome.SUCCESS,
      actorUserId,
      resourceType: 'SignalStrategyVersion',
      resourceId: updated.id,
      correlationId: requestId ?? 'system',
      metadata: { code: existing.code, version: existing.version },
    });
    return updated;
  }
}
