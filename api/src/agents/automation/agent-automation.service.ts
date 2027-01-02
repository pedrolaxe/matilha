import { Injectable } from '@nestjs/common';
import { messageInclude, toMessageDto } from '../../messages/message.mapper.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RealtimeGateway } from '../../realtime/realtime.gateway.js';
import { AgentTriggersService } from '../agent-triggers.service.js';

/**
 * Caminho comum de rotinas e gatilhos: a mensagem de sistema entra no canal
 * (todo mundo vê o pedido) e o agente responde a ela, com os mesmos limites de
 * uma menção (profundidade, taxa por canal, orçamento). Roda fora de request:
 * Prisma puro com tenantId explícito.
 */
@Injectable()
export class AgentAutomationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly triggers: AgentTriggersService,
  ) {}

  async postAndRun(p: { tenantId: string; agentId: string; channelId: string; content: string; routineId?: string }) {
    const channel = await this.prisma.channel.findFirst({
      where: { id: p.channelId, tenantId: p.tenantId, archivedAt: null, tenant: { status: 'ACTIVE' } },
      select: { id: true, kind: true },
    });
    if (!channel) throw new Error('O canal foi arquivado ou apagado, ou a empresa está suspensa');
    const agent = await this.prisma.agent.findFirst({ where: { id: p.agentId, tenantId: p.tenantId, isActive: true }, select: { id: true } });
    if (!agent) throw new Error('O agente está desativado');

    const now = new Date();
    const message = await this.prisma.message.create({
      data: { tenantId: p.tenantId, channelId: channel.id, authorType: 'SYSTEM', content: p.content.slice(0, 8000), createdAt: now },
      include: messageInclude,
    });
    await this.prisma.channel.update({ where: { id: channel.id }, data: { lastMessageAt: now } });
    this.realtime.emitToChannel(channel.id, 'message.created', toMessageDto(message));
    await this.triggers.fromSystem({ tenantId: p.tenantId, agentId: agent.id, channel, message, routineId: p.routineId });
    return message.id;
  }
}
