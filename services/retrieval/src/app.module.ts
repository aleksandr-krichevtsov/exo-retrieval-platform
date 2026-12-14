import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthGuard, HealthController, authGuardProvider, cacheProvider, databaseOptions } from '@exo/common';
import { Dependencies } from './clients';
import { RetrievalMessaging, brokerProvider, relayProvider } from './messaging';
import { JobEntity } from './entities';
import { RetrievalController } from './retrieval.controller';
import { RetrievalRepository } from './retrieval.repository';
import { RetrievalService } from './retrieval.service';

@Module({
  imports: [TypeOrmModule.forRoot(databaseOptions('retrieval', [JobEntity])), TypeOrmModule.forFeature([JobEntity])],
  controllers: [RetrievalController, HealthController],
  providers: [
    RetrievalService,
    RetrievalRepository,
    Dependencies,
    cacheProvider('retrieval'),
    brokerProvider,
    relayProvider,
    RetrievalMessaging,
    authGuardProvider(AuthGuard),
  ],
})
export class AppModule {}
