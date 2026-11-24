import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, JwtBearerProvider, type JwtClaims } from '@nestjs/authentication';
import { PrismaService } from '../prisma/prisma.service.js';
import { authUserSelect, type AuthUser } from './auth.types.js';

/** Bearer JWT: carrega o usuário do banco a cada request (super admin e exclusão valem na hora). */
@Injectable()
export class JwtAuth extends JwtBearerProvider<AuthUser> {
  constructor(
    private readonly prisma: PrismaService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 1 });
  }

  protected validate({ sub }: JwtClaims) {
    if (!sub) return null;
    return this.prisma.user.findUnique({ where: { id: sub }, select: authUserSelect });
  }
}
