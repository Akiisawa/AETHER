import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AetherLogger } from '@aether/observability';
import { AppModule } from './app.module.js';
import { createAetherPlatform } from './platform.provider.js';
import { seedDemoEnvironment } from './seed.js';
import { AetherExceptionFilter } from './security/exception-filter.js';
import { correlationAndRateLimitMiddleware } from './security/rate-limit.middleware.js';

const logger = new AetherLogger('aether-api');

async function bootstrap(): Promise<void> {
  const platform = await createAetherPlatform();

  if (process.env.AETHER_AUTO_SEED !== 'false') {
    await seedDemoEnvironment(platform);
  }

  const app = await NestFactory.create(AppModule.register(platform), {
    logger: ['error', 'warn'],
  });

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:5174')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'X-Tenant-Id',
      'X-Company-Id',
      'X-Branch-Id',
      'X-Correlation-Id',
      'Idempotency-Key',
    ],
  });

  app.use(correlationAndRateLimitMiddleware);
  app.useGlobalFilters(new AetherExceptionFilter());

  const swaggerCfg = new DocumentBuilder()
    .setTitle('AETHER ERP API')
    .setDescription('AETHER — Enterprise Resource Planning (Developed by DOT — Design, Operação e Tecnologia)')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  const doc = SwaggerModule.createDocument(app, swaggerCfg);
  SwaggerModule.setup('api/docs', app, doc);

  const port = Number(process.env.API_PORT ?? 3000);
  const host = process.env.API_HOST ?? '0.0.0.0';
  await app.listen(port, host);

  logger.info('AETHER API listening', {
    url: `http://localhost:${port}`,
    docsUrl: `http://localhost:${port}/api/docs`,
    dbDriver: platform.db.driver,
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    platform.stopBackgroundRelay();
    await app.close();
    await platform.db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  logger.error('Fatal API bootstrap failure', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
