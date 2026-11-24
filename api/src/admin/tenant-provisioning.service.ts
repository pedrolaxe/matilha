import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { InvitesService } from '../team/invites.service.js';

export function slugify(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** Rotas fixas do front: uma empresa não pode ter esses endereços. */
const RESERVED_SLUGS = new Set(['admin', 'login', 'convite', 'api', 'novo', 'configuracoes', 'sem-empresa']);

export interface CreateTenantInput {
  name: string;
  slug?: string;
  ownerEmail: string;
}

/** Cria uma empresa pronta para uso: #general e o dono (membro direto ou convite). */
@Injectable()
export class TenantProvisioningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invites: InvitesService,
  ) {}

  async create(input: CreateTenantInput) {
    const slug = slugify(input.slug || input.name);
    if (!slug) throw new ConflictException('Nome inválido para gerar o endereço da empresa');
    if (RESERVED_SLUGS.has(slug)) throw new ConflictException(`O endereço "${slug}" é reservado`);
    const ownerEmail = input.ownerEmail.trim().toLowerCase();

    let tenant;
    try {
      tenant = await this.prisma.tenant.create({
        data: {
          name: input.name.trim(),
          slug,
          channels: { create: { name: 'general', topic: 'Conversa geral da equipe', kind: 'PUBLIC' } },
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`Já existe uma empresa com o endereço "${slug}"`);
      }
      throw e;
    }

    const owner = await this.prisma.user.findUnique({ where: { email: ownerEmail }, select: { id: true } });
    if (owner) {
      await this.prisma.membership.create({ data: { tenantId: tenant.id, userId: owner.id, role: 'OWNER' } });
      await this.invites.joinPublicChannels(tenant.id, owner.id);
      return { tenant, owner: { email: ownerEmail, status: 'added' as const } };
    }

    const invite = await this.invites.create(tenant.id, ownerEmail, 'OWNER');
    return { tenant, owner: { email: ownerEmail, status: 'invited' as const, link: invite.link } };
  }
}
