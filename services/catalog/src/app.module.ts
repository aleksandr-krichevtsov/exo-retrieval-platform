import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthGuard, HealthController, authGuardProvider, cacheProvider, databaseOptions } from '@exo/common';
import { CatalogController } from './catalog.controller';
import { CatalogRepository } from './catalog.repository';
import { CatalogService } from './catalog.service';
import { ParameterEntity } from './entities';

@Module({
  imports: [
    TypeOrmModule.forRoot(databaseOptions('catalog', [ParameterEntity])),
    TypeOrmModule.forFeature([ParameterEntity]),
  ],
  controllers: [CatalogController, HealthController],
  providers: [CatalogService, CatalogRepository, cacheProvider('catalog'), authGuardProvider(AuthGuard)],
})
export class AppModule {}
