import {
  MembershipDto,
  MembershipStatus,
  TelegramSyncStatus,
} from '@bui-help/shared-types';

export const MEMBERSHIP_REPOSITORY = Symbol('MEMBERSHIP_REPOSITORY');

export interface MembershipRepository {
  getOrCreateForUser(userId: string): Promise<MembershipDto>;
  findByUserId(userId: string): Promise<MembershipDto | null>;
  findById(id: string): Promise<MembershipDto | null>;
  listAll(page: number, limit: number, status?: MembershipStatus): Promise<{ items: MembershipDto[]; total: number }>;
  findExpiredActive(now: Date): Promise<MembershipDto[]>;
  transitionStatus(input: {
    id: string;
    toStatus: MembershipStatus;
    actorUserId: string | null;
    reason: string;
    expiresAt?: Date | null;
    source?: string;
    telegramSyncStatus?: TelegramSyncStatus;
  }): Promise<MembershipDto>;
  recordSyncAttempt(input: {
    membershipId: string;
    action: string;
    syncStatus: TelegramSyncStatus;
    providerRef?: string | null;
    errorMessage?: string | null;
  }): Promise<void>;
}
