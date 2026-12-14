import '@exo/common/dist/load-secrets'; // first: NAME_FILE secrets become NAME before anything reads its configuration
import '@exo/common/dist/tracing'; // then: instruments http, express and pg before they are loaded
import 'reflect-metadata';
import { startService } from '@exo/common';
import { AppModule } from './app.module';

startService(
  AppModule,
  'retrieval',
  'Retrieval service',
  'Spectrum upload and validation, retrieval jobs and batches (BA: UC-1, US-2.1, US-2.2).',
);
