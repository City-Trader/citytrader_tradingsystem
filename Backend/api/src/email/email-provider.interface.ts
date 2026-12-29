export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');

export interface OutboundEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  category:
    | 'EMAIL_VERIFICATION'
    | 'PASSWORD_RESET'
    | 'PASSWORD_CHANGED'
    | 'IB_VERIFICATION_APPROVED'
    | 'IB_VERIFICATION_REJECTED'
    | 'IB_VERIFICATION_REVOKED';
  /** Raw token attached solely for TestEmailProvider assertions in non-production tests. */
  testToken?: string;
}

export interface EmailProvider {
  readonly providerName: 'DEV' | 'SMTP' | 'TEST';
  send(message: OutboundEmail): Promise<void>;
}
