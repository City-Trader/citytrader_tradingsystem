import { AuditOutcome, EmergencyStopStateDto } from '@bui-help/shared-types';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';
import { CACHE_EVENT_BUS, CacheAndEventBus, EventHandler } from '../redis/event-bus.interface';

export const TRADING_EMERGENCY_CHANNEL = 'trading:emergency-stop';
export const EMERGENCY_STOP_SETTING_KEY = 'trading.emergency_stop';

/**
 * Durable, fail-closed runtime emergency execution disable switch.
 *
 * Security guarantees:
 *  - In Prisma mode, PostgreSQL `system_settings['trading.emergency_stop']` is the
 *    authoritative durable source (survives restarts and missed Redis Pub/Sub events).
 *  - If PostgreSQL cannot be read in Prisma mode, `getAuthoritativeState()` fails closed
 *    (`active: true`) so execution is blocked rather than proceeding unchecked.
 *  - Redis Pub/Sub only accelerates cache sync; it is NEVER the sole authority.
 *  - Clearing emergency stop NEVER enables live trading (`GLOBAL_TRADING_ENABLED` and
 *    `LIVE_TRADING_ENABLED` remain independently enforced by TradeSafetyService).
 */
@Injectable()
export class EmergencyStopService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EmergencyStopService.name);
  private state: EmergencyStopStateDto = {
    active: false,
    reason: null,
    triggeredByUserId: null,
    triggeredAt: null,
  };
  private readonly handler: EventHandler = (_channel, raw) => {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (isValidEmergencyStopPayload(parsed)) {
        this.state = normalizeEmergencyStopPayload(parsed);
      }
    } catch {
      // Ignore malformed bus event
    }
  };

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
    private readonly audit: AuditService,
  ) {}

  public async onModuleInit(): Promise<void> {
    await this.bus.subscribe(TRADING_EMERGENCY_CHANNEL, this.handler);
    if (this.config.marketStoreDriver === 'prisma') {
      await this.getAuthoritativeState();
    }
  }

  public async onModuleDestroy(): Promise<void> {
    await this.bus.unsubscribe(TRADING_EMERGENCY_CHANNEL, this.handler);
  }

  public getState(): EmergencyStopStateDto {
    return { ...this.state };
  }

  public async getAuthoritativeState(): Promise<EmergencyStopStateDto> {
    if (this.config.marketStoreDriver !== 'prisma') {
      return { ...this.state };
    }

    try {
      const row = await this.prisma.systemSetting.findUnique({
        where: { key: EMERGENCY_STOP_SETTING_KEY },
      });
      if (!row) {
        this.state = {
          active: false,
          reason: null,
          triggeredByUserId: null,
          triggeredAt: null,
        };
        return { ...this.state };
      }
      if (!isValidEmergencyStopPayload(row.valueJson)) {
        this.logger.error(
          'Malformed durable emergency stop payload in PostgreSQL — failing CLOSED.',
        );
        return failClosedEmergencyState();
      }
      this.state = normalizeEmergencyStopPayload(row.valueJson);
      return { ...this.state };
    } catch (err) {
      // Fail CLOSED when durable emergency state cannot be verified!
      this.logger.error(
        { err: err instanceof Error ? err.message : err },
        'Failed reading durable emergency stop state from PostgreSQL — failing CLOSED.',
      );
      return failClosedEmergencyState();
    }
  }

  public async disable(
    actor: AuthenticatedPrincipal,
    reason: string,
    correlationId: string,
  ): Promise<EmergencyStopStateDto> {
    const nextState: EmergencyStopStateDto = {
      active: true,
      reason: reason.trim(),
      triggeredByUserId: actor.userId,
      triggeredAt: new Date().toISOString(),
    };

    if (this.config.marketStoreDriver === 'prisma') {
      await this.prisma.systemSetting.upsert({
        where: { key: EMERGENCY_STOP_SETTING_KEY },
        update: {
          valueJson: nextState as unknown as object,
          updatedById: actor.userId,
        },
        create: {
          key: EMERGENCY_STOP_SETTING_KEY,
          valueJson: nextState as unknown as object,
          description: 'Durable emergency trading execution halt switch.',
          isPublic: false,
          updatedById: actor.userId,
        },
      });
    }

    this.state = nextState;
    try {
      await this.bus.publish(TRADING_EMERGENCY_CHANNEL, JSON.stringify(this.state));
    } catch {
      // DB state is already authoritative; missed Pub/Sub cannot bypass halt.
    }

    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      action: 'TRADING_EMERGENCY_DISABLED',
      resourceType: 'SYSTEM_TRADING',
      resourceId: EMERGENCY_STOP_SETTING_KEY,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { reason: this.state.reason },
    });
    this.logger.warn(
      { actorUserId: actor.userId, reason: this.state.reason },
      'EMERGENCY trading stop ACTIVATED (durable).',
    );
    return this.getState();
  }

  public async clear(
    actor: AuthenticatedPrincipal,
    reason: string,
    correlationId: string,
  ): Promise<EmergencyStopStateDto> {
    const nextState: EmergencyStopStateDto = {
      active: false,
      reason: null,
      triggeredByUserId: null,
      triggeredAt: null,
    };

    if (this.config.marketStoreDriver === 'prisma') {
      await this.prisma.systemSetting.upsert({
        where: { key: EMERGENCY_STOP_SETTING_KEY },
        update: {
          valueJson: nextState as unknown as object,
          updatedById: actor.userId,
        },
        create: {
          key: EMERGENCY_STOP_SETTING_KEY,
          valueJson: nextState as unknown as object,
          description: 'Durable emergency trading execution halt switch.',
          isPublic: false,
          updatedById: actor.userId,
        },
      });
    }

    this.state = nextState;
    try {
      await this.bus.publish(TRADING_EMERGENCY_CHANNEL, JSON.stringify(this.state));
    } catch {
      // DB state is already authoritative.
    }

    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      action: 'TRADING_EMERGENCY_CLEARED',
      resourceType: 'SYSTEM_TRADING',
      resourceId: EMERGENCY_STOP_SETTING_KEY,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { clearReason: reason.trim() },
    });
    this.logger.warn(
      { actorUserId: actor.userId, reason: reason.trim() },
      'Emergency trading stop cleared (live trading remains disabled).',
    );
    return this.getState();
  }
}

const FAIL_CLOSED_REASON = 'Emergency state verification unavailable (failing closed).';

function isValidEmergencyStopPayload(value: unknown): value is Partial<EmergencyStopStateDto> & { active: boolean } {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { active?: unknown }).active === 'boolean'
  );
}

function normalizeEmergencyStopPayload(
  value: Partial<EmergencyStopStateDto> & { active: boolean },
): EmergencyStopStateDto {
  const safeReason =
    typeof value.reason === 'string' && value.reason.trim()
      ? value.reason.trim().slice(0, 240)
      : null;
  return {
    active: value.active,
    reason: value.active ? safeReason : null,
    triggeredByUserId:
      typeof value.triggeredByUserId === 'string' ? value.triggeredByUserId : null,
    triggeredAt: typeof value.triggeredAt === 'string' ? value.triggeredAt : null,
  };
}

function failClosedEmergencyState(): EmergencyStopStateDto {
  return {
    active: true,
    reason: FAIL_CLOSED_REASON,
    triggeredByUserId: null,
    triggeredAt: new Date().toISOString(),
  };
}
