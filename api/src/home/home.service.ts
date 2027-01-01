import { Injectable } from '@nestjs/common';
import { agentIdFromDmKey } from '../agents/agents.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { messageInclude } from '../messages/message.mapper.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantPrisma } from '../tenancy/tenant-prisma.service.js';
import { ADMIN_ROLES } from '../tenancy/tenant.guard.js';

const MAX_APPROVALS = 10;
const MAX_REPLIES = 6;
/** A home mostra duas linhas de cada resposta: o resto fica na conversa. */
const EXCERPT = 400;

const messageSelect = {
  id: true,
  channelId: true,
  parentId: true,
  createdAt: true,
  agent: messageInclude.agent,
  channel: { select: { name: true, kind: true, dmKey: true } },
} satisfies Prisma.MessageSelect;

type Row = Prisma.MessageGetPayload<{ select: typeof messageSelect }>;

/** Onde a mensagem está, no formato que o front usa para montar o link. */
const toRef = ({ id, channel, ...m }: Row) => ({
  ...m,
  messageId: id,
  channel: {
    name: channel.name,
    kind: channel.kind,
    agentId: channel.kind === 'AGENT_DM' ? (agentIdFromDmKey(channel.dmKey) ?? null) : null,
  },
});

@Injectable()
export class HomeService {
  constructor(
    private readonly db: TenantPrisma,
    private readonly tenant: TenantContext,
  ) {}

  /** O que espera a decisão da pessoa e o que os agentes responderam por último, só dos canais que ela pode ler. */
  async summary() {
    const { userId, role } = this.tenant.require();
    const readable = {
      deletedAt: null,
      channel: { archivedAt: null, OR: [{ kind: 'PUBLIC' as const }, { members: { some: { userId } } }] },
    };
    // Mesma regra do `AgentToolsService.decide`: quem chamou o agente ou um admin.
    const pending = {
      status: 'PENDING' as const,
      message: readable,
      ...(!ADMIN_ROLES.includes(role) && { requestedForId: userId }),
    };
    const [approvals, approvalCount, replies] = await Promise.all([
      this.db.client.toolApproval.findMany({
        where: pending,
        select: { ...messageInclude.approvals.select, message: { select: messageSelect } },
        orderBy: { createdAt: 'desc' },
        take: MAX_APPROVALS,
      }),
      this.db.client.toolApproval.count({ where: pending }),
      this.db.client.message.findMany({
        where: { ...readable, authorType: 'AGENT', status: 'DONE', content: { not: '' } },
        select: { ...messageSelect, content: true },
        orderBy: { createdAt: 'desc' },
        take: MAX_REPLIES,
      }),
    ]);
    return {
      approvalCount,
      approvals: approvals.map(({ message, ...approval }) => ({ approval, message: toRef(message) })),
      replies: replies.map(({ content, ...m }) => ({ ...toRef(m), excerpt: content.slice(0, EXCERPT) })),
    };
  }
}
