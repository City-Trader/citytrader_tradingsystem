import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

export const API_CONTRACT_VERSION = '0.5.3';

export function createSwaggerDocument(app: INestApplication): OpenAPIObject {
  const swaggerConfig = new DocumentBuilder()
    .setTitle('City Trader Trading WebApp API')
    .setDescription(
      'Versioned REST API contract for the separate City Trader Next.js/Vercel frontend repository ' +
        '(Phase 1 Foundation, Phase 2 Real-Time Chart MVP, Phase 3 Auth / RBAC / Deprecated Legacy IB Records, ' +
        'Phase 4 Key Levels / Indicators / Strategy Framework / Signals / Risk Calculator, ' +
        'Phase 5 MT5 Account Management / Simulated Demo Bulk TP-SL / Private /account WebSocket, ' +
        'Phase 6 Economic Calendar / News Alerts / BullMQ Workers / Notifications & /notifications WS / Telegram Bot & Linking / Independent VIP_MEMBER Membership / Trading Journal / Analytics, ' +
        'Phase 6.1 MetaRPC Option B REST/WS Read-Only DEMO Integration [upstream terminal read-only protection remains NOT_VERIFIED; Python MT5 Bridge preserved], ' +
        'Phase 7 Backend Integration Support [SUPER_ADMIN-only user role/suspend/reactivate APIs, user-owned NewsAlertRule CRUD, opt-in dev seed accounts, staging hardening]). ' +
        'IB verification is NO LONGER required for City Trader access. Legacy /ib endpoints are deprecated and preserved for historical audit records only. ' +
        'Default local market data and economic calendar sources are SIMULATED MOCK data — never presented as live feeds. ' +
        'Production Buy/Sell strategies remain disabled until owner approval. ' +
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
