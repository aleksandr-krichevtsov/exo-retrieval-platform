import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthGuard, HealthController, authGuardProvider, cacheProvider, databaseOptions } from '@exo/common';
import { CatalogClient } from './clients';
import { RegistryMessaging } from './messaging';
import { RegistryController } from './registry.controller';
import { RegistryRepository } from './registry.repository';
import { RegistryService } from './registry.service';
import { ResultEntity } from './entities';

@Module({
  imports: [
    TypeOrmModule.forRoot(databaseOptions('registry', [ResultEntity])),
    TypeOrmModule.forFeature([ResultEntity]),
  ],
  controllers: [RegistryController, HealthController],
  providers: [
    RegistryService,
    RegistryRepository,
    CatalogClient,
    RegistryMessaging,
    cacheProvider('registry'),
    authGuardProvider(AuthGuard),
  ],
})
export class AppModule {}
