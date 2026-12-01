import { Injectable, OnModuleInit } from '@nestjs/common';
import type { ChannelKind, NotificationType } from '../generated/prisma/enums.js';
import { MessageHooks } from '../messages/message-hooks.js';
import type { Mention } from '../messages/message.mapper.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';

/** Quando a mesma mensagem cabe em vários tipos, vale o mais forte. */
const RANK: Record<NotificationType, number> = {
  APPROVAL: 0,
  MENTION: 1,
  DIRECT: 2,
  THREAD_REPLY: 3,
  CHANNEL_MESSAGE: 4,
};
const PREVIEW = 200;
const LIST_LIMIT = 30;

export interface NotifiableMessage {
  id: string;
  parentId: string | null;
  authorType: 'USER' | 'AGENT' | 'SYSTEM';
  userId: string | null;
  agentId: string | null;
  content: string;
  mentions: Mention[];
}

const notificationSelect = {
  id: true,
  type: true,
  channelId: true,
  readAt: true,
  createdAt: true,
  message: {
    select: {
      id: true,
      parentId: true,
      authorType: true,
      userId: true,
      agentId: true,
      content: true,
      deletedAt: true,
      channel: { select: { kind: true, name: true, dmKey: true } },
    },
  },
} as const;

type NotificationRow = {
  id: string;
  type: NotificationType;
  channelId: string;
  readAt: Date | null;
  createdAt: Date;
  message: {
    id: string;
    parentId: string | null;
    authorType: string;
    userId: string | null;
    agentId: string | null;
    content: string;
    deletedAt: Date | null;
    channel: { kind: ChannelKind; name: string | null; dmKey: string | null };
  };
};

function toDto(n: NotificationRow) {
  const { channel, content, deletedAt, ...message } = n.message;
  return {
    id: n.id,
    type: n.type,
    channelId: n.channelId,
    readAt: n.readAt,
    createdAt: n.createdAt,
    channel: {
      kind: channel.kind,
      name: channel.name,
      agentId: channel.kind === 'AGENT_DM' ? (channel.dmKey?.split(':')[1] ?? null) : null,
    },
    message: { ...message, preview: deletedAt ? '' : content.slice(0, PREVIEW) },
  };
}

export type NotificationDto = ReturnType<typeof toDto>;

/**
 * Sino de notificações. Quem recebe:
 * - menção (`<@user:id>`), em canal que a pessoa pode ler;
 * - qualquer mensagem de DM ou do 1:1 com agente;
 * - resposta numa thread em que a pessoa escreveu, respondeu ou foi mencionada;
 * - toda mensagem de um canal em que a pessoa escolheu "Todas as mensagens";
 * - ação de agente esperando a aprovação dela.
 * "Nada" no canal silencia tudo dele, menções incluídas. Usa o PrismaService
 * puro com `tenantId` explícito porque o worker dos agentes também chama.
 */
@Injectable()
export class NotificationsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly hooks: MessageHooks,
  ) {}

  onModuleInit() {
    this.hooks.onCreated((event) =>
      this.fromMessage(event.tenantId, event.channel, {
        id: event.message.id,
        parentId: event.message.parentId,
        authorType: event.message.authorType,
        userId: event.message.user?.id ?? null,
        agentId: event.message.agent?.id ?? null,
        content: event.message.content,
        mentions: event.message.mentions,
      }),
    );
  }

  async fromMessage(tenantId: string, channel: { id: string; kind: ChannelKind }, message: NotifiableMessage) {
    const members = await this.prisma.channelMember.findMany({
      where: { channelId: channel.id, memberType: 'USER' },
      select: { userId: true, notifyLevel: true },
    });
    const levels = new Map(members.flatMap((m) => (m.userId ? [[m.userId, m.notifyLevel] as const] : [])));
    const wanted = new Map<string, NotificationType>();
    const add = (userId: string | null | undefined, type: NotificationType) => {
      if (!userId || userId === message.userId || levels.get(userId) === 'NONE') return;
      const current = wanted.get(userId);
      if (!current || RANK[type] < RANK[current]) wanted.set(userId, type);
    };

    const isPrivate = channel.kind !== 'PUBLIC';
    for (const m of message.mentions) {
      if (m.type === 'user' && (!isPrivate || levels.has(m.id))) add(m.id, 'MENTION');
    }
    if (channel.kind === 'DM' || channel.kind === 'AGENT_DM') {
      for (const userId of levels.keys()) add(userId, 'DIRECT');
    } else if (message.parentId) {
      for (const userId of await this.threadParticipants(message.parentId)) {
        if (!isPrivate || levels.has(userId)) add(userId, 'THREAD_REPLY');
      }
    } else {
      for (const [userId, level] of levels) if (level === 'ALL') add(userId, 'CHANNEL_MESSAGE');
    }

    // Só quem ainda é membro ativo da empresa.
    const active = await this.activeUsers(tenantId, [...wanted.keys()]);
    await this.createAndEmit(
      tenantId,
      [...wanted].filter(([userId]) => active.has(userId)).map(([userId, type]) => ({ userId, type })),
      { messageId: message.id, channelId: channel.id },
    );
  }

  /** Ação de agente que só acontece com o "Aprovar" dessa pessoa. */
  async approvalRequested(tenantId: string, userId: string, message: { id: string; channelId: string }) {
    await this.createAndEmit(tenantId, [{ userId, type: 'APPROVAL' }], { messageId: message.id, channelId: message.channelId });
  }

  /**
   * Só o que a pessoa ainda pode ler: a prévia é lida da mensagem na hora, então
   * quem saiu de um canal privado (ou teve o canal arquivado) não vê mais nada dele.
   */
  private readable(tenantId: string, userId: string) {
    return {
      tenantId,
      userId,
      message: {
        channel: { archivedAt: null, OR: [{ kind: 'PUBLIC' as const }, { members: { some: { userId } } }] },
      },
    };
  }

  async list(tenantId: string, userId: string) {
    const where = this.readable(tenantId, userId);
    const [rows, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        select: notificationSelect,
        orderBy: { createdAt: 'desc' },
        take: LIST_LIMIT,
      }),
      this.prisma.notification.count({ where: { ...where, readAt: null } }),
    ]);
    return { unread, items: rows.map(toDto) };
  }

  /** Sem ids: marca todas. */
  async markRead(tenantId: string, userId: string, ids?: string[]) {
    await this.prisma.notification.updateMany({
      where: { tenantId, userId, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
      data: { readAt: new Date() },
    });
    this.realtime.emitToUsers(tenantId, [userId], 'notifications.changed', {});
  }

  /** "Limpar": apaga todas as notificações da pessoa nesta empresa. */
  async clear(tenantId: string, userId: string) {
    await this.prisma.notification.deleteMany({ where: { tenantId, userId } });
    this.realtime.emitToUsers(tenantId, [userId], 'notifications.changed', {});
  }

  /** Saiu do canal: as notificações dele não fazem mais sentido. */
  async forgetChannel(tenantId: string, userId: string, channelId: string) {
    const { count } = await this.prisma.notification.deleteMany({ where: { tenantId, userId, channelId } });
    if (count) this.realtime.emitToUsers(tenantId, [userId], 'notifications.changed', {});
  }

  /** Abriu o canal: o que é do canal (fora threads) já foi visto. */
  async markChannelRead(tenantId: string, userId: string, channelId: string) {
    const { count } = await this.prisma.notification.updateMany({
      where: { tenantId, userId, channelId, readAt: null, type: { not: 'THREAD_REPLY' } },
      data: { readAt: new Date() },
    });
    if (count) this.realtime.emitToUsers(tenantId, [userId], 'notifications.changed', {});
  }

  /** Abriu a thread: as respostas dela já foram vistas. */
  async markThreadRead(tenantId: string, userId: string, parentId: string) {
    const { count } = await this.prisma.notification.updateMany({
      where: {
        tenantId,
        userId,
        readAt: null,
        type: { in: ['THREAD_REPLY', 'MENTION', 'APPROVAL'] },
        message: { parentId },
      },
      data: { readAt: new Date() },
    });
    if (count) this.realtime.emitToUsers(tenantId, [userId], 'notifications.changed', {});
  }

  private async createAndEmit(
    tenantId: string,
    targets: { userId: string; type: NotificationType }[],
    ref: { messageId: string; channelId: string },
  ) {
    if (!targets.length) return;
    const created = await this.prisma.notification.createManyAndReturn({
      data: targets.map((t) => ({ tenantId, ...t, ...ref })),
      skipDuplicates: true,
      select: { id: true },
    });
    if (!created.length) return;
    const rows = await this.prisma.notification.findMany({
      where: { id: { in: created.map((c) => c.id) } },
      select: { ...notificationSelect, userId: true },
    });
    for (const { userId, ...row } of rows) {
      this.realtime.emitToUsers(tenantId, [userId], 'notification.created', toDto(row));
    }
  }

  /** Quem escreveu a mensagem-mãe, respondeu ou foi mencionado nela. */
  private async threadParticipants(parentId: string) {
    const parent = await this.prisma.message.findUnique({
      where: { id: parentId },
      select: { userId: true, mentions: true, replies: { select: { userId: true }, distinct: ['userId'] } },
    });
    if (!parent) return [];
    const mentioned = (parent.mentions as unknown as Mention[]).filter((m) => m.type === 'user').map((m) => m.id);
    return [
      ...new Set([parent.userId, ...parent.replies.map((r) => r.userId), ...mentioned].filter((id): id is string => !!id)),
    ];
  }

  private async activeUsers(tenantId: string, userIds: string[]) {
    if (!userIds.length) return new Set<string>();
    const rows = await this.prisma.membership.findMany({
      where: { tenantId, userId: { in: userIds }, status: 'ACTIVE' },
      select: { userId: true },
    });
    return new Set(rows.map((r) => r.userId));
  }
}
