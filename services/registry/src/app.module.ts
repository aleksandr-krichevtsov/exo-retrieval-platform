import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthGuard, HealthController, authGuardProvider, databaseOptions } from '@exo/common';
import { CatalogClient } from './clients';
import { RegistryMessaging } from './messaging';
import { RegistryController } from './registry.controller';
import { RegistryRepository } from './registry.repository';
import { RegistryService } from './registry.service';

@Module({
  imports: [TypeOrmModule.forRoot(databaseOptions('registry', []))],
  controllers: [RegistryController, HealthController],
  providers: [RegistryService, RegistryRepository, CatalogClient, RegistryMessaging, authGuardProvider(AuthGuard)],
})
export class AppModule {}
