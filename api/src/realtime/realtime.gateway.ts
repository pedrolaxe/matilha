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
import { channelRoom, tenantRoom, userRoom, type SocketData } from './rooms.js';

/**
 * Tempo real. O cliente conecta com `auth: { token, tenant }` (access token + slug
 * da empresa). Mensagens são enviadas pela API REST; o socket só entrega os
 * eventos e "digitando".
 */
@WebSocketGateway()
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Server;
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly verifier: JwtVerifier;
  /** Fecha o socket quando o access token vence: o cliente renova e reconecta. */
  private readonly expiry = new Map<string, NodeJS.Timeout>();
  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.verifier = new JwtVerifier({ key: config.get('JWT_SECRET', { infer: true }) });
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
    } catch (e) {
      socket.emit('auth_error', { message: (e as Error).message });
      socket.disconnect(true);
    }
  }

  handleDisconnect(socket: Socket) {
    clearTimeout(this.expiry.get(socket.id));
    this.expiry.delete(socket.id);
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

  emitToChannel(channelId: string, event: string, payload: unknown) {
    this.server.to(channelRoom(channelId)).emit(event, payload);
  }

  emitToTenant(tenantId: string, event: string, payload: unknown) {
    this.server.to(tenantRoom(tenantId)).emit(event, payload);
  }

  emitToUsers(tenantId: string, userIds: string[], event: string, payload: unknown) {
    if (userIds.length) this.server.to(userIds.map((id) => userRoom(tenantId, id))).emit(event, payload);
  }

  /** Coloca os sockets dessas pessoas na sala do canal (entrou, foi adicionada, conversa nova com agente). */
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

  /** Banco trocado por uma importação: todo mundo reconecta (e entra de novo, se preciso). */
  disconnectAll() {
    this.server.disconnectSockets(true);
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
