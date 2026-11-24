import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import type { MemberRole } from '../generated/prisma/client.js';
import { CredentialsService } from '../auth/credentials.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import type { Env } from '../config/env.js';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export interface AcceptInviteInput {
  name?: string;
  password: string;
}

/**
 * Convites por link (não há envio de e-mail ainda: quem convida copia o link).
 * O banco guarda só o sha256 do token.
 */
@Injectable()
export class InvitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: CredentialsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async create(tenantId: string, rawEmail: string, role: MemberRole) {
    const email = rawEmail.trim().toLowerCase();
    const member = await this.prisma.membership.findFirst({
      where: { tenantId, status: 'ACTIVE', user: { email } },
      select: { id: true },
    });
    if (member) throw new ConflictException('Esta pessoa já faz parte da equipe');

    // Um convite pendente por e-mail: o novo substitui o anterior.
    await this.prisma.invite.deleteMany({ where: { tenantId, email, acceptedAt: null } });

    const token = randomBytes(24).toString('base64url');
    const invite = await this.prisma.invite.create({
      data: { tenantId, email, role, token: hashToken(token), expiresAt: new Date(Date.now() + INVITE_TTL_MS) },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    });
    return { ...invite, link: this.link(token) };
  }

  link(token: string) {
    return `${this.config.get('WEB_ORIGIN', { infer: true })}/convite/${token}`;
  }

  /** Dados públicos do convite, para a tela de aceite. */
  async preview(token: string) {
    const invite = await this.findPending(token);
    const hasAccount = (await this.prisma.user.count({ where: { email: invite.email } })) > 0;
    return {
      email: invite.email,
      role: invite.role,
      tenant: { name: invite.tenant.name, slug: invite.tenant.slug },
      hasAccount,
    };
  }

  /** Aceita: cria a conta (ou confere a senha de quem já tem) e ativa a membership. */
  async accept(token: string, input: AcceptInviteInput): Promise<{ user: AuthUser; tenantSlug: string }> {
    const invite = await this.findPending(token);
    const exists = (await this.prisma.user.count({ where: { email: invite.email } })) > 0;

    let user: AuthUser | null;
    if (exists) {
      user = await this.credentials.verify(invite.email, input.password);
      if (!user) throw new UnauthorizedException('Senha incorreta para esta conta');
    } else {
      if (!input.name?.trim()) throw new BadRequestException('Informe seu nome');
      user = await this.credentials.register(input.name, invite.email, input.password);
    }

    await this.prisma.$transaction([
      this.prisma.membership.upsert({
        where: { tenantId_userId: { tenantId: invite.tenantId, userId: user.id } },
        update: { status: 'ACTIVE', role: invite.role },
        create: { tenantId: invite.tenantId, userId: user.id, role: invite.role },
      }),
      this.prisma.invite.update({ where: { id: invite.id }, data: { acceptedAt: new Date() } }),
    ]);
    await this.joinPublicChannels(invite.tenantId, user.id);
    return { user, tenantSlug: invite.tenant.slug };
  }

  /** Quem entra na empresa entra nos canais públicos. */
  async joinPublicChannels(tenantId: string, userId: string) {
    const channels = await this.prisma.channel.findMany({
      where: { tenantId, kind: 'PUBLIC', archivedAt: null },
      select: { id: true },
    });
    await this.prisma.channelMember.createMany({
      data: channels.map((c) => ({ channelId: c.id, memberType: 'USER' as const, userId })),
      skipDuplicates: true,
    });
  }

  private async findPending(token: string) {
    const invite = await this.prisma.invite.findUnique({
      where: { token: hashToken(token) },
      include: { tenant: { select: { name: true, slug: true, status: true } } },
    });
    if (!invite || invite.tenant.status !== 'ACTIVE') throw new NotFoundException('Convite não encontrado');
    if (invite.acceptedAt) throw new GoneException('Este convite já foi usado');
    if (invite.expiresAt < new Date()) throw new GoneException('Este convite expirou');
    return invite;
  }
}
