import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

export const API_CONTRACT_VERSION = '0.2.0';

export function createSwaggerDocument(app: INestApplication): OpenAPIObject {
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Bui & Help Trading WebApp API')
    .setDescription(
      'Versioned REST API contract for the separate `bui-help-frontend` Next.js/Vercel repository ' +
        '(Phase 1 Foundation, Phase 2 Real-Time Chart MVP, Phase 3 Auth / RBAC / IB Verification). ' +
        'Default local market data source is SIMULATED MOCK data — never presented as live broker quotes. ' +
        'Global trading and live trading remain disabled.',
    )
    .setVersion(API_CONTRACT_VERSION)
    .addServer('http://localhost:4000', 'Local Development')
    .addServer('https://staging-api.example.com', 'Staging (placeholder domain)')
    .addServer('https://api.example.com', 'Production (placeholder domain)')
    .addBearerAuth()
    .addCookieAuth('buihelp_refresh_token')
    .build();

  return SwaggerModule.createDocument(app, swaggerConfig);
}
