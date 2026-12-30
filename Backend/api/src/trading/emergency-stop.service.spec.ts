import { RoleName } from '@bui-help/shared-types';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';
import { CacheAndEventBus } from '../redis/event-bus.interface';
import { EMERGENCY_STOP_SETTING_KEY, EmergencyStopService } from './emergency-stop.service';

describe('EmergencyStopService (durable & fail-closed)', () => {
  const admin: AuthenticatedPrincipal = {
    userId: 'admin-1',
    sessionId: 'sess-1',
    tokenVersion: 0,
    email: 'admin@citytrader.local',
    emailVerified: true,
    roles: [RoleName.SUPER_ADMIN],
    permissions: [],
    ibStatus: 'NONE',
  };

  it('reads authoritative state from PostgreSQL (survives missed Pub/Sub)', async () => {
    const prisma = {
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue({
          key: EMERGENCY_STOP_SETTING_KEY,
          valueJson: { active: true, reason: 'DB halt', triggeredByUserId: 'admin-1', triggeredAt: '2026-12-29T00:00:00Z' },
        }),
        upsert: jest.fn().mockResolvedValue({}),
      },
    } as unknown as PrismaService;
    const bus = { subscribe: jest.fn(), unsubscribe: jest.fn(), publish: jest.fn() } as unknown as CacheAndEventBus;
    const audit = { log: jest.fn() } as unknown as AuditService;
    const config = { marketStoreDriver: 'prisma' } as AppConfigService;

    const svc = new EmergencyStopService(config, prisma, bus, audit);
    const state = await svc.getAuthoritativeState();
    expect(state.active).toBe(true);
    expect(state.reason).toBe('DB halt');
  });

  it('fails CLOSED (active: true) when PostgreSQL read fails in prisma mode', async () => {
    const prisma = {
      systemSetting: {
        findUnique: jest.fn().mockRejectedValue(new Error('DB connection lost')),
      },
    } as unknown as PrismaService;
    const bus = { subscribe: jest.fn(), unsubscribe: jest.fn(), publish: jest.fn() } as unknown as CacheAndEventBus;
    const audit = { log: jest.fn() } as unknown as AuditService;
    const config = { marketStoreDriver: 'prisma' } as AppConfigService;

    const svc = new EmergencyStopService(config, prisma, bus, audit);
    const state = await svc.getAuthoritativeState();
    expect(state.active).toBe(true);
    expect(state.reason).toContain('failing closed');
  });

  it('fails CLOSED (active: true) when PostgreSQL stores malformed emergency stop JSON', async () => {
    const prisma = {
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue({
          key: EMERGENCY_STOP_SETTING_KEY,
          valueJson: { active: 'false' },
        }),
      },
    } as unknown as PrismaService;
    const bus = { subscribe: jest.fn(), unsubscribe: jest.fn(), publish: jest.fn() } as unknown as CacheAndEventBus;
    const audit = { log: jest.fn() } as unknown as AuditService;
    const config = { marketStoreDriver: 'prisma' } as AppConfigService;

    const svc = new EmergencyStopService(config, prisma, bus, audit);
    const state = await svc.getAuthoritativeState();
    expect(state.active).toBe(true);
    expect(state.reason).toContain('failing closed');
  });

  it('persists disable and clear transitions to PostgreSQL and writes audit logs even if Pub/Sub fails', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const auditLog = jest.fn().mockResolvedValue(undefined);
    const prisma = {
      systemSetting: { upsert },
    } as unknown as PrismaService;
    const bus = {
      subscribe: jest.fn(),
      unsubscribe: jest.fn(),
      publish: jest.fn().mockRejectedValue(new Error('Redis down')),
    } as unknown as CacheAndEventBus;
    const audit = { log: auditLog } as unknown as AuditService;
    const config = { marketStoreDriver: 'prisma' } as AppConfigService;

    const svc = new EmergencyStopService(config, prisma, bus, audit);
    const halted = await svc.disable(admin, 'Feed anomaly', 'req-1');
    expect(halted.active).toBe(true);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'TRADING_EMERGENCY_DISABLED' }),
    );

    const cleared = await svc.clear(admin, 'Resolved', 'req-2');
    expect(cleared.active).toBe(false);
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'TRADING_EMERGENCY_CLEARED' }),
    );
  });
});
