import { IBVerificationStatus, RoleName, UserStatus } from '@bui-help/shared-types';

export const IDENTITY_REPOSITORY = Symbol('IDENTITY_REPOSITORY');

export interface UserEntity {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string | null;
  status: UserStatus;
  emailVerifiedAt: Date | null;
  timezone: string;
  preferredLocale: string;
  tokenVersion: number;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  roles: RoleName[];
  ibStatus: IBVerificationStatus | 'NONE';
}

export interface RefreshSessionEntity {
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
}

export interface ChallengeEntity {
  id: string;
  userId: string;
  email?: string;
  tokenHash: string;
  expiresAt: Date;
  consumedAt: Date | null;
  invalidatedAt: Date | null;
  attempts: number;
  maxAttempts: number;
  createdIp: string | null;
  createdAt: Date;
}

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  displayName: string | null;
  defaultRole: RoleName;
}

export interface UpdateProfileInput {
  displayName?: string;
  timezone?: string;
  preferredLocale?: string;
}

export interface CreateSessionInput {
  userId: string;
  familyId: string;
  tokenHash: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
}

export type RotateSessionResult =
  | { status: 'ROTATED'; session: RefreshSessionEntity }
  | { status: 'NOT_FOUND' }
  | { status: 'EXPIRED' }
  | { status: 'REVOKED'; reason: string | null }
  | { status: 'REUSED'; userId: string; familyId: string };

export interface UserQueryParams {
  page: number;
  limit: number;
  search?: string;
  role?: RoleName;
  status?: UserStatus;
}

export interface IdentityRepository {
  createUserWithDefaultRole(input: CreateUserInput): Promise<UserEntity>;
  findUserByEmail(email: string): Promise<UserEntity | null>;
  findUserById(userId: string): Promise<UserEntity | null>;
  listUsers(params: UserQueryParams): Promise<{ items: UserEntity[]; total: number }>;
  updateUserProfile(userId: string, data: UpdateProfileInput): Promise<UserEntity>;
  markEmailVerified(userId: string, verifiedAt: Date): Promise<UserEntity>;
  updateLastLogin(userId: string, at: Date): Promise<void>;
  updatePasswordAndBumpVersion(userId: string, passwordHash: string): Promise<void>;
  setUserStatus(userId: string, status: UserStatus): Promise<UserEntity>;
  assignRole(userId: string, role: RoleName, grantedById?: string): Promise<void>;
  removeRole(userId: string, role: RoleName): Promise<void>;
  updateUserRolesAtomic(params: {
    userId: string;
    roles: RoleName[];
    grantedById: string;
    now: Date;
    revokeSessions: boolean;
    revokeReason: string;
  }): Promise<{ user: UserEntity; beforeRoles: RoleName[]; revokedSessions: number }>;
  suspendUserAtomic(params: {
    userId: string;
    reason: string;
    now: Date;
  }): Promise<{ user: UserEntity; beforeStatus: UserStatus; revokedSessions: number }>;
  reactivateUserAtomic(params: {
    userId: string;
    now: Date;
  }): Promise<{ user: UserEntity; beforeStatus: UserStatus }>;

  // Refresh Sessions
  createSession(input: CreateSessionInput): Promise<RefreshSessionEntity>;
  findSessionByTokenHash(tokenHash: string): Promise<RefreshSessionEntity | null>;
  findSessionById(sessionId: string): Promise<RefreshSessionEntity | null>;
  listActiveSessionsForUser(userId: string, now: Date): Promise<RefreshSessionEntity[]>;
  rotateSessionAtomic(params: {
    tokenHash: string;
    newTokenHash: string;
    newExpiresAt: Date;
    userAgent: string | null;
    ipAddress: string | null;
    now: Date;
  }): Promise<RotateSessionResult>;
  revokeSessionByIdForUser(
    sessionId: string,
    userId: string,
    reason: string,
    now: Date,
  ): Promise<boolean>;
  revokeSessionById(sessionId: string, reason: string, now: Date): Promise<boolean>;
  revokeFamily(familyId: string, reason: string, now: Date): Promise<number>;
  revokeAllUserSessions(userId: string, reason: string, now: Date): Promise<number>;

  // Email verification challenges
  getLatestEmailChallengeForUser(userId: string): Promise<ChallengeEntity | null>;
  createEmailChallenge(params: {
    userId: string;
    email: string;
    tokenHash: string;
    expiresAt: Date;
    maxAttempts: number;
    createdIp: string | null;
    now: Date;
  }): Promise<ChallengeEntity>;
  findEmailChallengeByHash(tokenHash: string): Promise<ChallengeEntity | null>;
  incrementEmailChallengeAttempt(id: string): Promise<number>;
  consumeEmailChallengeAndVerifyUser(
    challengeId: string,
    userId: string,
    now: Date,
  ): Promise<{ consumed: boolean; user: UserEntity }>;

  // Password reset challenges
  getLatestResetChallengeForUser(userId: string): Promise<ChallengeEntity | null>;
  createResetChallenge(params: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    maxAttempts: number;
    requestedIp: string | null;
    now: Date;
  }): Promise<ChallengeEntity>;
  findResetChallengeByHash(tokenHash: string): Promise<ChallengeEntity | null>;
  incrementResetChallengeAttempt(id: string): Promise<number>;
  consumeResetChallengeAndUpdatePassword(params: {
    challengeId: string;
    userId: string;
    passwordHash: string;
    now: Date;
  }): Promise<boolean>;
}
