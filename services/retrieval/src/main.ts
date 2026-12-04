import '@exo/common/dist/tracing'; // first: instruments http, express and pg before they are loaded
import 'reflect-metadata';
import { startService } from '@exo/common';
import { AppModule } from './app.module';

startService(AppModule, 'retrieval', 'Retrieval service', 'Spectrum upload and validation, retrieval jobs and batches (BA: UC-1, US-2.1, US-2.2).');
