import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { NotifyLevel } from '../generated/prisma/enums.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantPrisma } from '../tenancy/tenant-prisma.service.js';
import { ADMIN_ROLES } from '../tenancy/tenant.guard.js';

const DM_MAX_MEMBERS = 8;

export function normalizeChannelName(raw: string) {
  return raw
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/^#/, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

const userBrief = { id: true, name: true, avatarUrl: true } as const;

@Injectable()
export class ChannelsService {
  constructor(
    private readonly db: TenantPrisma,
    private readonly prisma: PrismaService,
    private readonly tenant: TenantContext,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationsService,
  ) {}

  /** Canal da empresa atual, ou 404. */
  async find(channelId: string) {
    const channel = await this.db.client.channel.findFirst({ where: { id: channelId, archivedAt: null } });
    if (!channel) throw new NotFoundException('Canal não encontrado');
    return channel;
  }

  async isMember(channelId: string, userId: string) {
    return (await this.prisma.channelMember.count({ where: { channelId, userId } })) > 0;
  }

  /** Ler: público é aberto a toda a empresa; privado e DM, só membros. */
  async assertCanRead(channelId: string) {
    const channel = await this.find(channelId);
    const { userId } = this.tenant.require();
    if (channel.kind !== 'PUBLIC' && !(await this.isMember(channelId, userId))) {
      throw new NotFoundException('Canal não encontrado');
    }
    return channel;
  }

  /** Escrever: precisa ser membro; em canal público quem escreve entra automaticamente. */
  async assertCanPost(channelId: string) {
    const channel = await this.assertCanRead(channelId);
    const { userId, tenantId } = this.tenant.require();
    if (channel.kind === 'DM') {
      const others = await this.prisma.channelMember.findMany({
        where: { channelId, memberType: 'USER', userId: { not: userId } },
        select: { userId: true },
      });
      const active = await this.activeUserIds(others.flatMap((o) => (o.userId ? [o.userId] : [])));
      if (active.size === 0) throw new ForbiddenException('Quem estava nesta conversa foi excluído da empresa');
    }
    if (!(await this.isMember(channelId, userId))) {
      await this.addUsers(channel.id, [userId]);
      this.realtime.joinChannel(tenantId, [userId], channel.id);
      this.realtime.emitToUsers(tenantId, [userId], 'channel.changed', { channelId: channel.id });
    }
    return channel;
  }

  /** Tudo que a sidebar precisa: seções, canais, DMs e não lidas. */
  async sidebar() {
    const { userId, tenantId } = this.tenant.require();
    const [sections, memberships, unread] = await Promise.all([
      this.db.client.channelSection.findMany({ select: { id: true, name: true, order: true }, orderBy: { order: 'asc' } }),
      this.prisma.channelMember.findMany({
        where: { userId, hiddenAt: null, channel: { tenantId, archivedAt: null } },
        select: {
          channel: {
            select: {
              id: true,
              name: true,
              topic: true,
              kind: true,
              dmKey: true,
              sectionId: true,
              lastMessageAt: true,
              members: { where: { userId: { not: userId } }, select: { user: { select: userBrief } } },
            },
          },
        },
      }),
      this.unreadCounts(userId, tenantId),
    ]);

    // Quem foi removido da empresa continua na DM, marcado como "excluído".
    const dmUserIds = [
      ...new Set(
        memberships.flatMap(({ channel }) =>
          channel.kind === 'DM' ? channel.members.flatMap((m) => (m.user ? [m.user.id] : [])) : [],
        ),
      ),
    ];
    const active = await this.activeUserIds(dmUserIds);

    const channels = [];
    const dms = [];
    const agentDms = [];
    for (const { channel } of memberships) {
      const counts = unread.get(channel.id) ?? { unread: 0, mentions: 0 };
      if (channel.kind === 'DM') {
        dms.push({
          id: channel.id,
          members: channel.members.flatMap((m) => (m.user ? [{ ...m.user, removed: !active.has(m.user.id) }] : [])),
          lastMessageAt: channel.lastMessageAt,
          ...counts,
        });
      } else if (channel.kind === 'AGENT_DM') {
        const agentId = channel.dmKey?.split(':')[1];
        if (agentId) agentDms.push({ id: channel.id, agentId, lastMessageAt: channel.lastMessageAt, ...counts });
      } else if (channel.kind === 'PUBLIC' || channel.kind === 'PRIVATE') {
        const { members: _members, dmKey: _dmKey, ...rest } = channel;
        channels.push({ ...rest, ...counts });
      }
    }
    channels.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
    dms.sort((a, b) => (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0));
    return { sections, channels, dms, agentDms };
  }

  private async unreadCounts(userId: string, tenantId: string) {
    const rows = await this.db.raw<{ channelId: string; unread: number; mentions: number }[]>(Prisma.sql`
      SELECT cm."channelId",
             count(m.id)::int AS unread,
             count(m.id) FILTER (
               WHERE m.mentions @> jsonb_build_array(jsonb_build_object('type', 'user', 'id', ${userId}::text))
             )::int AS mentions
      FROM "ChannelMember" cm
      JOIN "Channel" c ON c.id = cm."channelId" AND c."tenantId" = ${tenantId}::uuid AND c."archivedAt" IS NULL
      JOIN "Message" m ON m."channelId" = cm."channelId"
        AND m."createdAt" > cm."lastReadAt"
        AND m."deletedAt" IS NULL
        AND m."parentId" IS NULL
        AND (m."userId" IS NULL OR m."userId" <> cm."userId")
      WHERE cm."userId" = ${userId}::uuid
      GROUP BY cm."channelId"`);
    return new Map(rows.map((r) => [r.channelId, { unread: r.unread, mentions: r.mentions }]));
  }

  /** Canais públicos para "Procurar canais". */
  async browse() {
    const { userId } = this.tenant.require();
    const channels = await this.db.client.channel.findMany({
      where: { kind: 'PUBLIC', archivedAt: null },
      select: {
        id: true,
        name: true,
        topic: true,
        _count: { select: { members: true } },
        members: { where: { userId }, select: { id: true } },
      },
      orderBy: { name: 'asc' },
    });
    return channels.map(({ members, _count, ...c }) => ({ ...c, memberCount: _count.members, joined: members.length > 0 }));
  }

  async detail(channelId: string) {
    const channel = await this.assertCanRead(channelId);
    const { userId } = this.tenant.require();
    const members = await this.prisma.channelMember.findMany({
      where: { channelId, memberType: 'USER' },
      select: { notifyLevel: true, user: { select: userBrief } },
      orderBy: { joinedAt: 'asc' },
    });
    const active = await this.activeUserIds(members.flatMap((m) => (m.user ? [m.user.id] : [])));
    const users = members.flatMap((m) => (m.user ? [{ ...m.user, removed: !active.has(m.user.id) }] : []));
    const mine = members.find((m) => m.user?.id === userId);
    return {
      id: channel.id,
      name: channel.name,
      topic: channel.topic,
      kind: channel.kind,
      sectionId: channel.sectionId,
      createdById: channel.createdById,
      isMember: !!mine,
      notifyLevel: mine?.notifyLevel ?? null,
      members: users,
    };
  }

  async create(input: { name: string; topic?: string; kind: 'PUBLIC' | 'PRIVATE'; sectionId?: string | null; memberIds?: string[] }) {
    const { userId, tenantId } = this.tenant.require();
    const name = normalizeChannelName(input.name);
    if (name.length < 2) throw new BadRequestException('Nome de canal inválido');
    if (input.sectionId) await this.findSection(input.sectionId);

    const memberIds = [...new Set([userId, ...(input.kind === 'PRIVATE' ? await this.validUsers(input.memberIds ?? []) : [])])];
    let channel;
    try {
      channel = await this.db.client.channel.create({
        data: {
          tenantId,
          name,
          topic: input.topic?.trim() || null,
          kind: input.kind,
          sectionId: input.sectionId ?? null,
          createdById: userId,
          members: { create: memberIds.map((id) => ({ memberType: 'USER' as const, userId: id })) },
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`Já existe um canal #${name}`);
      }
      throw e;
    }
    this.realtime.joinChannel(tenantId, memberIds, channel.id);
    this.realtime.emitToUsers(tenantId, memberIds, 'channel.changed', { channelId: channel.id });
    return this.detail(channel.id);
  }

  async update(channelId: string, input: { name?: string; topic?: string | null; sectionId?: string | null }) {
    const channel = await this.find(channelId);
    if (channel.kind === 'DM' || channel.kind === 'AGENT_DM') throw new BadRequestException('Conversas diretas não têm nome');
    const { userId, tenantId } = this.tenant.require();
    if (!(await this.isMember(channelId, userId))) throw new ForbiddenException('Entre no canal para editá-lo');
    if (input.name !== undefined) this.assertManager(channel.createdById);
    if (input.sectionId) await this.findSection(input.sectionId);

    try {
      await this.db.client.channel.update({
        where: { id: channelId },
        data: {
          name: input.name !== undefined ? normalizeChannelName(input.name) : undefined,
          topic: input.topic !== undefined ? input.topic?.trim() || null : undefined,
          sectionId: input.sectionId,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Já existe um canal com esse nome');
      }
      throw e;
    }
    this.realtime.emitToTenant(tenantId, 'channel.changed', { channelId });
    return this.detail(channelId);
  }

  async archive(channelId: string) {
    const channel = await this.find(channelId);
    if (channel.kind !== 'PUBLIC' && channel.kind !== 'PRIVATE') throw new BadRequestException('Só canais podem ser arquivados');
    this.assertManager(channel.createdById);
    const { tenantId } = this.tenant.require();
    await this.db.client.channel.update({ where: { id: channelId }, data: { archivedAt: new Date() } });
    this.realtime.emitToTenant(tenantId, 'channel.changed', { channelId, archived: true });
  }

  async join(channelId: string) {
    const channel = await this.find(channelId);
    if (channel.kind !== 'PUBLIC') throw new ForbiddenException('Canal privado: peça para alguém te adicionar');
    const { userId, tenantId } = this.tenant.require();
    await this.addUsers(channelId, [userId]);
    this.realtime.joinChannel(tenantId, [userId], channelId);
    this.realtime.emitToUsers(tenantId, [userId], 'channel.changed', { channelId });
    return this.detail(channelId);
  }

  async leave(channelId: string) {
    const channel = await this.find(channelId);
    if (channel.kind === 'DM') throw new BadRequestException('Não dá para sair de uma conversa direta');
    const { userId, tenantId } = this.tenant.require();
    await this.prisma.channelMember.deleteMany({ where: { channelId, userId } });
    await this.notifications.forgetChannel(tenantId, userId, channelId);
    this.realtime.leaveChannel(tenantId, [userId], channelId);
    this.realtime.emitToUsers(tenantId, [userId], 'channel.changed', { channelId });
  }

  /**
   * Excluir conversa direta: só esconde da minha lista. Continuo membro, então a outra
   * pessoa segue podendo escrever, e uma mensagem nova traz a conversa de volta.
   */
  async removeDm(channelId: string) {
    const channel = await this.assertCanRead(channelId);
    if (channel.kind !== 'DM') throw new BadRequestException('Só conversas diretas podem ser excluídas');
    const { userId, tenantId } = this.tenant.require();
    const now = new Date();
    await this.prisma.channelMember.updateMany({ where: { channelId, userId }, data: { hiddenAt: now, lastReadAt: now } });
    await this.notifications.forgetChannel(tenantId, userId, channelId);
    this.realtime.emitToUsers(tenantId, [userId], 'channel.changed', { channelId });
  }

  /** A conversa volta à lista de quem a excluiu (todos, ou só estas pessoas). */
  async unhide(channelId: string, userIds?: string[]) {
    const { tenantId } = this.tenant.require();
    const hidden = await this.prisma.channelMember.findMany({
      where: { channelId, hiddenAt: { not: null }, ...(userIds ? { userId: { in: userIds } } : {}) },
      select: { userId: true },
    });
    const ids = hidden.flatMap((m) => (m.userId ? [m.userId] : []));
    if (!ids.length) return;
    await this.prisma.channelMember.updateMany({ where: { channelId, userId: { in: ids } }, data: { hiddenAt: null } });
    this.realtime.emitToUsers(tenantId, ids, 'channel.changed', { channelId });
  }

  async addMembers(channelId: string, rawIds: string[]) {
    const channel = await this.find(channelId);
    if (channel.kind !== 'PUBLIC' && channel.kind !== 'PRIVATE') throw new BadRequestException('Use uma nova conversa direta');
    const { userId, tenantId } = this.tenant.require();
    if (!(await this.isMember(channelId, userId))) throw new ForbiddenException('Entre no canal para adicionar pessoas');
    const ids = await this.validUsers(rawIds);
    await this.addUsers(channelId, ids);
    this.realtime.joinChannel(tenantId, ids, channelId);
    this.realtime.emitToUsers(tenantId, ids, 'channel.changed', { channelId });
    return this.detail(channelId);
  }

  async markRead(channelId: string) {
    const { userId, tenantId } = this.tenant.require();
    await this.find(channelId);
    await this.prisma.channelMember.updateMany({ where: { channelId, userId }, data: { lastReadAt: new Date() } });
    await this.notifications.markChannelRead(tenantId, userId, channelId);
  }

  /** Preferência de aviso da pessoa neste canal (precisa ser membro). */
  async setNotifyLevel(channelId: string, level: NotifyLevel) {
    const { userId } = this.tenant.require();
    await this.find(channelId);
    const { count } = await this.prisma.channelMember.updateMany({ where: { channelId, userId }, data: { notifyLevel: level } });
    if (!count) throw new ForbiddenException('Entre no canal para escolher os avisos');
    return { notifyLevel: level };
  }

  /** Abre (ou reaproveita) a conversa direta com essas pessoas. */
  async openDm(rawIds: string[]) {
    const { userId, tenantId } = this.tenant.require();
    const others = (await this.validUsers(rawIds)).filter((id) => id !== userId);
    if (others.length === 0) throw new BadRequestException('Escolha pelo menos uma pessoa');
    const memberIds = [userId, ...others].sort();
    if (memberIds.length > DM_MAX_MEMBERS) throw new BadRequestException(`Conversas diretas têm no máximo ${DM_MAX_MEMBERS} pessoas`);
    const dmKey = memberIds.join(',');

    let channel = await this.db.client.channel.findFirst({ where: { dmKey }, select: { id: true } });
    if (!channel) {
      try {
        channel = await this.db.client.channel.create({
          data: {
            tenantId,
            kind: 'DM',
            dmKey,
            createdById: userId,
            members: { create: memberIds.map((id) => ({ memberType: 'USER' as const, userId: id })) },
          },
          select: { id: true },
        });
      } catch (e) {
        // Duas pessoas abriram a mesma DM ao mesmo tempo.
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        channel = await this.db.client.channel.findFirstOrThrow({ where: { dmKey }, select: { id: true } });
      }
      this.realtime.joinChannel(tenantId, memberIds, channel.id);
      this.realtime.emitToUsers(tenantId, memberIds, 'channel.changed', { channelId: channel.id });
    } else {
      await this.unhide(channel.id, [userId]);
    }
    return { id: channel.id };
  }

  async createSection(name: string) {
    const { tenantId } = this.tenant.require();
    const last = await this.db.client.channelSection.findFirst({ orderBy: { order: 'desc' }, select: { order: true } });
    const section = await this.db.client.channelSection.create({
      data: { tenantId, name: name.trim(), order: (last?.order ?? 0) + 1 },
      select: { id: true, name: true, order: true },
    });
    this.realtime.emitToTenant(tenantId, 'channel.changed', {});
    return section;
  }

  async renameSection(sectionId: string, name: string) {
    const { tenantId } = this.tenant.require();
    await this.findSection(sectionId);
    const section = await this.db.client.channelSection.update({
      where: { id: sectionId },
      data: { name: name.trim() },
      select: { id: true, name: true, order: true },
    });
    this.realtime.emitToTenant(tenantId, 'channel.changed', {});
    return section;
  }

  async orderSections(ids: string[]) {
    const { tenantId } = this.tenant.require();
    const existing = await this.db.client.channelSection.findMany({ select: { id: true } });
    const unique = [...new Set(ids)];
    if (unique.length !== existing.length || !existing.every((s) => unique.includes(s.id))) {
      throw new BadRequestException('Mande todas as seções, cada uma uma vez');
    }
    // Poucas seções: uma atualização por vez (cada consulta do TenantPrisma já é a própria transação).
    for (const [i, id] of unique.entries()) await this.db.client.channelSection.update({ where: { id }, data: { order: i + 1 } });
    this.realtime.emitToTenant(tenantId, 'channel.changed', {});
  }

  async deleteSection(sectionId: string) {
    const { tenantId } = this.tenant.require();
    await this.findSection(sectionId);
    await this.db.client.channelSection.delete({ where: { id: sectionId } });
    this.realtime.emitToTenant(tenantId, 'channel.changed', {});
  }

  /** Quem destes ainda é membro ativo da empresa atual. */
  private async activeUserIds(ids: string[]) {
    return new Set(await this.validUsers([...new Set(ids)]));
  }

  /** Ids de usuários ativos da empresa atual (descarta os de fora). */
  async validUsers(ids: string[]) {
    if (ids.length === 0) return [];
    const members = await this.db.client.membership.findMany({
      where: { userId: { in: ids }, status: 'ACTIVE' },
      select: { userId: true },
    });
    return members.map((m) => m.userId);
  }

  private async addUsers(channelId: string, userIds: string[]) {
    await this.prisma.channelMember.createMany({
      data: userIds.map((id) => ({ channelId, memberType: 'USER' as const, userId: id })),
      skipDuplicates: true,
    });
  }

  private async findSection(sectionId: string) {
    const section = await this.db.client.channelSection.findFirst({ where: { id: sectionId } });
    if (!section) throw new NotFoundException('Seção não encontrada');
    return section;
  }

  /** Renomear/arquivar: quem criou o canal ou admin da empresa. */
  private assertManager(createdById: string | null) {
    const { userId, role } = this.tenant.require();
    if (createdById !== userId && !ADMIN_ROLES.includes(role)) {
      throw new ForbiddenException('Só quem criou o canal ou um admin pode fazer isso');
    }
  }
}
