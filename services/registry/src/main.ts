import 'reflect-metadata';
import { startService } from '@exo/common';
import { AppModule } from './app.module';

startService(AppModule, 'registry', 'Registry service', 'Results with provenance, sharing, search and export (BA: UC-2, US-5.1, US-5.2, US-6.1).');
