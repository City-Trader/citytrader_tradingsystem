import {
  IBVerificationDto,
  IBVerificationMethod,
  IBVerificationReviewDto,
  IBVerificationStatus,
} from '@bui-help/shared-types';

export const IB_VERIFICATION_REPOSITORY = Symbol('IB_VERIFICATION_REPOSITORY');

export interface CreateIbVerificationInput {
  userId: string;
  mt5AccountId: string;
  brokerServerName: string;
  submittedEmail: string;
  method: IBVerificationMethod;
  providerReference: string | null;
  evidenceNotes: string | null;
}

export interface IbVerificationListParams {
  page: number;
  limit: number;
  status?: IBVerificationStatus;
  mt5AccountId?: string;
  from?: Date;
  to?: Date;
}

export interface TransitionIbInput {
  id: string;
  expectedFromStatus: IBVerificationStatus;
  toStatus: IBVerificationStatus;
  decision: 'APPROVED' | 'REJECTED' | 'REVOKED';
  reviewerId: string;
  reason?: string;
  evidenceReference?: string;
  notes?: string;
  notificationTitle: string;
  notificationBody: string;
  notificationDedupeKey: string;
  now: Date;
}

export type TransitionIbResult =
  | { ok: true; record: IBVerificationDto }
  | { ok: false; error: 'NOT_FOUND' | 'INVALID_TRANSITION' | 'ACCOUNT_CONFLICT' };

export interface IbVerificationRepository {
  createPending(input: CreateIbVerificationInput): Promise<IBVerificationDto>;
  findLatestForUser(userId: string): Promise<IBVerificationDto | null>;
  findHistoryForUser(userId: string): Promise<IBVerificationDto[]>;
  findById(id: string): Promise<IBVerificationDto | null>;
  hasActivePendingForUser(userId: string): Promise<boolean>;
  findVerifiedClaimForAccount(
    mt5AccountId: string,
    brokerServerName: string,
  ): Promise<{ id: string; userId: string } | null>;
  listForAdmin(params: IbVerificationListParams): Promise<{ items: IBVerificationDto[]; total: number }>;
  transitionAtomic(input: TransitionIbInput): Promise<TransitionIbResult>;
}

export type { IBVerificationReviewDto };
