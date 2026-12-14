import '@exo/common/dist/load-secrets'; // first: NAME_FILE secrets become NAME before anything reads its configuration
import '@exo/common/dist/tracing'; // then: instruments http, express and pg before they are loaded
import 'reflect-metadata';
import { startService } from '@exo/common';
import { AppModule } from './app.module';

startService(
  AppModule,
  'catalog',
  'Catalog service',
  'Datasets with licences and terms, model versions and their parameters (BA: US-1.1, US-1.3).',
);
