import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { MessageStatus } from '../generated/prisma/enums.js';
import { messageInclude, toMessageDto, type Mention } from '../messages/message.mapper.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';

/**
 * Mensagens escritas por agentes. Roda fora de um request (no worker da fila),
 * então usa o Prisma puro com tenantId explícito.
 */
@Injectable()
export class AgentMessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  /** Cria a mensagem vazia em STREAMING e já mostra no canal ("pensando…"). */
  async start(p: { tenantId: string; channelId: string; agentId: string; parentId: string | null }) {
    const now = new Date();
    const message = await this.prisma.message.create({
      data: {
        tenantId: p.tenantId,
        channelId: p.channelId,
        authorType: 'AGENT',
        agentId: p.agentId,
        parentId: p.parentId,
        content: '',
        status: 'STREAMING',
        createdAt: now,
      },
      include: messageInclude,
    });
    if (p.parentId) {
      const parent = await this.prisma.message.update({
        where: { id: p.parentId },
        data: { replyCount: { increment: 1 }, lastReplyAt: now },
        include: messageInclude,
      });
      this.realtime.emitToChannel(p.channelId, 'message.updated', toMessageDto(parent));
    } else {
      await this.prisma.channel.update({ where: { id: p.channelId }, data: { lastMessageAt: now } });
    }
    const dto = toMessageDto(message);
    this.realtime.emitToChannel(p.channelId, 'message.created', dto);
    return dto;
  }

  /** Texto parcial. Manda o conteúdo inteiro, então quem abriu o canal no meio não fica com buraco. */
  delta(message: { id: string; channelId: string; parentId: string | null }, content: string, activity?: string) {
    this.realtime.emitToChannel(message.channelId, 'message.delta', {
      id: message.id,
      channelId: message.channelId,
      parentId: message.parentId,
      content,
      activity: activity ?? null,
    });
  }

  async finish(
    p: { tenantId: string; id: string; channelId: string; channelKind: string },
    content: string,
    status: MessageStatus,
    mentions: Mention[] = [],
  ) {
    const updated = await this.prisma.message.update({
      where: { id: p.id },
      data: { content, status, mentions: mentions as unknown as Prisma.InputJsonValue },
      include: messageInclude,
    });
    const dto = toMessageDto(updated);
    this.realtime.emitToChannel(p.channelId, 'message.updated', dto);
    const users = mentions.filter((m) => m.type === 'user').map((m) => m.id);
    this.realtime.emitToUsers(p.tenantId, users, 'mention', {
      messageId: dto.id,
      channelId: p.channelId,
      channelKind: p.channelKind,
    });
    return dto;
  }

  /** Aviso do agente sem chamar o modelo (sem chave, orçamento, limite de taxa). */
  async notice(p: { tenantId: string; channelId: string; channelKind: string; agentId: string; parentId: string | null }, text: string) {
    const message = await this.start(p);
    return this.finish({ tenantId: p.tenantId, id: message.id, channelId: p.channelId, channelKind: p.channelKind }, text, 'ERROR');
  }
}
