import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { CredentialsService } from './credentials.service.js';
import { JwtAuth } from './jwt-auth.provider.js';
import { PrismaRefreshTokenStore } from './prisma-refresh-token.store.js';
import { InvitesService } from '../team/invites.service.js';

@Global()
@Module({
  controllers: [AuthController],
  providers: [JwtAuth, PrismaRefreshTokenStore, CredentialsService, InvitesService],
  exports: [CredentialsService, InvitesService],
})
export class AuthModule {}
