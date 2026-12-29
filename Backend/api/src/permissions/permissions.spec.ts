import { IBVerificationStatus, RoleName } from '@bui-help/shared-types';
import { EntitlementsService } from './entitlements.service';
import { PermissionsService } from './permissions.service';

describe('PermissionsService & EntitlementsService', () => {
  const permissions = new PermissionsService();
  const entitlements = new EntitlementsService();

  it('never grants admin or trade execution permissions to IB_VERIFIED_MEMBER', () => {
    const memberPerms = permissions.getPermissionsForRoles([
      RoleName.USER,
      RoleName.IB_VERIFIED_MEMBER,
    ]);
    expect(memberPerms).toContain('market:member:read');
    expect(memberPerms).not.toContain('ib:review');
    expect(memberPerms).not.toContain('users:read');
    expect(memberPerms).not.toContain('roles:manage');

    const ent = entitlements.compute({
      emailVerified: true,
      ibStatus: IBVerificationStatus.VERIFIED,
      roles: [RoleName.USER, RoleName.IB_VERIFIED_MEMBER],
    });
    expect(ent.entitlements.memberChartAccess).toBe(true);
    expect(ent.entitlements.tradeExecution).toBe(false);
    expect(ent.featureAvailability.signalEngine).toBe(true);
    expect(ent.featureAvailability.riskCalculator).toBe(true);
    expect(ent.featureAvailability.mt5Trading).toBe(false);
    expect(ent.featureStates?.productionStrategies).toBe('BLOCKED');
    expect(memberPerms).toContain('signals:read');
    expect(memberPerms).not.toContain('strategies:activate');
  });

  it('revokes member entitlements immediately when status is REVOKED or email unverified', () => {
    const revoked = entitlements.compute({
      emailVerified: true,
      ibStatus: IBVerificationStatus.REVOKED,
      roles: [RoleName.USER],
    });
    expect(revoked.entitlements.memberChartAccess).toBe(false);
    expect(revoked.entitlements.customSignals).toBe(false);

    const unverified = entitlements.compute({
      emailVerified: false,
      ibStatus: IBVerificationStatus.VERIFIED,
      roles: [RoleName.USER, RoleName.IB_VERIFIED_MEMBER],
    });
    expect(unverified.entitlements.memberChartAccess).toBe(false);
  });
});
