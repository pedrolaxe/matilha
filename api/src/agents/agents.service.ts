import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantPrisma } from '../tenancy/tenant-prisma.service.js';
import { ADMIN_ROLES } from '../tenancy/tenant.guard.js';

export interface AgentInput {
  name: string;
  slug?: string;
  description?: string | null;
  color: string;
  icon?: string | null;
  systemPrompt: string;
  model: string;
  temperature: number;
  maxTokens: number;
  canMentionAgents: boolean;
  isActive?: boolean;
  tools?: string[];
}

export const agentBrief = {
  id: true,
  name: true,
  slug: true,
  description: true,
  color: true,
  icon: true,
  avatarUrl: true,
  model: true,
  isActive: true,
  canMentionAgents: true,
  tools: true,
} as const;

const agentFull = { ...agentBrief, systemPrompt: true, temperature: true, maxTokens: true, createdAt: true } as const;

/** dmKey do canal 1:1 entre um agente e uma pessoa. */
export const agentDmKey = (agentId: string, userId: string) => `agent:${agentId}:${userId}`;

export function agentIdFromDmKey(dmKey: string | null) {
  return dmKey?.startsWith('agent:') ? dmKey.split(':')[1] : undefined;
}

/** Slugs que viram rota no front (/agentes/<slug>) e não podem ser de agente. */
const RESERVED_SLUGS = new Set(['novo', 'configuracoes']);

export function slugifyAgent(raw: string) {
  const slug = raw
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (slug.length < 2 || RESERVED_SLUGS.has(slug)) throw new BadRequestException(`@${slug} não pode ser usado como nome de agente`);
  return slug;
}

@Injectable()
export class AgentsService {
  constructor(
    private readonly db: TenantPrisma,
    private readonly tenant: TenantContext,
    private readonly realtime: RealtimeGateway,
  ) {}

  /** Agentes da empresa. Admin pode pedir os desativados também. */
  list(includeInactive: boolean) {
    const { role } = this.tenant.require();
    const all = includeInactive && ADMIN_ROLES.includes(role);
    return this.db.client.agent.findMany({
      where: all ? {} : { isActive: true },
      select: agentBrief,
      orderBy: { name: 'asc' },
    });
  }

  /** Perfil do agente com prompt e uso dos últimos 30 dias. */
  async detail(agentId: string) {
    const agent = await this.db.client.agent.findFirst({ where: { id: agentId }, select: agentFull });
    if (!agent) throw new NotFoundException('Agente não encontrado');
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [usage, byStatus] = await Promise.all([
      this.db.client.agentRun.aggregate({
        where: { agentId, createdAt: { gte: since } },
        _sum: { promptTokens: true, completionTokens: true, cachedTokens: true, costUsd: true },
        _count: { _all: true },
      }),
      this.db.client.agentRun.groupBy({
        by: ['status'],
        where: { agentId, createdAt: { gte: since } },
        _count: { _all: true },
      }),
    ]);
    return {
      ...agent,
      usage: {
        runs: usage._count._all,
        promptTokens: usage._sum.promptTokens ?? 0,
        completionTokens: usage._sum.completionTokens ?? 0,
        cachedTokens: usage._sum.cachedTokens ?? 0,
        costUsd: Number(usage._sum.costUsd ?? 0),
        errors: byStatus.find((s) => s.status === 'ERROR')?._count._all ?? 0,
      },
    };
  }

  async create(input: AgentInput) {
    const { tenantId, userId } = this.tenant.require();
    const slug = slugifyAgent(input.slug || input.name);
    try {
      const agent = await this.db.client.agent.create({
        data: { ...input, tenantId, slug, createdById: userId, description: input.description || null },
        select: agentBrief,
      });
      this.realtime.emitToTenant(tenantId, 'agent.changed', { agentId: agent.id });
      return agent;
    } catch (e) {
      throw this.conflict(e, slug);
    }
  }

  async update(agentId: string, input: Partial<AgentInput>) {
    const { tenantId } = this.tenant.require();
    await this.find(agentId);
    const slug = input.slug !== undefined ? slugifyAgent(input.slug) : undefined;
    try {
      const agent = await this.db.client.agent.update({
        where: { id: agentId },
        data: { ...input, slug, ...(input.description !== undefined && { description: input.description || null }) },
        select: agentBrief,
      });
      this.realtime.emitToTenant(tenantId, 'agent.changed', { agentId });
      return agent;
    } catch (e) {
      throw this.conflict(e, slug ?? '');
    }
  }

  /**
   * Abre (ou reaproveita) o canal 1:1 da pessoa com o agente. Nele o agente
   * responde a toda mensagem, sem @.
   */
  async openDm(agentId: string) {
    const { tenantId, userId } = this.tenant.require();
    const agent = await this.find(agentId);
    const dmKey = agentDmKey(agent.id, userId);
    let channel = await this.db.client.channel.findFirst({ where: { dmKey }, select: { id: true } });
    if (!channel) {
      try {
        channel = await this.db.client.channel.create({
          data: {
            tenantId,
            kind: 'AGENT_DM',
            dmKey,
            createdById: userId,
            members: {
              create: [
                { memberType: 'USER' as const, userId },
                { memberType: 'AGENT' as const, agentId: agent.id },
              ],
            },
          },
          select: { id: true },
        });
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        channel = await this.db.client.channel.findFirstOrThrow({ where: { dmKey }, select: { id: true } });
      }
      this.realtime.joinChannel(tenantId, [userId], channel.id);
      this.realtime.emitToUsers(tenantId, [userId], 'channel.changed', { channelId: channel.id });
    }
    return { id: channel.id, agentId: agent.id };
  }

  private async find(agentId: string) {
    const agent = await this.db.client.agent.findFirst({ where: { id: agentId } });
    if (!agent) throw new NotFoundException('Agente não encontrado');
    return agent;
  }

  private conflict(e: unknown, slug: string) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return new ConflictException(`Já existe um agente @${slug}`);
    }
    return e;
  }
}
