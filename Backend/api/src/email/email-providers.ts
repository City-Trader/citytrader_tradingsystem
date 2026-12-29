import { Logger } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';
import { AppConfigService } from '../config/app-config.service';
import { EmailProvider, OutboundEmail } from './email-provider.interface';

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

/**
 * Local development email provider (forbidden in NODE_ENV=production).
 * Logs masked delivery notice without exposing secrets or raw tokens in logs.
 */
export class DevEmailProvider implements EmailProvider {
  public readonly providerName = 'DEV' as const;
  private readonly logger = new Logger(DevEmailProvider.name);

  public async send(message: OutboundEmail): Promise<void> {
    this.logger.log(
      { to: maskEmail(message.to), category: message.category, subject: message.subject },
      '[DEV EMAIL] Delivery simulated (configure SMTP or Mailpit for real inbox testing).',
    );
  }
}

/**
 * In-memory email sink for automated unit/E2E tests (forbidden in NODE_ENV=production).
 */
export class TestEmailProvider implements EmailProvider {
  public readonly providerName = 'TEST' as const;
  public readonly sent: OutboundEmail[] = [];

  public async send(message: OutboundEmail): Promise<void> {
    this.sent.push({ ...message });
  }

  public getLatestFor(email: string, category?: OutboundEmail['category']): OutboundEmail | null {
    const normalized = email.trim().toLowerCase();
    for (let i = this.sent.length - 1; i >= 0; i -= 1) {
      const msg = this.sent[i];
      if (msg.to.toLowerCase() === normalized && (!category || msg.category === category)) {
        return msg;
      }
    }
    return null;
  }

  public clear(): void {
    this.sent.length = 0;
  }
}

/**
 * Configurable SMTP / transactional email provider powered by nodemailer.
 */
export class SmtpEmailProvider implements EmailProvider {
  public readonly providerName = 'SMTP' as const;
  private readonly logger = new Logger(SmtpEmailProvider.name);
  private readonly transporter: Transporter;

  constructor(private readonly config: AppConfigService) {
    this.transporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      auth:
        config.smtpUser && config.smtpPassword
          ? { user: config.smtpUser, pass: config.smtpPassword }
          : undefined,
    });
  }

  public async send(message: OutboundEmail): Promise<void> {
    try {
      await this.transporter.sendMail({
        from: this.config.emailFrom,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
    } catch (error) {
      this.logger.error(
        {
          to: maskEmail(message.to),
          category: message.category,
          err: error instanceof Error ? error.message : 'smtp_error',
        },
        'Failed delivering SMTP email.',
      );
      throw error;
    }
  }
}
