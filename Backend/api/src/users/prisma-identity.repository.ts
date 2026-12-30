import { ErrorCode, IBVerificationStatus, RoleName, UserStatus } from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@bui-help/database';
import { randomUUID } from 'crypto';
import { AppException } from '../common/exceptions/app.exception';
import { PrismaService } from '../database/prisma.service';
import {
  ChallengeEntity,
  CreateSessionInput,
  CreateUserInput,
  IdentityRepository,
  RefreshSessionEntity,
  RotateSessionResult,
  UpdateProfileInput,
  UserEntity,
  UserQueryParams,
} from './identity-repository.interface';

const USER_INCLUDE = {
  roles: { include: { role: true } },
  ibVerifications: {
    select: { status: true, createdAt: true },
    orderBy: { createdAt: 'desc' as const },
    take: 10,
  },
};

type PrismaUserWithRelations = Prisma.UserGetPayload<{ include: typeof USER_INCLUDE }>;

function deriveIbStatus(
  verifications: Array<{ status: string }>,
): IBVerificationStatus | 'NONE' {
  if (verifications.length === 0) return 'NONE';
  if (verifications.some((v) => v.status === IBVerificationStatus.VERIFIED)) {
    return IBVerificationStatus.VERIFIED;
  }
  if (verifications.some((v) => v.status === IBVerificationStatus.PENDING)) {
    return IBVerificationStatus.PENDING;
  }
  return verifications[0].status as IBVerificationStatus;
}

function mapUser(row: PrismaUserWithRelations): UserEntity {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
    displayName: row.displayName,
    status: row.status as UserStatus,
    emailVerifiedAt: row.emailVerifiedAt,
    timezone: row.timezone,
    preferredLocale: row.preferredLocale,
    tokenVersion: row.tokenVersion,
    lastLoginAt: row.lastLoginAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    roles: row.roles.map((r) => r.role.name as RoleName),
    ibStatus: deriveIbStatus(row.ibVerifications),
  };
}

function mapSession(row: {
  id: string;
  userId: string;
  familyId: string;
  tokenHash: string;
  replacedBySessionId: string | null;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  revokeReason: string | null;
  createdAt: Date;
}): RefreshSessionEntity {
  return { ...row };
}

@Injectable()
export class PrismaIdentityRepository implements IdentityRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async createUserWithDefaultRole(input: CreateUserInput): Promise<UserEntity> {
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const role = await tx.role.upsert({
          where: { name: input.defaultRole },
          update: {},
          create: { name: input.defaultRole, description: 'Default registered user role.' },
        });
        const user = await tx.user.create({
          data: {
            email: input.email,
            passwordHash: input.passwordHash,
            displayName: input.displayName,
            status: UserStatus.ACTIVE,
            roles: { create: { roleId: role.id } },
          },
          include: USER_INCLUDE,
        });
        return user;
      });
      return mapUser(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppException(
          ErrorCode.EMAIL_ALREADY_REGISTERED,
          'An account with this email address already exists.',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  public async findUserByEmail(email: string): Promise<UserEntity | null> {
    const row = await this.prisma.user.findUnique({ where: { email }, include: USER_INCLUDE });
    return row ? mapUser(row) : null;
  }

  public async findUserById(userId: string): Promise<UserEntity | null> {
    const row = await this.prisma.user.findUnique({
      where: { id: userId },
      include: USER_INCLUDE,
    });
    return row ? mapUser(row) : null;
  }

  public async listUsers(params: UserQueryParams): Promise<{ items: UserEntity[]; total: number }> {
    const where: Prisma.UserWhereInput = {
      ...(params.status ? { status: params.status } : {}),
      ...(params.search
        ? {
            OR: [
              { email: { contains: params.search, mode: 'insensitive' } },
              { displayName: { contains: params.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(params.role
        ? {
            roles: {
              some: {
                role: { name: params.role },
              },
            },
          }
        : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        include: USER_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return { items: rows.map(mapUser), total };
  }

  public async updateUserProfile(userId: string, data: UpdateProfileInput): Promise<UserEntity> {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.displayName !== undefined ? { displayName: data.displayName } : {}),
        ...(data.timezone !== undefined ? { timezone: data.timezone } : {}),
        ...(data.preferredLocale !== undefined ? { preferredLocale: data.preferredLocale } : {}),
      },
      include: USER_INCLUDE,
    });
    return mapUser(updated);
  }

  public async markEmailVerified(userId: string, verifiedAt: Date): Promise<UserEntity> {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: verifiedAt },
      include: USER_INCLUDE,
    });
    return mapUser(updated);
  }

  public async updateLastLogin(userId: string, at: Date): Promise<void> {
    await this.prisma.user.update({ where: { id: userId }, data: { lastLoginAt: at } });
  }

  public async updatePasswordAndBumpVersion(userId: string, passwordHash: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash, tokenVersion: { increment: 1 } },
      }),
      this.prisma.refreshSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: 'PASSWORD_CHANGED' },
      }),
    ]);
  }

  public async setUserStatus(userId: string, status: UserStatus): Promise<UserEntity> {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        status,
        ...(status !== UserStatus.ACTIVE ? { tokenVersion: { increment: 1 } } : {}),
      },
      include: USER_INCLUDE,
    });
    if (status !== UserStatus.ACTIVE) {
      await this.revokeAllUserSessions(userId, 'ACCOUNT_DISABLED', new Date());
    }
    return mapUser(updated);
  }

  public async assignRole(userId: string, roleName: RoleName, grantedById?: string): Promise<void> {
    const role = await this.prisma.role.upsert({
      where: { name: roleName },
      update: {},
      create: { name: roleName },
    });
    await this.prisma.userRole.upsert({
      where: { userId_roleId: { userId, roleId: role.id } },
      update: {},
      create: { userId, roleId: role.id, grantedById: grantedById ?? null },
    });
  }

  public async removeRole(userId: string, roleName: RoleName): Promise<void> {
    const role = await this.prisma.role.findUnique({ where: { name: roleName } });
    if (!role) return;
    await this.prisma.userRole.deleteMany({ where: { userId, roleId: role.id } });
  }

  public async updateUserRolesAtomic(params: {
    userId: string;
    roles: RoleName[];
    grantedById: string;
    now: Date;
    revokeSessions: boolean;
    revokeReason: string;
  }): Promise<{ user: UserEntity; beforeRoles: RoleName[]; revokedSessions: number }> {
    return this.prisma.$transaction(async (tx) => {
      // Serialize SUPER_ADMIN cardinality checks across concurrent requests.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7001001)`;

      const existing = await tx.user.findUnique({
        where: { id: params.userId },
        include: USER_INCLUDE,
      });
      if (!existing) {
        throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
      }

      const beforeRoles = existing.roles.map((r) => r.role.name as RoleName);
      const nextRoles = Array.from(new Set(params.roles));

      const wasActiveSuper =
        existing.status === UserStatus.ACTIVE && beforeRoles.includes(RoleName.SUPER_ADMIN);
      const staysSuper = nextRoles.includes(RoleName.SUPER_ADMIN);
      if (wasActiveSuper && !staysSuper) {
        const activeSuperCount = await tx.user.count({
          where: {
            status: UserStatus.ACTIVE,
            roles: { some: { role: { name: RoleName.SUPER_ADMIN } } },
          },
        });
        if (activeSuperCount <= 1) {
          throw new AppException(
            ErrorCode.CONFLICT,
            'Cannot remove SUPER_ADMIN from the final active SUPER_ADMIN account.',
            HttpStatus.CONFLICT,
          );
        }
      }

      // Preserve VIP membership lifecycle consistency inside the same transaction.
      const hadVip = beforeRoles.includes(RoleName.VIP_MEMBER);
      const wantsVip = nextRoles.includes(RoleName.VIP_MEMBER);
      if (hadVip !== wantsVip) {
        const membership = await tx.membership.findUnique({
          where: { userId: params.userId },
          select: { status: true },
        });
        if (wantsVip && membership?.status !== 'ACTIVE') {
          throw new AppException(
            ErrorCode.INVALID_MEMBERSHIP_TRANSITION,
            'Grant VIP_MEMBER through /admin/memberships/:id/approve to keep membership records consistent.',
            HttpStatus.CONFLICT,
          );
        }
        if (!wantsVip && membership?.status === 'ACTIVE') {
          throw new AppException(
            ErrorCode.INVALID_MEMBERSHIP_TRANSITION,
            'Revoke VIP_MEMBER through /admin/memberships/:id/revoke to keep membership and Telegram sync consistent.',
            HttpStatus.CONFLICT,
          );
        }
      }

      // Upsert requested roles and replace assignments cleanly.
      const roleRows = await Promise.all(
        nextRoles.map((name) =>
          tx.role.upsert({
            where: { name },
            update: {},
            create: { name },
          }),
        ),
      );
      await tx.userRole.deleteMany({ where: { userId: params.userId } });
      if (roleRows.length > 0) {
        await tx.userRole.createMany({
          data: roleRows.map((r) => ({
            userId: params.userId,
            roleId: r.id,
            grantedById: params.grantedById,
          })),
        });
      }

      let revokedSessions = 0;
      if (params.revokeSessions) {
        await tx.user.update({
          where: { id: params.userId },
          data: { tokenVersion: { increment: 1 } },
        });
        const rev = await tx.refreshSession.updateMany({
          where: { userId: params.userId, revokedAt: null },
          data: { revokedAt: params.now, revokeReason: params.revokeReason },
        });
        revokedSessions = rev.count;
      }

      const reloaded = await tx.user.findUniqueOrThrow({
        where: { id: params.userId },
        include: USER_INCLUDE,
      });
      return { user: mapUser(reloaded), beforeRoles, revokedSessions };
    });
  }

  public async suspendUserAtomic(params: {
    userId: string;
    reason: string;
    now: Date;
  }): Promise<{ user: UserEntity; beforeStatus: UserStatus; revokedSessions: number }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7001001)`;

      const existing = await tx.user.findUnique({
        where: { id: params.userId },
        include: USER_INCLUDE,
      });
      if (!existing) {
        throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
      }

      const beforeStatus = existing.status as UserStatus;
      const roles = existing.roles.map((r) => r.role.name as RoleName);
      if (beforeStatus === UserStatus.ACTIVE && roles.includes(RoleName.SUPER_ADMIN)) {
        const activeSuperCount = await tx.user.count({
          where: {
            status: UserStatus.ACTIVE,
            roles: { some: { role: { name: RoleName.SUPER_ADMIN } } },
          },
        });
        if (activeSuperCount <= 1) {
          throw new AppException(
            ErrorCode.CONFLICT,
            'Cannot suspend the final active SUPER_ADMIN account.',
            HttpStatus.CONFLICT,
          );
        }
      }

      const updated = await tx.user.update({
        where: { id: params.userId },
        data: { status: UserStatus.SUSPENDED, tokenVersion: { increment: 1 } },
        include: USER_INCLUDE,
      });
      const rev = await tx.refreshSession.updateMany({
        where: { userId: params.userId, revokedAt: null },
        data: { revokedAt: params.now, revokeReason: params.reason || 'ACCOUNT_SUSPENDED' },
      });

      return { user: mapUser(updated), beforeStatus, revokedSessions: rev.count };
    });
  }

  public async reactivateUserAtomic(params: {
    userId: string;
    now: Date;
  }): Promise<{ user: UserEntity; beforeStatus: UserStatus }> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({ where: { id: params.userId } });
      if (!existing) {
        throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
      }
      const beforeStatus = existing.status as UserStatus;
      const updated = await tx.user.update({
        where: { id: params.userId },
        data: { status: UserStatus.ACTIVE },
        include: USER_INCLUDE,
      });
      return { user: mapUser(updated), beforeStatus };
    });
  }

  // ---- Refresh Sessions ----

  public async createSession(input: CreateSessionInput): Promise<RefreshSessionEntity> {
    const row = await this.prisma.refreshSession.create({
      data: {
        userId: input.userId,
        familyId: input.familyId,
        tokenHash: input.tokenHash,
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
        expiresAt: input.expiresAt,
      },
    });
    return mapSession(row);
  }

  public async findSessionByTokenHash(tokenHash: string): Promise<RefreshSessionEntity | null> {
    const row = await this.prisma.refreshSession.findUnique({ where: { tokenHash } });
    return row ? mapSession(row) : null;
  }

  public async findSessionById(sessionId: string): Promise<RefreshSessionEntity | null> {
    const row = await this.prisma.refreshSession.findUnique({ where: { id: sessionId } });
    return row ? mapSession(row) : null;
  }

  public async listActiveSessionsForUser(
    userId: string,
    now: Date,
  ): Promise<RefreshSessionEntity[]> {
    const rows = await this.prisma.refreshSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(mapSession);
  }

  public async rotateSessionAtomic(params: {
    tokenHash: string;
    newTokenHash: string;
    newExpiresAt: Date;
    userAgent: string | null;
    ipAddress: string | null;
    now: Date;
  }): Promise<RotateSessionResult> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.refreshSession.findUnique({
        where: { tokenHash: params.tokenHash },
      });
      if (!existing) {
        return { status: 'NOT_FOUND' };
      }

      // Already rotated token presented again => token reuse attack! Revoke entire family.
      if (existing.replacedBySessionId !== null || existing.revokeReason === 'ROTATED') {
        await tx.refreshSession.updateMany({
          where: { familyId: existing.familyId, revokedAt: null },
          data: { revokedAt: params.now, revokeReason: 'REUSE_DETECTED' },
        });
        return { status: 'REUSED', userId: existing.userId, familyId: existing.familyId };
      }

      if (existing.revokedAt !== null) {
        return { status: 'REVOKED', reason: existing.revokeReason };
      }

      if (existing.expiresAt <= params.now) {
        return { status: 'EXPIRED' };
      }

      const newSessionId = randomUUID();
      const updated = await tx.refreshSession.updateMany({
        where: {
          id: existing.id,
          revokedAt: null,
          replacedBySessionId: null,
        },
        data: {
          revokedAt: params.now,
          lastUsedAt: params.now,
          revokeReason: 'ROTATED',
          replacedBySessionId: newSessionId,
        },
      });

      if (updated.count === 0) {
        // Concurrent race lost — revoke family to prevent split valid sessions.
        await tx.refreshSession.updateMany({
          where: { familyId: existing.familyId, revokedAt: null },
          data: { revokedAt: params.now, revokeReason: 'CONCURRENT_REFRESH_DETECTED' },
        });
        return { status: 'REUSED', userId: existing.userId, familyId: existing.familyId };
      }

      const created = await tx.refreshSession.create({
        data: {
          id: newSessionId,
          userId: existing.userId,
          familyId: existing.familyId,
          tokenHash: params.newTokenHash,
          userAgent: params.userAgent,
          ipAddress: params.ipAddress,
          expiresAt: params.newExpiresAt,
          lastUsedAt: params.now,
        },
      });

      return { status: 'ROTATED', session: mapSession(created) };
    });
  }

  public async revokeSessionByIdForUser(
    sessionId: string,
    userId: string,
    reason: string,
    now: Date,
  ): Promise<boolean> {
    const res = await this.prisma.refreshSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: now, revokeReason: reason },
    });
    return res.count > 0;
  }

  public async revokeSessionById(sessionId: string, reason: string, now: Date): Promise<boolean> {
    const res = await this.prisma.refreshSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: now, revokeReason: reason },
    });
    return res.count > 0;
  }

  public async revokeFamily(familyId: string, reason: string, now: Date): Promise<number> {
    const res = await this.prisma.refreshSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: now, revokeReason: reason },
    });
    return res.count;
  }

  public async revokeAllUserSessions(userId: string, reason: string, now: Date): Promise<number> {
    const [res] = await this.prisma.$transaction([
      this.prisma.refreshSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now, revokeReason: reason },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: { tokenVersion: { increment: 1 } },
      }),
    ]);
    return res.count;
  }

  // ---- Email Verification Challenges ----

  public async getLatestEmailChallengeForUser(userId: string): Promise<ChallengeEntity | null> {
    const row = await this.prisma.emailVerificationChallenge.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return row
      ? {
          id: row.id,
          userId: row.userId,
          email: row.email,
          tokenHash: row.tokenHash,
          expiresAt: row.expiresAt,
          consumedAt: row.consumedAt,
          invalidatedAt: row.invalidatedAt,
          attempts: row.attempts,
          maxAttempts: row.maxAttempts,
          createdIp: row.createdIp,
          createdAt: row.createdAt,
        }
      : null;
  }

  public async createEmailChallenge(params: {
    userId: string;
    email: string;
    tokenHash: string;
    expiresAt: Date;
    maxAttempts: number;
    createdIp: string | null;
    now: Date;
  }): Promise<ChallengeEntity> {
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.emailVerificationChallenge.updateMany({
        where: { userId: params.userId, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: params.now },
      });
      return tx.emailVerificationChallenge.create({
        data: {
          userId: params.userId,
          email: params.email,
          tokenHash: params.tokenHash,
          expiresAt: params.expiresAt,
          maxAttempts: params.maxAttempts,
          createdIp: params.createdIp,
        },
      });
    });

    return {
      id: created.id,
      userId: created.userId,
      email: created.email,
      tokenHash: created.tokenHash,
      expiresAt: created.expiresAt,
      consumedAt: created.consumedAt,
      invalidatedAt: created.invalidatedAt,
      attempts: created.attempts,
      maxAttempts: created.maxAttempts,
      createdIp: created.createdIp,
      createdAt: created.createdAt,
    };
  }

  public async findEmailChallengeByHash(tokenHash: string): Promise<ChallengeEntity | null> {
    const row = await this.prisma.emailVerificationChallenge.findUnique({ where: { tokenHash } });
    return row
      ? {
          id: row.id,
          userId: row.userId,
          email: row.email,
          tokenHash: row.tokenHash,
          expiresAt: row.expiresAt,
          consumedAt: row.consumedAt,
          invalidatedAt: row.invalidatedAt,
          attempts: row.attempts,
          maxAttempts: row.maxAttempts,
          createdIp: row.createdIp,
          createdAt: row.createdAt,
        }
      : null;
  }

  public async incrementEmailChallengeAttempt(id: string): Promise<number> {
    const row = await this.prisma.emailVerificationChallenge.update({
      where: { id },
      data: { attempts: { increment: 1 } },
      select: { attempts: true },
    });
    return row.attempts;
  }

  public async consumeEmailChallengeAndVerifyUser(
    challengeId: string,
    userId: string,
    now: Date,
  ): Promise<{ consumed: boolean; user: UserEntity }> {
    return this.prisma.$transaction(async (tx) => {
      const consumedRes = await tx.emailVerificationChallenge.updateMany({
        where: {
          id: challengeId,
          userId,
          consumedAt: null,
          invalidatedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });

      if (consumedRes.count === 0) {
        const user = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          include: USER_INCLUDE,
        });
        return { consumed: false, user: mapUser(user) };
      }

      await tx.emailVerificationChallenge.updateMany({
        where: { userId, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: now },
      });

      const verifiedUser = await tx.user.update({
        where: { id: userId },
        data: { emailVerifiedAt: now },
        include: USER_INCLUDE,
      });

      return { consumed: true, user: mapUser(verifiedUser) };
    });
  }

  // ---- Password Reset Challenges ----

  public async getLatestResetChallengeForUser(userId: string): Promise<ChallengeEntity | null> {
    const row = await this.prisma.passwordResetChallenge.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return row
      ? {
          id: row.id,
          userId: row.userId,
          tokenHash: row.tokenHash,
          expiresAt: row.expiresAt,
          consumedAt: row.consumedAt,
          invalidatedAt: row.invalidatedAt,
          attempts: row.attempts,
          maxAttempts: row.maxAttempts,
          createdIp: row.requestedIp,
          createdAt: row.createdAt,
        }
      : null;
  }

  public async createResetChallenge(params: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    maxAttempts: number;
    requestedIp: string | null;
    now: Date;
  }): Promise<ChallengeEntity> {
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.passwordResetChallenge.updateMany({
        where: { userId: params.userId, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: params.now },
      });
      return tx.passwordResetChallenge.create({
        data: {
          userId: params.userId,
          tokenHash: params.tokenHash,
          expiresAt: params.expiresAt,
          maxAttempts: params.maxAttempts,
          requestedIp: params.requestedIp,
        },
      });
    });

    return {
      id: created.id,
      userId: created.userId,
      tokenHash: created.tokenHash,
      expiresAt: created.expiresAt,
      consumedAt: created.consumedAt,
      invalidatedAt: created.invalidatedAt,
      attempts: created.attempts,
      maxAttempts: created.maxAttempts,
      createdIp: created.requestedIp,
      createdAt: created.createdAt,
    };
  }

  public async findResetChallengeByHash(tokenHash: string): Promise<ChallengeEntity | null> {
    const row = await this.prisma.passwordResetChallenge.findUnique({ where: { tokenHash } });
    return row
      ? {
          id: row.id,
          userId: row.userId,
          tokenHash: row.tokenHash,
          expiresAt: row.expiresAt,
          consumedAt: row.consumedAt,
          invalidatedAt: row.invalidatedAt,
          attempts: row.attempts,
          maxAttempts: row.maxAttempts,
          createdIp: row.requestedIp,
          createdAt: row.createdAt,
        }
      : null;
  }

  public async incrementResetChallengeAttempt(id: string): Promise<number> {
    const row = await this.prisma.passwordResetChallenge.update({
      where: { id },
      data: { attempts: { increment: 1 } },
      select: { attempts: true },
    });
    return row.attempts;
  }

  public async consumeResetChallengeAndUpdatePassword(params: {
    challengeId: string;
    userId: string;
    passwordHash: string;
    now: Date;
  }): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const consumed = await tx.passwordResetChallenge.updateMany({
        where: {
          id: params.challengeId,
          userId: params.userId,
          consumedAt: null,
          invalidatedAt: null,
          expiresAt: { gt: params.now },
        },
        data: { consumedAt: params.now },
      });
      if (consumed.count === 0) {
        return false;
      }

      await tx.passwordResetChallenge.updateMany({
        where: { userId: params.userId, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: params.now },
      });

      await tx.user.update({
        where: { id: params.userId },
        data: { passwordHash: params.passwordHash, tokenVersion: { increment: 1 } },
      });

      await tx.refreshSession.updateMany({
        where: { userId: params.userId, revokedAt: null },
        data: { revokedAt: params.now, revokeReason: 'PASSWORD_RESET' },
      });

      return true;
    });
  }
}
