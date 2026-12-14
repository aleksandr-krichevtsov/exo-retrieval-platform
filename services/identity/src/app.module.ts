import { Module } from '@nestjs/common';
import { Mailer } from './mailer';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthGuard, HealthController, authGuardProvider, databaseOptions } from '@exo/common';
import { RoleEntity, UserEntity } from './entities';
import { IdentityController } from './identity.controller';
import { IdentityRepository } from './identity.repository';
import { IdentityService } from './identity.service';

@Module({
  imports: [
    TypeOrmModule.forRoot(databaseOptions('identity', [UserEntity, RoleEntity])),
    TypeOrmModule.forFeature([UserEntity]),
  ],
  controllers: [IdentityController, HealthController],
  providers: [IdentityService, IdentityRepository, Mailer, authGuardProvider(AuthGuard)],
})
export class AppModule {}
