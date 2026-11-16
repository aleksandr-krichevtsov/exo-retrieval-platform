import 'reflect-metadata';
import { startService } from '@exo/common';
import { AppModule } from './app.module';

startService(AppModule, 'identity', 'Identity service', 'User accounts, roles and sign-in (BA: US-5.4).');
