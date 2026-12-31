import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { MessageHooks, type MessageCreatedEvent } from '../messages/message-hooks.js';
import type { MessageDto } from '../messages/message.mapper.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../realtime/redis.service.js';
import { AGENT_LIMITS } from './agent-context.js';
import { AgentMessagesService } from './agent-messages.service.js';
import { agentIdFromDmKey } from './agents.service.js';

export const AGENT_QUEUE = 'agent-runs';

export interface AgentJob {
  runId: string;
}

const cancelKey = (chainId: string) => `agent:cancel:${chainId}`;
const rateNoticeKey = (channelId: string) => `agent:rate-notice:${channelId}`;

interface Trigger {
  tenantId: string;
  agentId: string;
  channel: { id: string; kind: string };
  message: Pick<MessageDto, 'id' | 'parentId'>;
  chainId: string;
  depth: number;
  triggeredById: string | null;
  routineId?: string;
}

/**
 * Decide quais agentes respondem a uma mensagem e enfileira as execuções:
 * - @menção a um agente (em canal, DM ou thread);
 * - toda mensagem no canal 1:1 do agente;
 * - agente → agente, quando a resposta de um agente menciona outro.
 * Limites: profundidade da cadeia, execuções por canal e o botão "parar".
 */
@Injectable()
export class AgentTriggersService implements OnModuleInit {
  private readonly logger = new Logger(AgentTriggersService.name);

  constructor(
    private readonly hooks: MessageHooks,
    @InjectQueue(AGENT_QUEUE) private readonly queue: Queue<AgentJob>,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly messages: AgentMessagesService,
  ) {}

  onModuleInit() {
    this.hooks.onCreated((event) => this.fromUser(event));
  }

  async fromUser({ tenantId, userId, channel, message }: MessageCreatedEvent) {
    const ids = new Set(message.mentions.filter((m) => m.type === 'agent').map((m) => m.id));
    const dmAgent = channel.kind === 'AGENT_DM' ? agentIdFromDmKey(channel.dmKey) : undefined;
    if (dmAgent) ids.add(dmAgent);
    if (ids.size === 0) return;
    const chainId = randomUUID();
    for (const agentId of ids) {
      await this.enqueue({ tenantId, agentId, channel, message, chainId, depth: 0, triggeredById: userId });
    }
  }

  /** A resposta de um agente mencionou outros agentes. */
  async fromAgent(
    run: { tenantId: string; agentId: string; chainId: string; depth: number; triggeredById: string | null },
    channel: { id: string; kind: string },
    message: MessageDto,
    skip: string[] = [],
  ) {
    const ids = new Set(
      message.mentions.filter((m) => m.type === 'agent' && m.id !== run.agentId && !skip.includes(m.id)).map((m) => m.id),
    );
    for (const agentId of ids) {
      await this.enqueue({
        tenantId: run.tenantId,
        agentId,
        channel,
        message,
        chainId: run.chainId,
        depth: run.depth + 1,
        triggeredById: run.triggeredById,
      });
    }
  }

  /** As ações que o agente pediu foram decididas: ele volta à conversa, acionado pela própria mensagem. */
  async followUp(
    run: { tenantId: string; agentId: string; chainId: string; depth: number; triggeredById: string | null },
    channel: { id: string; kind: string },
    message: { id: string; parentId: string | null },
  ) {
    await this.enqueue({ ...run, channel, message, depth: run.depth + 1 });
  }

  /** Rotina agendada ou evento externo: o agente responde à mensagem de sistema que acabou de entrar no canal. */
  async fromSystem(t: { tenantId: string; agentId: string; channel: { id: string; kind: string }; message: { id: string }; routineId?: string }) {
    await this.enqueue({ ...t, message: { id: t.message.id, parentId: null }, chainId: randomUUID(), depth: 0, triggeredById: null });
  }

  async isCancelled(chainId: string) {
    return (await this.redis.client.exists(cancelKey(chainId))) === 1;
  }

  /** "Parar": cancela a cadeia inteira (a execução em curso e as que estão na fila). */
  async cancelChain(chainId: string) {
    await this.redis.client.set(cancelKey(chainId), '1', 'EX', 60 * 60);
    await this.prisma.agentRun.updateMany({
      where: { chainId, status: 'QUEUED' },
      data: { status: 'CANCELLED', error: 'Parado por uma pessoa', finishedAt: new Date() },
    });
  }

  private async enqueue(t: Trigger) {
    if (t.depth > AGENT_LIMITS.maxDepth) {
      this.logger.warn(`cadeia ${t.chainId} chegou à profundidade ${t.depth}: agente ${t.agentId} não foi acionado`);
      return;
    }
    if (await this.isCancelled(t.chainId)) return;

    const agent = await this.prisma.agent.findFirst({
      where: { id: t.agentId, tenantId: t.tenantId, isActive: true },
      select: { id: true, model: true },
    });
    if (!agent) return;

    const recent = await this.prisma.agentRun.count({
      where: {
        channelId: t.channel.id,
        createdAt: { gte: new Date(Date.now() - AGENT_LIMITS.windowMs) },
        status: { not: 'CANCELLED' },
      },
    });
    if (recent >= AGENT_LIMITS.runsPerChannel) {
      this.logger.warn(`limite de execuções no canal ${t.channel.id}`);
      // Avisa uma vez por janela, não a cada mensagem.
      const first = await this.redis.client.set(rateNoticeKey(t.channel.id), '1', 'PX', AGENT_LIMITS.windowMs, 'NX');
      if (first) {
        await this.messages.notice(
          { tenantId: t.tenantId, channelId: t.channel.id, channelKind: t.channel.kind, agentId: agent.id, parentId: t.message.parentId },
          `Limite de ${AGENT_LIMITS.runsPerChannel} respostas de agentes a cada ${AGENT_LIMITS.windowMs / 60000} minutos neste canal. Tente de novo daqui a pouco.`,
        );
      }
      return;
    }

    const run = await this.prisma.agentRun.create({
      data: {
        tenantId: t.tenantId,
        agentId: agent.id,
        channelId: t.channel.id,
        triggerMessageId: t.message.id,
        chainId: t.chainId,
        triggeredById: t.triggeredById,
        routineId: t.routineId,
        depth: t.depth,
        model: agent.model,
      },
      select: { id: true },
    });
    await this.queue.add('run', { runId: run.id }, { jobId: run.id, removeOnComplete: true, removeOnFail: 100 });
  }
}
