import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ChannelsService } from '../channels/channels.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantPrisma } from '../tenancy/tenant-prisma.service.js';
import { ADMIN_ROLES } from '../tenancy/tenant.guard.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { MessageHooks } from './message-hooks.js';
import { messageInclude, parseMentions, toMessageDto, type Mention, type MessageDto } from './message.mapper.js';

const PAGE_SIZE = 50;
/** Até quantas mensagens o "ir até a mensagem" carrega de uma vez (dela até a mais nova). */
const AROUND_MAX = 1000;
/** Quantas mensagens antes dela, para dar contexto. */
const AROUND_BEFORE = 10;
const channelBrief = { id: true, name: true, kind: true } as const;

@Injectable()
export class MessagesService {
  constructor(
    private readonly db: TenantPrisma,
    private readonly prisma: PrismaService,
    private readonly tenant: TenantContext,
    private readonly channels: ChannelsService,
    private readonly realtime: RealtimeGateway,
    private readonly hooks: MessageHooks,
    private readonly notifications: NotificationsService,
  ) {}

  /** Mensagens do canal (sem as respostas de thread), da mais antiga para a mais nova. */
  async list(channelId: string, before?: Date, limit = PAGE_SIZE) {
    await this.channels.assertCanRead(channelId);
    const rows = await this.db.client.message.findMany({
      where: { channelId, parentId: null, ...(before && { createdAt: { lt: before } }) },
      include: messageInclude,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    return { messages: rows.slice(0, limit).reverse().map(toMessageDto), hasMore };
  }

  /**
   * Página única que vai de um pouco antes da mensagem até a mais nova, para a tela
   * abrir com ela carregada. Mensagem de thread aponta para a mensagem-pai. Mais de
   * AROUND_MAX depois dela: devolve só as mais novas (`found: false`).
   */
  async around(channelId: string, messageId: string) {
    await this.channels.assertCanRead(channelId);
    const target = await this.db.client.message.findFirst({
      where: { id: messageId, channelId },
      select: { id: true, parentId: true, createdAt: true },
    });
    const anchor = target?.parentId
      ? await this.db.client.message.findFirst({ where: { id: target.parentId, channelId }, select: { id: true, createdAt: true } })
      : target;
    if (!anchor) return { ...(await this.list(channelId)), found: false };

    const newer = await this.db.client.message.findMany({
      where: { channelId, parentId: null, createdAt: { gte: anchor.createdAt } },
      include: messageInclude,
      orderBy: { createdAt: 'desc' },
      take: AROUND_MAX + 1,
    });
    if (newer.length > AROUND_MAX) return { ...(await this.list(channelId)), found: false };
    const older = await this.db.client.message.findMany({
      where: { channelId, parentId: null, createdAt: { lt: anchor.createdAt } },
      include: messageInclude,
      orderBy: { createdAt: 'desc' },
      take: AROUND_BEFORE + 1,
    });
    const rows = [...older.slice(0, AROUND_BEFORE), ...newer].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return { messages: rows.map(toMessageDto), hasMore: older.length > AROUND_BEFORE, found: true };
  }

  async thread(messageId: string): Promise<{ parent: MessageDto; replies: MessageDto[] }> {
    let parent = await this.findMessage(messageId);
    if (parent.parentId) parent = await this.findMessage(parent.parentId);
    await this.channels.assertCanRead(parent.channelId);
    const { tenantId, userId } = this.tenant.require();
    await this.notifications.markThreadRead(tenantId, userId, parent.id);
    const replies = await this.db.client.message.findMany({
      where: { parentId: parent.id },
      include: messageInclude,
      orderBy: { createdAt: 'asc' },
    });
    return { parent: toMessageDto(parent), replies: replies.map(toMessageDto) };
  }

  async create(channelId: string, rawContent: string, parentId?: string | null) {
    const content = rawContent.trim();
    if (!content) throw new BadRequestException('Mensagem vazia');
    const channel = await this.channels.assertCanPost(channelId);
    const { userId, tenantId } = this.tenant.require();

    if (parentId) {
      const parent = await this.findMessage(parentId);
      if (parent.channelId !== channelId || parent.parentId || parent.deletedAt) {
        throw new BadRequestException('Thread inválida');
      }
    }

    const mentions = await this.validMentions(parseMentions(content));
    const now = new Date();
    const message = await this.db.client.message.create({
      data: {
        tenantId,
        channelId,
        authorType: 'USER',
        userId,
        parentId: parentId ?? null,
        content,
        mentions: mentions as unknown as Prisma.InputJsonValue,
        createdAt: now,
      },
      include: messageInclude,
    });

    if (parentId) {
      const parent = await this.db.client.message.update({
        where: { id: parentId },
        data: { replyCount: { increment: 1 }, lastReplyAt: now },
        include: messageInclude,
      });
      this.realtime.emitToChannel(channelId, 'message.updated', toMessageDto(parent));
    } else {
      await this.prisma.$transaction([
        this.prisma.channel.update({ where: { id: channelId }, data: { lastMessageAt: now } }),
        this.prisma.channelMember.updateMany({ where: { channelId, userId }, data: { lastReadAt: now } }),
      ]);
    }

    // Quem excluiu a conversa volta a vê-la na lista.
    if (channel.kind === 'DM') await this.channels.unhide(channelId);

    const dto = toMessageDto(message);
    this.realtime.emitToChannel(channelId, 'message.created', dto);

    const mentioned = mentions.filter((m) => m.type === 'user' && m.id !== userId).map((m) => m.id);
    this.realtime.emitToUsers(tenantId, mentioned, 'mention', {
      messageId: dto.id,
      channelId,
      channelKind: channel.kind,
    });
    this.hooks.emitCreated({ tenantId, userId, channel, message: dto });
    return dto;
  }

  async edit(messageId: string, rawContent: string) {
    const content = rawContent.trim();
    if (!content) throw new BadRequestException('Mensagem vazia');
    const message = await this.findMessage(messageId);
    const { userId } = this.tenant.require();
    if (message.userId !== userId || message.deletedAt) throw new ForbiddenException('Você só edita suas mensagens');

    const mentions = await this.validMentions(parseMentions(content));
    const updated = await this.db.client.message.update({
      where: { id: messageId },
      data: { content, mentions: mentions as unknown as Prisma.InputJsonValue, editedAt: new Date() },
      include: messageInclude,
    });
    const dto = toMessageDto(updated);
    this.realtime.emitToChannel(message.channelId, 'message.updated', dto);
    return dto;
  }

  async remove(messageId: string) {
    const message = await this.findMessage(messageId);
    const { userId, role } = this.tenant.require();
    if (message.deletedAt) return;
    if (message.userId !== userId && !ADMIN_ROLES.includes(role)) {
      throw new ForbiddenException('Você só apaga suas mensagens');
    }
    await this.db.client.message.update({ where: { id: messageId }, data: { deletedAt: new Date() } });
    this.realtime.emitToChannel(message.channelId, 'message.deleted', {
      id: messageId,
      channelId: message.channelId,
      parentId: message.parentId,
    });

    if (message.parentId) {
      const parent = await this.db.client.message.update({
        where: { id: message.parentId },
        data: { replyCount: { decrement: 1 } },
        include: messageInclude,
      });
      this.realtime.emitToChannel(message.channelId, 'message.updated', toMessageDto(parent));
    }
  }

  /** Liga/desliga a reação do usuário. */
  async toggleReaction(messageId: string, emoji: string) {
    const message = await this.findMessage(messageId);
    if (message.deletedAt) throw new BadRequestException('Mensagem apagada');
    await this.channels.assertCanRead(message.channelId);
    const { userId } = this.tenant.require();

    const { count } = await this.prisma.reaction.deleteMany({ where: { messageId, userId, emoji } });
    if (count === 0) {
      await this.prisma.reaction.createMany({ data: [{ messageId, userId, emoji }], skipDuplicates: true });
    }
    const updated = await this.db.client.message.findUniqueOrThrow({ where: { id: messageId }, include: messageInclude });
    const dto = toMessageDto(updated);
    this.realtime.emitToChannel(message.channelId, 'message.updated', dto);
    return dto;
  }

  /** Threads em que participo (escrevi a mensagem original, respondi ou fui mencionado). */
  async threads() {
    const { userId } = this.tenant.require();
    const rows = await this.db.client.message.findMany({
      where: {
        parentId: null,
        replyCount: { gt: 0 },
        deletedAt: null,
        channel: { archivedAt: null, members: { some: { userId } } },
        OR: [
          { userId },
          { replies: { some: { userId } } },
          { mentions: { array_contains: [{ type: 'user', id: userId }] } },
        ],
      },
      include: { ...messageInclude, channel: { select: channelBrief } },
      orderBy: { lastReplyAt: 'desc' },
      take: 30,
    });
    return rows.map((row) => ({ ...toMessageDto(row), channel: row.channel }));
  }

  /** Menções a mim, mais recentes primeiro (página Início). */
  async mentions() {
    const { userId } = this.tenant.require();
    const rows = await this.db.client.message.findMany({
      where: {
        deletedAt: null,
        userId: { not: userId },
        mentions: { array_contains: [{ type: 'user', id: userId }] },
        channel: { archivedAt: null, members: { some: { userId } } },
      },
      include: { ...messageInclude, channel: { select: channelBrief } },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return rows.map((row) => ({ ...toMessageDto(row), channel: row.channel }));
  }

  private async findMessage(id: string) {
    const message = await this.db.client.message.findFirst({ where: { id }, include: messageInclude });
    if (!message) throw new NotFoundException('Mensagem não encontrada');
    return message;
  }

  /** Mantém só menções a pessoas ativas e agentes ativos desta empresa. */
  private async validMentions(mentions: Mention[]): Promise<Mention[]> {
    if (mentions.length === 0) return [];
    const userIds = mentions.filter((m) => m.type === 'user').map((m) => m.id);
    const agentIds = mentions.filter((m) => m.type === 'agent').map((m) => m.id);
    const [users, agents] = await Promise.all([
      this.channels.validUsers(userIds),
      agentIds.length
        ? this.db.client.agent.findMany({ where: { id: { in: agentIds }, isActive: true }, select: { id: true } })
        : [],
    ]);
    const ok = new Set([...users, ...agents.map((a) => a.id)]);
    return mentions.filter((m) => ok.has(m.id));
  }
}
