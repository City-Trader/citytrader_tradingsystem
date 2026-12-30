import { Inject, Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { EMAIL_PROVIDER, EmailProvider } from './email-provider.interface';

@Injectable()
export class EmailService {
  constructor(
    @Inject(EMAIL_PROVIDER) private readonly provider: EmailProvider,
    private readonly config: AppConfigService,
  ) {}

  public async sendVerificationEmail(to: string, rawToken: string): Promise<void> {
    const link = `${this.config.frontendUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
    await this.provider.send({
      to,
      category: 'EMAIL_VERIFICATION',
      subject: 'Verify your email — City Trader Community',
      text: `Please verify your email address within ${this.config.emailTokenTtlMin} minutes:\n${link}`,
      testToken: this.provider.providerName === 'TEST' ? rawToken : undefined,
    });
  }

  public async sendPasswordResetEmail(to: string, rawToken: string): Promise<void> {
    const link = `${this.config.frontendUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await this.provider.send({
      to,
      category: 'PASSWORD_RESET',
      subject: 'Password reset request — City Trader Community',
      text: `Reset your password within ${this.config.passwordResetTtlMin} minutes:\n${link}\nIf you did not request this, ignore this email.`,
      testToken: this.provider.providerName === 'TEST' ? rawToken : undefined,
    });
  }

  public async sendPasswordChangedNotice(to: string): Promise<void> {
    await this.provider.send({
      to,
      category: 'PASSWORD_CHANGED',
      subject: 'Your password was changed — City Trader Community',
      text: 'Your password has been changed and all existing sessions were revoked. Contact support immediately if this was not you.',
    });
  }

  public async sendIbDecisionEmail(
    to: string,
    decision: 'APPROVED' | 'REJECTED' | 'REVOKED',
    reason?: string,
  ): Promise<void> {
    const subjectMap = {
      APPROVED: 'IB verification approved — City Trader Community',
      REJECTED: 'IB verification update — City Trader Community',
      REVOKED: 'IB membership revoked — City Trader Community',
    };
    const bodyMap = {
      APPROVED:
        'Your IB membership verification has been approved. Note: IB membership does NOT authorize trade execution on your MT5 account.',
      REJECTED: `Your IB verification request was rejected.${reason ? ` Reason: ${reason}` : ''}`,
      REVOKED: `Your IB membership verification has been revoked.${reason ? ` Reason: ${reason}` : ''}`,
    };
    await this.provider.send({
      to,
      category:
        decision === 'APPROVED'
          ? 'IB_VERIFICATION_APPROVED'
          : decision === 'REJECTED'
            ? 'IB_VERIFICATION_REJECTED'
            : 'IB_VERIFICATION_REVOKED',
      subject: subjectMap[decision],
      text: bodyMap[decision],
    });
  }
}
