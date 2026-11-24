import { ConflictException, Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { authUserSelect, type AuthUser } from './auth.types.js';

@Injectable()
export class CredentialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
  ) {}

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
