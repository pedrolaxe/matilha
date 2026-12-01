import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { JwtVerifier } from '@nestjs/authentication';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Env } from '../config/env.js';
import { RedisService } from './redis.service.js';
import { channelRoom, tenantRoom, userRoom, type PresenceStatus, type SocketData } from './rooms.js';

/**
 * Tempo real. O cliente conecta com `auth: { token, tenant }` (access token + slug
 * da empresa). Mensagens são enviadas pela API REST; o socket só entrega os
 * eventos, presença e "digitando".
 */
@WebSocketGateway()
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Server;
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly verifier: JwtVerifier;
  /** Fecha o socket quando o access token vence: o cliente renova e reconecta. */
  private readonly expiry = new Map<string, NodeJS.Timeout>();
  /** Último status mandado para a empresa, por pessoa: só avisa quando muda. */
  private readonly lastStatus = new Map<string, PresenceStatus>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    config: ConfigService<Env, true>,
  ) {
    this.verifier = new JwtVerifier({ key: config.get('JWT_SECRET', { infer: true }) });
  }

  /**
   * Zera a presença ao subir: contadores de uma execução anterior que caiu
   * ficariam presos. Com várias instâncias isso precisa virar TTL por instância.
   */
  async afterInit() {
    const keys = await this.redis.client.keys('presence:*');
    if (keys.length) await this.redis.client.del(...keys);
  }

  async handleConnection(socket: Socket) {
    try {
      const { exp, ...data } = await this.authenticate(socket);
      socket.data = data;
      if (exp) {
        const timer = setTimeout(
          () => {
            socket.emit('auth_error', { message: 'Sessão expirou' });
            socket.disconnect(true);
          },
          Math.max(exp * 1000 - Date.now(), 0),
        );
        timer.unref();
        this.expiry.set(socket.id, timer);
      }
      const channels = await this.prisma.channelMember.findMany({
        where: { userId: data.userId, channel: { tenantId: data.tenantId, archivedAt: null } },
        select: { channelId: true },
      });
      await socket.join([
        tenantRoom(data.tenantId),
        userRoom(data.tenantId, data.userId),
        ...channels.map((c) => channelRoom(c.channelId)),
      ]);
      await this.redis.client.hincrby(presenceKey(data.tenantId), data.userId, 1);
      await this.broadcastStatus(data.tenantId, data.userId);
    } catch (e) {
      socket.emit('auth_error', { message: (e as Error).message });
      socket.disconnect(true);
    }
  }

  async handleDisconnect(socket: Socket) {
    clearTimeout(this.expiry.get(socket.id));
    this.expiry.delete(socket.id);
    const data = socket.data as SocketData | undefined;
    if (!data?.userId) return;
    const key = presenceKey(data.tenantId);
    const count = await this.redis.client.hincrby(key, data.userId, -1);
    if (count <= 0) await this.redis.client.hdel(key, data.userId);
    await this.broadcastStatus(data.tenantId, data.userId);
  }

  /** O navegador avisa quando a pessoa fica parada e quando volta (ausente automático). */
  @SubscribeMessage('idle')
  async idle(@ConnectedSocket() socket: Socket, @MessageBody() body: { idle?: boolean }) {
    const data = socket.data as SocketData;
    if (!data?.userId) return;
    data.idle = body?.idle === true;
    await this.broadcastStatus(data.tenantId, data.userId);
  }

  /** "Fulano está digitando…" para os outros do canal. */
  @SubscribeMessage('typing')
  typing(@ConnectedSocket() socket: Socket, @MessageBody() body: { channelId?: string; parentId?: string | null }) {
    const data = socket.data as SocketData;
    if (!body?.channelId || !socket.rooms.has(channelRoom(body.channelId))) return;
    socket.to(channelRoom(body.channelId)).emit('typing', {
      channelId: body.channelId,
      parentId: body.parentId ?? null,
      userId: data.userId,
      name: data.name,
    });
  }

  /** Status de quem está conectado (quem escolheu "offline" fica de fora). */
  async statuses(tenantId: string): Promise<Record<string, PresenceStatus>> {
    const ids = await this.redis.client.hkeys(presenceKey(tenantId));
    const out: Record<string, PresenceStatus> = {};
    for (const id of ids) {
      const status = await this.statusOf(tenantId, id);
      if (status !== 'offline') out[id] = status;
    }
    return out;
  }

  /** O que a pessoa escolheu (padrão: disponível). */
  async chosenStatus(tenantId: string, userId: string): Promise<PresenceStatus> {
    return ((await this.redis.client.hget(statusKey(tenantId), userId)) as PresenceStatus | null) ?? 'available';
  }

  async setStatus(tenantId: string, userId: string, status: PresenceStatus) {
    if (status === 'available') await this.redis.client.hdel(statusKey(tenantId), userId);
    else await this.redis.client.hset(statusKey(tenantId), userId, status);
    await this.broadcastStatus(tenantId, userId);
    return { status, effective: await this.statusOf(tenantId, userId) };
  }

  /**
   * Status que os outros veem: desconectado ou "offline" escolhido = offline;
   * "disponível" com todas as abas paradas = ausente; o resto é o escolhido.
   */
  private async statusOf(tenantId: string, userId: string): Promise<PresenceStatus> {
    if (!(await this.redis.client.hexists(presenceKey(tenantId), userId))) return 'offline';
    const chosen = await this.chosenStatus(tenantId, userId);
    if (chosen !== 'available') return chosen;
    const sockets = await this.server.in(userRoom(tenantId, userId)).fetchSockets();
    const idle = sockets.length > 0 && sockets.every((s) => (s.data as SocketData).idle === true);
    return idle ? 'away' : 'available';
  }

  private async broadcastStatus(tenantId: string, userId: string) {
    const status = await this.statusOf(tenantId, userId);
    const key = `${tenantId}:${userId}`;
    if (this.lastStatus.get(key) === status) return;
    if (status === 'offline') this.lastStatus.delete(key);
    else this.lastStatus.set(key, status);
    this.emitToTenant(tenantId, 'presence', { userId, status, online: status !== 'offline' });
  }

  emitToChannel(channelId: string, event: string, payload: unknown) {
    this.server.to(channelRoom(channelId)).emit(event, payload);
  }

  emitToTenant(tenantId: string, event: string, payload: unknown) {
    this.server.to(tenantRoom(tenantId)).emit(event, payload);
  }

  emitToUsers(tenantId: string, userIds: string[], event: string, payload: unknown) {
    if (userIds.length) this.server.to(userIds.map((id) => userRoom(tenantId, id))).emit(event, payload);
  }

  /** Coloca os sockets dessas pessoas na sala do canal (entrou, foi adicionada, DM nova). */
  joinChannel(tenantId: string, userIds: string[], channelId: string) {
    if (userIds.length) this.server.in(userIds.map((id) => userRoom(tenantId, id))).socketsJoin(channelRoom(channelId));
  }

  leaveChannel(tenantId: string, userIds: string[], channelId: string) {
    if (userIds.length) this.server.in(userIds.map((id) => userRoom(tenantId, id))).socketsLeave(channelRoom(channelId));
  }

  /**
   * Corta na hora os sockets de quem perdeu o acesso (removido da empresa). O
   * socket só autentica ao conectar; sem isso ele seguiria recebendo eventos.
   */
  disconnectUser(tenantId: string, userId: string) {
    this.server.in(userRoom(tenantId, userId)).disconnectSockets(true);
  }

  /** Empresa suspensa: ninguém dela continua conectado. */
  disconnectTenant(tenantId: string) {
    this.server.in(tenantRoom(tenantId)).disconnectSockets(true);
  }

  private async authenticate(socket: Socket): Promise<SocketData & { exp?: number }> {
    const { token, tenant } = (socket.handshake.auth ?? {}) as { token?: string; tenant?: string };
    if (!token || !tenant) throw new Error('Informe token e empresa');
    let sub: string | undefined;
    let exp: number | undefined;
    try {
      ({ sub, exp } = await this.verifier.verify(token));
    } catch {
      throw new Error('Token inválido ou expirado');
    }
    if (!sub) throw new Error('Token inválido');
    const membership = await this.prisma.membership.findFirst({
      where: { userId: sub, status: 'ACTIVE', tenant: { slug: tenant, status: 'ACTIVE' } },
      select: { tenantId: true, user: { select: { name: true } } },
    });
    if (!membership) throw new Error('Você não faz parte desta empresa');
    this.logger.debug(`socket ${socket.id} conectado: ${sub}@${tenant}`);
    return { userId: sub, tenantId: membership.tenantId, name: membership.user.name, exp };
  }
}

const presenceKey = (tenantId: string) => `presence:${tenantId}`;
/** Escolha de cada pessoa; não é apagada ao subir (o `presence:*` do afterInit não pega este prefixo). */
const statusKey = (tenantId: string) => `presence-status:${tenantId}`;
