import '@exo/common/dist/load-secrets'; // first: NAME_FILE secrets become NAME before anything reads its configuration
import '@exo/common/dist/tracing'; // then: instruments http and express before they are loaded
import 'reflect-metadata';
import { startService } from '@exo/common';
import { AppModule } from './app.module';

startService(
  AppModule,
  'analytics',
  'Real-time Analytics service',
  'Continuous stream processing of exoplanet retrieval pipeline events: PII anonymization, sliding-window aggregates (1m/5m/15m), Redis ZSET/PubSub fan-out and authenticated SSE streaming.',
);
