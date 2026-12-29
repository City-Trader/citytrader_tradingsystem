import { ErrorCode, IBVerificationMethod, IBVerificationStatus } from '@bui-help/shared-types';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import {
  IBVerificationCheckResult,
  IBVerificationProvider,
  IBVerificationRequest,
} from '../interfaces/ib-verification-provider.interface';

/**
 * Configuration-safe boundary for the official Lirunex Partner API.
 * Does NOT invent endpoints, scrape dashboards, or use undocumented credentials.
 */
export class LirunexIBVerificationProvider implements IBVerificationProvider {
  public readonly isApiAvailable = false;

  public async verifyMembership(_input: IBVerificationRequest): Promise<IBVerificationCheckResult> {
    throw new AppException(
      ErrorCode.PROVIDER_NOT_CONFIGURED,
      'Official Lirunex Partner API access is not configured. Use MANUAL admin review.',
      HttpStatus.SERVICE_UNAVAILABLE,
      { provider: IBVerificationMethod.LIRUNEX_PARTNER_API },
    );
  }
}

/**
 * Simulated IB verification provider strictly restricted to development/test environments.
 * Never grants real production membership and routes requests with a simulated note.
 */
export class MockIBVerificationProvider implements IBVerificationProvider {
  public readonly isApiAvailable = true;

  public async verifyMembership(input: IBVerificationRequest): Promise<IBVerificationCheckResult> {
    return {
      status: IBVerificationStatus.PENDING,
      method: 'MANUAL_ADMIN_REVIEW',
      providerReference: `MOCK-IB-${input.mt5AccountId}`,
      evidenceNote:
        '[SIMULATED MOCK IB CHECK] No real broker API was contacted. Awaiting admin approval.',
    };
  }
}
