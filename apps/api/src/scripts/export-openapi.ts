import { mkdirSync, writeFileSync } from 'fs';
import { dirname, resolve } from 'path';
import { NestFactory } from '@nestjs/core';
import { createSwaggerDocument } from '../config/swagger.config';

async function exportOpenApi(): Promise<void> {
  // Set offline mock drivers BEFORE dynamically importing AppModule so ConfigModule caches them.
  process.env.NODE_ENV = 'test';
  process.env.MARKET_STORE_DRIVER = 'memory';
  process.env.CACHE_DRIVER = 'memory';
  process.env.MARKET_DATA_PROVIDER = 'MOCK';
  process.env.EMAIL_PROVIDER = 'TEST';
  process.env.LOG_LEVEL = 'silent';

  const { AppModule } = await import('../app.module');
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  await app.init();

  const document = createSwaggerDocument(app);
  const outPath = resolve(__dirname, '../../../../docs/frontend-handoff/openapi.v1.json');
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');

  await app.close();
  process.stdout.write(`Exported OpenAPI specification to ${outPath}\n`);
}

exportOpenApi().catch((err) => {
  console.error('Failed to export OpenAPI specification:', err);
  process.exit(1);
});
