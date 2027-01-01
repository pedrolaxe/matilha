import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { ChannelKind, MessageStatus } from '../generated/prisma/enums.js';
import { messageInclude, toMessageDto, type Mention } from '../messages/message.mapper.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';

/**
 * Mensagens escritas por agentes. Roda fora de um request (no worker da fila),
 * então usa o Prisma puro com tenantId explícito.
 */
@Injectable()
export class AgentMessagesService {
  private readonly logger = new Logger(AgentMessagesService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationsService,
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
    if (status === 'DONE') await this.notify(p, dto);
    return dto;
  }

  /** Sino: menções, DM com o agente, threads e aprovações pendentes. Falha aqui não derruba a resposta. */
  private async notify(p: { tenantId: string; channelId: string; channelKind: string }, dto: ReturnType<typeof toMessageDto>) {
    const channel = { id: p.channelId, kind: p.channelKind as ChannelKind };
    await this.notifications
      .fromMessage(p.tenantId, channel, {
        id: dto.id,
        parentId: dto.parentId,
        authorType: dto.authorType,
        userId: null,
        agentId: dto.agent?.id ?? null,
        content: dto.content,
        mentions: dto.mentions,
      })
      .catch((e: unknown) => this.logger.warn(`notificação falhou: ${(e as Error).message}`));
    for (const approval of dto.approvals) {
      if (approval.status !== 'PENDING' || !approval.requestedForId) continue;
      await this.notifications
        .approvalRequested(p.tenantId, approval.requestedForId, { id: dto.id, channelId: p.channelId })
        .catch((e: unknown) => this.logger.warn(`notificação falhou: ${(e as Error).message}`));
    }
  }

  /** A API caiu no meio da resposta: troca o "pensando…" por um aviso. Diz se a mensagem já tinha terminado. */
  async interrupt(messageId: string) {
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { id: true, tenantId: true, channelId: true, status: true, channel: { select: { kind: true } } },
    });
    if (message?.status !== 'STREAMING') return message?.status === 'DONE';
    await this.finish(
      { tenantId: message.tenantId, id: message.id, channelId: message.channelId, channelKind: message.channel.kind },
      'Esta resposta foi interrompida porque o sistema foi fechado ou reiniciado. Peça de novo.',
      'ERROR',
    );
    return false;
  }

  /** Aviso do agente sem chamar o modelo (sem chave, orçamento, limite de taxa). */
  async notice(p: { tenantId: string; channelId: string; channelKind: string; agentId: string; parentId: string | null }, text: string) {
    const message = await this.start(p);
    return this.finish({ tenantId: p.tenantId, id: message.id, channelId: p.channelId, channelKind: p.channelKind }, text, 'ERROR');
  }
}
