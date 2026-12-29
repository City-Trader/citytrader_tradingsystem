import { ErrorCode, RoleName, UserStatus } from '@bui-help/shared-types';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';
import { MemoryIdentityRepository } from './memory-identity.repository';

describe('MemoryIdentityRepository final active SUPER_ADMIN invariant', () => {
  it('allows at most one concurrent demotion/suspension when two active SUPER_ADMINs remain', async () => {
    const repo = new MemoryIdentityRepository();
    const superA = await repo.createUserWithDefaultRole({
      email: 'sa1@citytrader.local',
      passwordHash: 'hash',
      displayName: 'Super A',
      defaultRole: RoleName.SUPER_ADMIN,
    });
    const superB = await repo.createUserWithDefaultRole({
      email: 'sa2@citytrader.local',
      passwordHash: 'hash',
      displayName: 'Super B',
      defaultRole: RoleName.SUPER_ADMIN,
    });

    const results = await Promise.allSettled([
      repo.updateUserRolesAtomic({
        userId: superB.id,
        roles: [RoleName.USER],
        grantedById: superA.id,
        now: new Date(),
        revokeSessions: true,
        revokeReason: 'ADMIN_ROLE_CHANGED',
      }),
      repo.suspendUserAtomic({
        userId: superA.id,
        reason: 'ACCOUNT_SUSPENDED',
        now: new Date(),
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const err = (rejected[0] as PromiseRejectedResult).reason as AppException;
    expect(err.getStatus()).toBe(HttpStatus.CONFLICT);
    expect((err.getResponse() as { code: string }).code).toBe(ErrorCode.CONFLICT);

    const afterA = await repo.findUserById(superA.id);
    const afterB = await repo.findUserById(superB.id);
    const remainingActiveSupers = [afterA, afterB].filter(
      (u) => u && u.status === UserStatus.ACTIVE && u.roles.includes(RoleName.SUPER_ADMIN),
    );
    expect(remainingActiveSupers).toHaveLength(1);
  });

  it('reactivate restores ACTIVE status without restoring revoked sessions', async () => {
    const repo = new MemoryIdentityRepository();
    const user = await repo.createUserWithDefaultRole({
      email: 'u1@citytrader.local',
      passwordHash: 'hash',
      displayName: 'User One',
      defaultRole: RoleName.USER,
    });
    await repo.createSession({
      userId: user.id,
      familyId: 'fam-1',
      tokenHash: 'tok-1',
      userAgent: 'jest',
      ipAddress: '127.0.0.1',
      expiresAt: new Date(Date.now() + 3600_000),
    });

    const suspended = await repo.suspendUserAtomic({
      userId: user.id,
      reason: 'ACCOUNT_SUSPENDED',
      now: new Date(),
    });
    expect(suspended.user.status).toBe(UserStatus.SUSPENDED);
    expect(suspended.revokedSessions).toBe(1);

    const reactivated = await repo.reactivateUserAtomic({
      userId: user.id,
      now: new Date(),
    });
    expect(reactivated.user.status).toBe(UserStatus.ACTIVE);
    const activeSessions = await repo.listActiveSessionsForUser(user.id, new Date());
    expect(activeSessions).toHaveLength(0);
  });
});
