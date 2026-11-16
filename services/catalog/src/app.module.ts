import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthGuard, HealthController, authGuardProvider, databaseOptions } from '@exo/common';
import { CatalogController } from './catalog.controller';
import { CatalogRepository } from './catalog.repository';

@Module({
  imports: [TypeOrmModule.forRoot(databaseOptions('catalog', []))],
  controllers: [CatalogController, HealthController],
  providers: [CatalogRepository, authGuardProvider(AuthGuard)],
})
export class AppModule {}
