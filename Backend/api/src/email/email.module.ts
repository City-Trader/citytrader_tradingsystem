import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { EMAIL_PROVIDER } from './email-provider.interface';
import { DevEmailProvider, SmtpEmailProvider, TestEmailProvider } from './email-providers';
import { EmailService } from './email.service';

@Global()
@Module({
  providers: [
    {
      provide: EMAIL_PROVIDER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        if (config.emailProvider === 'SMTP') {
          return new SmtpEmailProvider(config);
        }
        if (config.emailProvider === 'TEST') {
          if (config.isProduction) {
            throw new Error('TestEmailProvider is strictly forbidden in production.');
          }
          return new TestEmailProvider();
        }
        if (config.isProduction) {
          throw new Error('DevEmailProvider is strictly forbidden in production.');
        }
        return new DevEmailProvider();
      },
    },
    EmailService,
  ],
  exports: [EMAIL_PROVIDER, EmailService],
})
export class EmailModule {}
