import { INestApplication, Type, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { writeFileSync } from 'node:fs';
import { AllExceptionsFilter } from './errors';
import { JsonLogger } from './logger';
import { requestLogging } from './middleware';
import { httpMetrics, startMetricsServer } from './metrics';

export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Environment variable ${name} is not set`);
  return value;
}

/** TypeORM options for a service: its own database role, its own schema, no automatic schema changes. */
export function databaseOptions(schema: string, entities: Type<unknown>[]) {
  return {
    type: 'postgres' as const,
    url: required('DATABASE_URL'),
    schema,
    entities,
    synchronize: false,
    migrationsRun: false,
    extra: { max: 10, connectionTimeoutMillis: 3000, statement_timeout: 5000 },
  };
}

export const authGuardProvider = (guard: Type<unknown>) => ({ provide: APP_GUARD, useClass: guard });

/**
 * Builds a service the same way everywhere: logger, correlation ID, metrics, validation, errors, OpenAPI. Does not
 * listen: startService() does, and the integration tests call app.listen(0) on an app built here.
 */
export async function createService(
  module: Type<unknown>,
  service: string,
  title: string,
  description: string,
): Promise<INestApplication> {
  const logger = new JsonLogger(service);
  const app = await NestFactory.create(module, { logger });
  app.use(requestLogging(logger));
  app.use(httpMetrics());
  startMetricsServer();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter(logger));
  app.enableShutdownHooks();

  // The services are reached through the gateway at /api/<service>; with this server "Try it out" in the Swagger UI
  // at /api/<service>/docs sends requests to the right path.
  const config = new DocumentBuilder()
    .setTitle(title)
    .setDescription(description)
    .setVersion('1.0.0')
    .addServer(`/api/${service}`, 'Through the API gateway')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', in: 'header', name: 'x-internal-token' }, 'internal')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  // Endpoints marked @Public() need no token: their operations get an empty security list instead of the bearer
  // scheme of their controller, so the description matches what the gateway and the guard do.
  for (const item of Object.values(document.paths)) {
    for (const op of Object.values(item) as { security?: unknown[]; 'x-public'?: boolean }[]) {
      if (op && typeof op === 'object' && op['x-public']) {
        op.security = [];
        delete op['x-public'];
      }
    }
  }
  SwaggerModule.setup('docs', app, document, { jsonDocumentUrl: 'openapi.json' });
  if (process.env.OPENAPI_OUT) writeFileSync(process.env.OPENAPI_OUT, JSON.stringify(document, null, 2));
  return app;
}

/** Builds the service and listens on PORT. */
export async function startService(
  module: Type<unknown>,
  service: string,
  title: string,
  description: string,
): Promise<INestApplication> {
  const app = await createService(module, service, title, description);
  const logger = new JsonLogger(service);
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  logger.log(`${service} listening on port ${port}`);
  return app;
}
