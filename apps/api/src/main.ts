import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { AppConfigService } from './config/app-config.service';
import { createCorsMatcher } from './config/cors.util';
import { createSwaggerDocument } from './config/swagger.config';
import { ConfiguredIoAdapter } from './websocket/configured-io.adapter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  const logger = app.get(Logger);
  app.useLogger(logger);

  const config = app.get(AppConfigService);

  // Security headers (allow Swagger assets cleanly only when Swagger is enabled)
  app.use(cookieParser());
  app.use(
    helmet({
      contentSecurityPolicy: config.swaggerEnabled ? false : undefined,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  const corsMatcher = createCorsMatcher({
    allowedOrigins: config.corsOrigins,
    previewOriginRegex: config.corsPreviewOriginRegex,
    isProduction: config.isProduction,
  });

  app.enableCors({
    origin: corsMatcher.expressOrigin,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-Idempotency-Key'],
    exposedHeaders: ['X-Request-Id'],
  });

  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  app.useWebSocketAdapter(new ConfiguredIoAdapter(app));
  app.enableShutdownHooks();

  if (config.swaggerEnabled) {
    const document = createSwaggerDocument(app);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: { persistAuthorization: true },
    });
  }

  await app.listen(config.port, '0.0.0.0');
  logger.log(
    `Bui & Help Trading API listening on http://localhost:${config.port}/api/v1 (provider=${config.marketDataProvider}, store=${config.marketStoreDriver}, cache=${config.cacheDriver})`,
  );
  if (config.swaggerEnabled) {
    logger.log(`Swagger UI available at http://localhost:${config.port}/api/docs`);
  }
}

void bootstrap();
