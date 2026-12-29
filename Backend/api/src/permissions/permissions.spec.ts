import { IBVerificationStatus, RoleName } from '@bui-help/shared-types';
import { EntitlementsService } from './entitlements.service';
import { PermissionsService } from './permissions.service';

describe('PermissionsService & EntitlementsService (Independent VIP_MEMBER model)', () => {
  const permissions = new PermissionsService();
  const entitlements = new EntitlementsService();

  it('grants standard market/chart/risk/journal/analytics access to verified USER without IB verification', () => {
    const userPerms = permissions.getPermissionsForRoles([RoleName.USER]);
    expect(userPerms).toContain('market:member:read');
    expect(userPerms).toContain('key-levels:read');
    expect(userPerms).toContain('risk:estimate');
    expect(userPerms).toContain('calendar:read');
    expect(userPerms).toContain('journal:read-own');
    expect(userPerms).toContain('analytics:read-own');
    expect(userPerms).not.toContain('signals:read');
    expect(userPerms).not.toContain('strategies:activate');

    const ent = entitlements.compute({
      emailVerified: true,
      ibStatus: 'NONE',
      roles: [RoleName.USER],
    });
    expect(ent.entitlements.memberChartAccess).toBe(true);
    expect(ent.entitlements.riskCalculator).toBe(true);
    expect(ent.entitlements.customSignals).toBe(false);
    expect(ent.entitlements.telegramVip).toBe(false);
    expect(ent.entitlements.tradeExecution).toBe(false);
  });

  it('grants signals and VIP Telegram to VIP_MEMBER independently of IB affiliation (never tradeExecution)', () => {
    const vipPerms = permissions.getPermissionsForRoles([RoleName.USER, RoleName.VIP_MEMBER]);
    expect(vipPerms).toContain('signals:read');
    expect(vipPerms).toContain('signals:history:read');
    expect(vipPerms).not.toContain('ib:review');
    expect(vipPerms).not.toContain('strategies:activate');
    expect(vipPerms).not.toContain('roles:manage');

    const ent = entitlements.compute({
      emailVerified: true,
      ibStatus: 'NONE',
      roles: [RoleName.USER, RoleName.VIP_MEMBER],
    });
    expect(ent.vipMember).toBe(true);
    expect(ent.entitlements.customSignals).toBe(true);
    expect(ent.entitlements.telegramVip).toBe(true);
    expect(ent.entitlements.tradeExecution).toBe(false);
    expect(ent.featureStates?.productionStrategies).toBe('BLOCKED');
  });

  it('does NOT auto-promote legacy IB_VERIFIED_MEMBER to VIP_MEMBER and blocks unverified email', () => {
    const legacyIbPerms = permissions.getPermissionsForRoles([
      RoleName.USER,
      RoleName.IB_VERIFIED_MEMBER,
    ]);
    expect(legacyIbPerms).not.toContain('signals:read');

    const legacyIbEnt = entitlements.compute({
      emailVerified: true,
      ibStatus: IBVerificationStatus.VERIFIED,
      roles: [RoleName.USER, RoleName.IB_VERIFIED_MEMBER],
    });
    expect(legacyIbEnt.vipMember).toBe(false);
    expect(legacyIbEnt.entitlements.customSignals).toBe(false);
    expect(legacyIbEnt.entitlements.memberChartAccess).toBe(true);

    const unverifiedVip = entitlements.compute({
      emailVerified: false,
      ibStatus: 'NONE',
      roles: [RoleName.USER, RoleName.VIP_MEMBER],
    });
    expect(unverifiedVip.entitlements.memberChartAccess).toBe(false);
    expect(unverifiedVip.entitlements.customSignals).toBe(false);
  });
});
