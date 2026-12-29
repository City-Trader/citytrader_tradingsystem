import { IBVerificationStatus } from '@bui-help/shared-types';

export const IB_VERIFICATION_PROVIDER = Symbol('IB_VERIFICATION_PROVIDER');

export interface IBVerificationRequest {
  mt5AccountId: string;
  brokerServerName: string;
  email: string;
}

export interface IBVerificationCheckResult {
  status: IBVerificationStatus | 'UNAVAILABLE';
  method: 'LIRUNEX_PARTNER_API' | 'MANUAL_ADMIN_REVIEW';
  providerReference?: string;
  evidenceNote: string;
}

/**
 * Separated IB Verification Provider contract (Phase 3).
 * IB membership verification NEVER grants account trading permission.
 */
export interface IBVerificationProvider {
  readonly isApiAvailable: boolean;
  verifyMembership(input: IBVerificationRequest): Promise<IBVerificationCheckResult>;
}
