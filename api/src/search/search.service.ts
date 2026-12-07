import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { agentIdFromDmKey } from '../agents/agents.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantPrisma } from '../tenancy/tenant-prisma.service.js';

const PER_GROUP = 5;
const MAX_MESSAGES = 20;
/** Marcadores do trecho destacado (o front troca por <mark>). */
export const HIT_START = '\u0002';
export const HIT_END = '\u0003';

/**
 * "deploy pro" → `deploy:* & pro:*`: cada palavra vira prefixo, então a busca
 * acha enquanto a pessoa digita. Só letras e números entram na consulta.
 */
export function toPrefixQuery(q: string) {
  const words = q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return words
    .slice(0, 6)
    .map((w) => `${w}:*`)
    .join(' & ');
}

export interface MessageHit {
  id: string;
  channelId: string;
  parentId: string | null;
  authorType: 'USER' | 'AGENT' | 'SYSTEM';
  userId: string | null;
  agentId: string | null;
  createdAt: Date;
  snippet: string;
  /** agentId: conversa 1:1 com um agente (o front abre a página do agente). */
  channel: { name: string | null; kind: string; agentId: string | null };
}

@Injectable()
export class SearchService {
  constructor(
    private readonly db: TenantPrisma,
    private readonly tenant: TenantContext,
  ) {}

  async search(q: string) {
    const [messages, channels, people, agents] = await Promise.all([
      this.messages(q),
      this.channels(q),
      this.people(q),
      this.agents(q),
    ]);
    return { messages, channels, people, agents };
  }

  /** Mensagens dos canais que a pessoa pode ler: públicos e os que ela é membro. */
  async messages(q: string): Promise<MessageHit[]> {
    const tsquery = toPrefixQuery(q);
    if (!tsquery) return [];
    const { tenantId, userId } = this.tenant.require();
    const options = `StartSel=${HIT_START}, StopSel=${HIT_END}, MaxWords=24, MinWords=8, ShortWord=2, MaxFragments=1`;
    const rows = await this.db.raw<(Omit<MessageHit, 'channel'> & { channelName: string | null; channelKind: string; dmKey: string | null })[]>(Prisma.sql`
      SELECT m.id, m."channelId", m."parentId", m."authorType", m."userId", m."agentId", m."createdAt",
             ts_headline('portuguese', m.content, query, ${options}) AS snippet,
             c.name AS "channelName", c.kind::text AS "channelKind", c."dmKey"
      FROM "Message" m
      JOIN "Channel" c ON c.id = m."channelId",
           to_tsquery('portuguese', ${tsquery}) query
      WHERE m."tenantId" = ${tenantId}::uuid
        AND c."tenantId" = ${tenantId}::uuid
        AND c."archivedAt" IS NULL
        AND m."deletedAt" IS NULL
        AND m.status = 'DONE'
        AND m.search @@ query
        AND (c.kind = 'PUBLIC' OR EXISTS (
          SELECT 1 FROM "ChannelMember" cm WHERE cm."channelId" = c.id AND cm."userId" = ${userId}::uuid
        ))
      ORDER BY ts_rank(m.search, query) DESC, m."createdAt" DESC
      LIMIT ${MAX_MESSAGES}`);
    return rows.map(({ channelName, channelKind, dmKey, ...row }) => ({
      ...row,
      channel: {
        name: channelName,
        kind: channelKind,
        agentId: channelKind === 'AGENT_DM' ? (agentIdFromDmKey(dmKey) ?? null) : null,
      },
    }));
  }

  private channels(q: string) {
    const { userId } = this.tenant.require();
    return this.db.client.channel.findMany({
      where: {
        archivedAt: null,
        kind: { in: ['PUBLIC', 'PRIVATE'] },
        name: { contains: q, mode: 'insensitive' },
        OR: [{ kind: 'PUBLIC' }, { members: { some: { userId } } }],
      },
      select: { id: true, name: true, kind: true, topic: true },
      orderBy: { name: 'asc' },
      take: PER_GROUP,
    });
  }

  private async people(q: string) {
    const rows = await this.db.client.membership.findMany({
      where: {
        status: 'ACTIVE',
        // E-mail só quando a pessoa digita um: senão o domínio casa com todo mundo.
        user: q.includes('@') ? { email: { contains: q, mode: 'insensitive' } } : { name: { contains: q, mode: 'insensitive' } },
      },
      select: { role: true, title: true, user: { select: { id: true, name: true, avatarUrl: true } } },
      orderBy: { user: { name: 'asc' } },
      take: PER_GROUP,
    });
    return rows.map((m) => ({ ...m.user, role: m.role, title: m.title }));
  }

  private agents(q: string) {
    return this.db.client.agent.findMany({
      where: {
        isActive: true,
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { slug: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
        ],
      },
      select: { id: true, name: true, slug: true, color: true, icon: true, description: true },
      orderBy: { name: 'asc' },
      take: PER_GROUP,
    });
  }
}
