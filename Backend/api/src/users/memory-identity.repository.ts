import { ErrorCode, IBVerificationStatus, RoleName, UserStatus } from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AppException } from '../common/exceptions/app.exception';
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

/**
 * Non-production in-memory IdentityRepository (MARKET_STORE_DRIVER=memory only).
 * Supports IB status lookup callback so IB verification and identity stay synchronized.
 */
@Injectable()
export class MemoryIdentityRepository implements IdentityRepository {
  public readonly users = new Map<string, UserEntity>();
  public readonly userIdByEmail = new Map<string, string>();
  public readonly sessions = new Map<string, RefreshSessionEntity>();
  public readonly sessionIdByHash = new Map<string, string>();
  public readonly emailChallenges = new Map<string, ChallengeEntity>();
  public readonly resetChallenges = new Map<string, ChallengeEntity>();

  private ibStatusResolver: (userId: string) => IBVerificationStatus | 'NONE' = () => 'NONE';

  public setIbStatusResolver(resolver: (userId: string) => IBVerificationStatus | 'NONE'): void {
    this.ibStatusResolver = resolver;
  }

  private cloneUser(user: UserEntity): UserEntity {
    return {
      ...user,
      roles: [...user.roles],
      ibStatus: this.ibStatusResolver(user.id),
    };
  }

  public async createUserWithDefaultRole(input: CreateUserInput): Promise<UserEntity> {
    if (this.userIdByEmail.has(input.email)) {
      throw new AppException(
        ErrorCode.EMAIL_ALREADY_REGISTERED,
        'An account with this email address already exists.',
        HttpStatus.CONFLICT,
      );
    }
    const now = new Date();
    const user: UserEntity = {
      id: randomUUID(),
      email: input.email,
      passwordHash: input.passwordHash,
      displayName: input.displayName,
      status: UserStatus.ACTIVE,
      emailVerifiedAt: null,
      timezone: 'UTC',
      preferredLocale: 'en',
      tokenVersion: 0,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
      roles: [input.defaultRole],
      ibStatus: 'NONE',
    };
    this.users.set(user.id, user);
    this.userIdByEmail.set(user.email, user.id);
    return this.cloneUser(user);
  }

  public async findUserByEmail(email: string): Promise<UserEntity | null> {
    const id = this.userIdByEmail.get(email);
    const user = id ? this.users.get(id) : undefined;
    return user ? this.cloneUser(user) : null;
  }

  public async findUserById(userId: string): Promise<UserEntity | null> {
    const user = this.users.get(userId);
    return user ? this.cloneUser(user) : null;
  }

  public async listUsers(params: UserQueryParams): Promise<{ items: UserEntity[]; total: number }> {
    const q = params.search?.toLowerCase();
    const filtered = Array.from(this.users.values())
      .map((u) => this.cloneUser(u))
      .filter((u) => {
        if (params.status && u.status !== params.status) return false;
        if (params.role && !u.roles.includes(params.role)) return false;
        if (
          q &&
          !u.email.toLowerCase().includes(q) &&
          !(u.displayName ?? '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const start = (params.page - 1) * params.limit;
    return { total: filtered.length, items: filtered.slice(start, start + params.limit) };
  }

  public async updateUserProfile(userId: string, data: UpdateProfileInput): Promise<UserEntity> {
    const user = this.users.get(userId);
    if (!user) throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    if (data.displayName !== undefined) user.displayName = data.displayName;
    if (data.timezone !== undefined) user.timezone = data.timezone;
    if (data.preferredLocale !== undefined) user.preferredLocale = data.preferredLocale;
    user.updatedAt = new Date();
    return this.cloneUser(user);
  }

  public async markEmailVerified(userId: string, verifiedAt: Date): Promise<UserEntity> {
    const user = this.users.get(userId);
    if (!user) throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    user.emailVerifiedAt = verifiedAt;
    user.updatedAt = verifiedAt;
    return this.cloneUser(user);
  }

  public async updateLastLogin(userId: string, at: Date): Promise<void> {
    const user = this.users.get(userId);
    if (user) {
      user.lastLoginAt = at;
      user.updatedAt = at;
    }
  }

  public async updatePasswordAndBumpVersion(userId: string, passwordHash: string): Promise<void> {
    const user = this.users.get(userId);
    if (!user) return;
    user.passwordHash = passwordHash;
    user.tokenVersion += 1;
    user.updatedAt = new Date();
    await this.revokeAllUserSessions(userId, 'PASSWORD_CHANGED', new Date());
  }

  public async setUserStatus(userId: string, status: UserStatus): Promise<UserEntity> {
    const user = this.users.get(userId);
    if (!user) throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    user.status = status;
    user.updatedAt = new Date();
    if (status !== UserStatus.ACTIVE) {
      await this.revokeAllUserSessions(userId, 'ACCOUNT_DISABLED', new Date());
    }
    return this.cloneUser(user);
  }

  public async assignRole(userId: string, role: RoleName): Promise<void> {
    const user = this.users.get(userId);
    if (user && !user.roles.includes(role)) {
      user.roles.push(role);
      user.updatedAt = new Date();
    }
  }

  public async removeRole(userId: string, role: RoleName): Promise<void> {
    const user = this.users.get(userId);
    if (user) {
      user.roles = user.roles.filter((r) => r !== role);
      user.updatedAt = new Date();
    }
  }

  private countActiveSuperAdmins(): number {
    let count = 0;
    for (const u of this.users.values()) {
      if (u.status === UserStatus.ACTIVE && u.roles.includes(RoleName.SUPER_ADMIN)) {
        count += 1;
      }
    }
    return count;
  }

  public async updateUserRolesAtomic(params: {
    userId: string;
    roles: RoleName[];
    grantedById: string;
    now: Date;
    revokeSessions: boolean;
    revokeReason: string;
  }): Promise<{ user: UserEntity; beforeRoles: RoleName[]; revokedSessions: number }> {
    const user = this.users.get(params.userId);
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    }
    const beforeRoles = [...user.roles];
    const nextRoles = Array.from(new Set(params.roles));

    const wasActiveSuper =
      user.status === UserStatus.ACTIVE && beforeRoles.includes(RoleName.SUPER_ADMIN);
    const staysSuper = nextRoles.includes(RoleName.SUPER_ADMIN);
    if (wasActiveSuper && !staysSuper && this.countActiveSuperAdmins() <= 1) {
      throw new AppException(
        ErrorCode.CONFLICT,
        'Cannot remove SUPER_ADMIN from the final active SUPER_ADMIN account.',
        HttpStatus.CONFLICT,
      );
    }

    user.roles = nextRoles;
    user.updatedAt = params.now;
    let revokedSessions = 0;
    if (params.revokeSessions) {
      user.tokenVersion += 1;
      revokedSessions = await this.revokeAllUserSessions(
        params.userId,
        params.revokeReason,
        params.now,
      );
    }
    return { user: this.cloneUser(user), beforeRoles, revokedSessions };
  }

  public async suspendUserAtomic(params: {
    userId: string;
    reason: string;
    now: Date;
  }): Promise<{ user: UserEntity; beforeStatus: UserStatus; revokedSessions: number }> {
    const user = this.users.get(params.userId);
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    }
    const beforeStatus = user.status;
    if (
      beforeStatus === UserStatus.ACTIVE &&
      user.roles.includes(RoleName.SUPER_ADMIN) &&
      this.countActiveSuperAdmins() <= 1
    ) {
      throw new AppException(
        ErrorCode.CONFLICT,
        'Cannot suspend the final active SUPER_ADMIN account.',
        HttpStatus.CONFLICT,
      );
    }

    user.status = UserStatus.SUSPENDED;
    user.tokenVersion += 1;
    user.updatedAt = params.now;
    const revokedSessions = await this.revokeAllUserSessions(
      params.userId,
      params.reason || 'ACCOUNT_SUSPENDED',
      params.now,
    );
    return { user: this.cloneUser(user), beforeStatus, revokedSessions };
  }

  public async reactivateUserAtomic(params: {
    userId: string;
    now: Date;
  }): Promise<{ user: UserEntity; beforeStatus: UserStatus }> {
    const user = this.users.get(params.userId);
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    }
    const beforeStatus = user.status;
    user.status = UserStatus.ACTIVE;
    user.updatedAt = params.now;
    // Never restores previously revoked sessions.
    return { user: this.cloneUser(user), beforeStatus };
  }

  public async createSession(input: CreateSessionInput): Promise<RefreshSessionEntity> {
    const session: RefreshSessionEntity = {
      id: randomUUID(),
      userId: input.userId,
      familyId: input.familyId,
      tokenHash: input.tokenHash,
      replacedBySessionId: null,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
      expiresAt: input.expiresAt,
      lastUsedAt: null,
      revokedAt: null,
      revokeReason: null,
      createdAt: new Date(),
    };
    this.sessions.set(session.id, session);
    this.sessionIdByHash.set(session.tokenHash, session.id);
    return { ...session };
  }

  public async findSessionByTokenHash(tokenHash: string): Promise<RefreshSessionEntity | null> {
    const id = this.sessionIdByHash.get(tokenHash);
    const s = id ? this.sessions.get(id) : undefined;
    return s ? { ...s } : null;
  }

  public async findSessionById(sessionId: string): Promise<RefreshSessionEntity | null> {
    const s = this.sessions.get(sessionId);
    return s ? { ...s } : null;
  }

  public async listActiveSessionsForUser(
    userId: string,
    now: Date,
  ): Promise<RefreshSessionEntity[]> {
    return Array.from(this.sessions.values())
      .filter((s) => s.userId === userId && s.revokedAt === null && s.expiresAt > now)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((s) => ({ ...s }));
  }

  public async rotateSessionAtomic(params: {
    tokenHash: string;
    newTokenHash: string;
    newExpiresAt: Date;
    userAgent: string | null;
    ipAddress: string | null;
    now: Date;
  }): Promise<RotateSessionResult> {
    const id = this.sessionIdByHash.get(params.tokenHash);
    const existing = id ? this.sessions.get(id) : undefined;
    if (!existing) return { status: 'NOT_FOUND' };

    if (existing.replacedBySessionId !== null || existing.revokeReason === 'ROTATED') {
      await this.revokeFamily(existing.familyId, 'REUSE_DETECTED', params.now);
      return { status: 'REUSED', userId: existing.userId, familyId: existing.familyId };
    }
    if (existing.revokedAt !== null) {
      return { status: 'REVOKED', reason: existing.revokeReason };
    }
    if (existing.expiresAt <= params.now) {
      return { status: 'EXPIRED' };
    }

    const next: RefreshSessionEntity = {
      id: randomUUID(),
      userId: existing.userId,
      familyId: existing.familyId,
      tokenHash: params.newTokenHash,
      replacedBySessionId: null,
      userAgent: params.userAgent,
      ipAddress: params.ipAddress,
      expiresAt: params.newExpiresAt,
      lastUsedAt: params.now,
      revokedAt: null,
      revokeReason: null,
      createdAt: params.now,
    };

    existing.revokedAt = params.now;
    existing.lastUsedAt = params.now;
    existing.revokeReason = 'ROTATED';
    existing.replacedBySessionId = next.id;

    this.sessions.set(next.id, next);
    this.sessionIdByHash.set(next.tokenHash, next.id);
    return { status: 'ROTATED', session: { ...next } };
  }

  public async revokeSessionByIdForUser(
    sessionId: string,
    userId: string,
    reason: string,
    now: Date,
  ): Promise<boolean> {
    const s = this.sessions.get(sessionId);
    if (!s || s.userId !== userId || s.revokedAt !== null) return false;
    s.revokedAt = now;
    s.revokeReason = reason;
    return true;
  }

  public async revokeSessionById(sessionId: string, reason: string, now: Date): Promise<boolean> {
    const s = this.sessions.get(sessionId);
    if (!s || s.revokedAt !== null) return false;
    s.revokedAt = now;
    s.revokeReason = reason;
    return true;
  }

  public async revokeFamily(familyId: string, reason: string, now: Date): Promise<number> {
    let count = 0;
    for (const s of this.sessions.values()) {
      if (s.familyId === familyId && s.revokedAt === null) {
        s.revokedAt = now;
        s.revokeReason = reason;
        count += 1;
      }
    }
    return count;
  }

  public async revokeAllUserSessions(userId: string, reason: string, now: Date): Promise<number> {
    const user = this.users.get(userId);
    if (user) {
      user.tokenVersion += 1;
      user.updatedAt = now;
    }
    let count = 0;
    for (const s of this.sessions.values()) {
      if (s.userId === userId && s.revokedAt === null) {
        s.revokedAt = now;
        s.revokeReason = reason;
        count += 1;
      }
    }
    return count;
  }

  public async getLatestEmailChallengeForUser(userId: string): Promise<ChallengeEntity | null> {
    const list = Array.from(this.emailChallenges.values())
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return list[0] ? { ...list[0] } : null;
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
    for (const c of this.emailChallenges.values()) {
      if (c.userId === params.userId && c.consumedAt === null && c.invalidatedAt === null) {
        c.invalidatedAt = params.now;
      }
    }
    const ch: ChallengeEntity = {
      id: randomUUID(),
      userId: params.userId,
      email: params.email,
      tokenHash: params.tokenHash,
      expiresAt: params.expiresAt,
      consumedAt: null,
      invalidatedAt: null,
      attempts: 0,
      maxAttempts: params.maxAttempts,
      createdIp: params.createdIp,
      createdAt: params.now,
    };
    this.emailChallenges.set(ch.id, ch);
    return { ...ch };
  }

  public async findEmailChallengeByHash(tokenHash: string): Promise<ChallengeEntity | null> {
    for (const c of this.emailChallenges.values()) {
      if (c.tokenHash === tokenHash) return { ...c };
    }
    return null;
  }

  public async incrementEmailChallengeAttempt(id: string): Promise<number> {
    const c = this.emailChallenges.get(id);
    if (!c) return 0;
    c.attempts += 1;
    return c.attempts;
  }

  public async consumeEmailChallengeAndVerifyUser(
    challengeId: string,
    userId: string,
    now: Date,
  ): Promise<{ consumed: boolean; user: UserEntity }> {
    const c = this.emailChallenges.get(challengeId);
    const user = this.users.get(userId);
    if (!user) throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    if (!c || c.userId !== userId || c.consumedAt !== null || c.invalidatedAt !== null || c.expiresAt <= now) {
      return { consumed: false, user: this.cloneUser(user) };
    }
    c.consumedAt = now;
    for (const other of this.emailChallenges.values()) {
      if (other.userId === userId && other.consumedAt === null && other.invalidatedAt === null) {
        other.invalidatedAt = now;
      }
    }
    user.emailVerifiedAt = now;
    user.updatedAt = now;
    return { consumed: true, user: this.cloneUser(user) };
  }

  public async getLatestResetChallengeForUser(userId: string): Promise<ChallengeEntity | null> {
    const list = Array.from(this.resetChallenges.values())
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return list[0] ? { ...list[0] } : null;
  }

  public async createResetChallenge(params: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    maxAttempts: number;
    requestedIp: string | null;
    now: Date;
  }): Promise<ChallengeEntity> {
    for (const c of this.resetChallenges.values()) {
      if (c.userId === params.userId && c.consumedAt === null && c.invalidatedAt === null) {
        c.invalidatedAt = params.now;
      }
    }
    const ch: ChallengeEntity = {
      id: randomUUID(),
      userId: params.userId,
      tokenHash: params.tokenHash,
      expiresAt: params.expiresAt,
      consumedAt: null,
      invalidatedAt: null,
      attempts: 0,
      maxAttempts: params.maxAttempts,
      createdIp: params.requestedIp,
      createdAt: params.now,
    };
    this.resetChallenges.set(ch.id, ch);
    return { ...ch };
  }

  public async findResetChallengeByHash(tokenHash: string): Promise<ChallengeEntity | null> {
    for (const c of this.resetChallenges.values()) {
      if (c.tokenHash === tokenHash) return { ...c };
    }
    return null;
  }

  public async incrementResetChallengeAttempt(id: string): Promise<number> {
    const c = this.resetChallenges.get(id);
    if (!c) return 0;
    c.attempts += 1;
    return c.attempts;
  }

  public async consumeResetChallengeAndUpdatePassword(params: {
    challengeId: string;
    userId: string;
    passwordHash: string;
    now: Date;
  }): Promise<boolean> {
    const c = this.resetChallenges.get(params.challengeId);
    const user = this.users.get(params.userId);
    if (!c || !user || c.userId !== params.userId || c.consumedAt !== null || c.invalidatedAt !== null || c.expiresAt <= params.now) {
      return false;
    }
    c.consumedAt = params.now;
    for (const other of this.resetChallenges.values()) {
      if (other.userId === params.userId && other.consumedAt === null && other.invalidatedAt === null) {
        other.invalidatedAt = params.now;
      }
    }
    user.passwordHash = params.passwordHash;
    user.updatedAt = params.now;
    await this.revokeAllUserSessions(params.userId, 'PASSWORD_RESET', params.now);
    return true;
  }
}
