import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { authUserSelect, type AuthUser } from './auth.types.js';
import { PrismaRefreshTokenStore } from './prisma-refresh-token.store.js';

@Injectable()
export class CredentialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly refreshTokens: PrismaRefreshTokenStore,
  ) {}

  /**
   * Troca a senha de quem acabou de provar a atual (o chamador verifica). Derruba
   * todas as sessões: quem chamou recebe uma nova logo depois.
   */
  async changePassword(user: AuthUser, currentPassword: string, newPassword: string) {
    if (currentPassword === newPassword) throw new BadRequestException('A nova senha precisa ser diferente da atual');
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await this.passwordHasher.hash(newPassword) },
    });
    await this.refreshTokens.revokeUserRefreshTokens(user.id);
  }

  async updateProfile(userId: string, data: { name: string }) {
    return this.prisma.user.update({ where: { id: userId }, data: { name: data.name.trim() }, select: authUserSelect });
  }

  /** O usuário, ou null se o e-mail ou a senha estiverem errados (mesma resposta e mesmo tempo nos dois casos). */
  async verify(email: string, password: string): Promise<AuthUser | null> {
    const found = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      select: { ...authUserSelect, passwordHash: true },
    });
    const valid = await this.passwordHasher.verify(password, found?.passwordHash);
    if (!valid || !found) return null;
    const { passwordHash, ...user } = found;
    if (this.passwordHasher.needsRehash(passwordHash)) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await this.passwordHasher.hash(password) },
      });
    }
    return user;
  }

  async register(name: string, email: string, password: string, tx: Prisma.TransactionClient = this.prisma) {
    try {
      return await tx.user.create({
        data: {
          name: name.trim(),
          email: email.trim().toLowerCase(),
          passwordHash: await this.passwordHasher.hash(password),
        },
        select: authUserSelect,
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Já existe uma conta com este e-mail');
      }
      throw e;
    }
  }
}
