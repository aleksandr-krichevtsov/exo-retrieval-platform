import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthGuard, HealthController, authGuardProvider, databaseOptions } from '@exo/common';
import { Dependencies } from './clients';
import { JobEntity } from './entities';
import { RetrievalController } from './retrieval.controller';
import { RetrievalService } from './retrieval.service';

@Module({
  imports: [TypeOrmModule.forRoot(databaseOptions('retrieval', [JobEntity])), TypeOrmModule.forFeature([JobEntity])],
  controllers: [RetrievalController, HealthController],
  providers: [RetrievalService, Dependencies, authGuardProvider(AuthGuard)],
})
export class AppModule {}
