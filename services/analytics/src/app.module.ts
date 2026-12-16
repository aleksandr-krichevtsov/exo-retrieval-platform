import { Module } from '@nestjs/common';
import { AuthGuard, Broker, JsonLogger, authGuardProvider } from '@exo/common';
import { AnalyticsController } from './analytics.controller';
import {
  ANALYTICS_ANONYMIZER,
  ANALYTICS_BROKER,
  ANALYTICS_HUB,
  ANALYTICS_PROCESSOR,
  ANALYTICS_REDIS,
  AnalyticsService,
} from './analytics.service';
import { PiiAnonymizer } from './anonymizer';
import { AnalyticsHealthController } from './health.controller';
import { AnalyticsProcessor } from './processor';
import { AnalyticsRedisStore } from './redis-store';
import { AnalyticsStreamHub } from './stream-hub';

const logger = new JsonLogger('analytics');

function positiveIntEnv(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.trunc(v) : fallback;
}

@Module({
  controllers: [AnalyticsController, AnalyticsHealthController],
  providers: [
    {
      provide: ANALYTICS_ANONYMIZER,
      useFactory: () => new PiiAnonymizer(process.env.ANALYTICS_ANON_SALT),
    },
    {
      provide: ANALYTICS_PROCESSOR,
      useFactory: () => new AnalyticsProcessor(),
    },
    {
      provide: ANALYTICS_REDIS,
      useFactory: () => AnalyticsRedisStore.fromEnv(logger, process.env.REDIS_URL),
    },
    {
      provide: ANALYTICS_HUB,
      useFactory: () =>
        new AnalyticsStreamHub({
          maxClients: positiveIntEnv('ANALYTICS_MAX_CLIENTS', 200),
          heartbeatMs: positiveIntEnv('ANALYTICS_HEARTBEAT_MS', 15_000),
        }),
    },
    {
      provide: ANALYTICS_BROKER,
      useFactory: () => (process.env.AMQP_URL ? new Broker('analytics', process.env.AMQP_URL, logger) : undefined),
    },
    AnalyticsService,
    authGuardProvider(AuthGuard),
  ],
})
export class AppModule {}
