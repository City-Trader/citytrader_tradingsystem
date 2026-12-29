import {
  IBVerificationCheckResult,
  IBVerificationProvider,
  IBVerificationRequest,
} from '../interfaces/ib-verification-provider.interface';

/**
 * Default safe IB verification provider until official Lirunex Partner API access is confirmed.
 * Never marks users as VERIFIED without documentary evidence.
 */
export class ManualIBVerificationProvider implements IBVerificationProvider {
  public readonly isApiAvailable = false;

  public async verifyMembership(_input: IBVerificationRequest): Promise<IBVerificationCheckResult> {
    return {
      status: 'UNAVAILABLE',
      method: 'MANUAL_ADMIN_REVIEW',
      evidenceNote:
        'Official Lirunex Partner API is not configured. Route request to manual admin review.',
    };
  }
}
