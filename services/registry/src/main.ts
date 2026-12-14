import '@exo/common/dist/load-secrets'; // first: NAME_FILE secrets become NAME before anything reads its configuration
import '@exo/common/dist/tracing'; // then: instruments http, express and pg before they are loaded
import 'reflect-metadata';
import { startService } from '@exo/common';
import { AppModule } from './app.module';

startService(
  AppModule,
  'registry',
  'Registry service',
  'Results with provenance, sharing, search and export (BA: UC-2, US-5.1, US-5.2, US-6.1).',
);
