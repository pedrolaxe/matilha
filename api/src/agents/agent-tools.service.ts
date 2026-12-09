import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { AgentTool } from '../integrations/integration-plugin.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import type { ToolCall, ToolSpec } from '../llm/llm-client.js';
import { messageInclude, toMessageDto } from '../messages/message.mapper.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { ADMIN_ROLES } from '../tenancy/tenant.guard.js';
import { AgentTriggersService } from './agent-triggers.service.js';
import type { MemberRole } from '../generated/prisma/enums.js';

const RESULT_MAX_CHARS = 8000;
const MAX_MEMORIES = 200;
const MEMORY_MAX_CHARS = 500;
/** Evento (o que aconteceu) sai do prompt depois disso. */
export const EVENT_TTL_DAYS = 30;
/** Chaves de tarefa no estilo do Jira (NOW-861). */
const TASK_KEY_RE = /\b[A-Z][A-Z0-9]{1,9}-\d{1,7}\b/g;
/** Quantas tarefas citadas guardar por fato e conferir por prompt. */
const MAX_REFS_PER_MEMORY = 5;
const MAX_REFS_CHECKED = 15;

export type MemoryRef = { key: string; status: string };

/** Chaves de tarefa citadas no texto (sem repetir). */
export function taskKeys(text: string) {
  return [...new Set(text.match(TASK_KEY_RE) ?? [])];
}

export function eventExpiry(from = new Date()) {
  return new Date(from.getTime() + EVENT_TTL_DAYS * 24 * 60 * 60 * 1000);
}

interface BoundTool {
  integration: string;
  integrationName: string;
  tool: AgentTool<unknown>;
  config: unknown;
}

export interface Toolbox {
  specs: ToolSpec[];
  tools: Map<string, BoundTool>;
}

/** Texto curto do que a ferramenta está fazendo, para o "pensando…" do chat. */
export function activityLabel(name: string, integrationName: string) {
  if (name === 'memory_save') return 'Guardando na memória…';
  if (name === 'memory_forget') return 'Apagando da memória…';
  if (name.includes('search')) return `Procurando no ${integrationName}…`;
  if (name.includes('get')) return `Lendo no ${integrationName}…`;
  return `Preparando ação no ${integrationName}…`;
}

/**
 * Ferramentas das integrações para os agentes. O agente recebe as de cada
 * integração ligada que estiver em `Agent.tools` (ex.: ["jira"]). Leitura roda
 * na hora; o que muda algo fora do chat vira um pedido de aprovação.
 */
@Injectable()
export class AgentToolsService {
  private readonly logger = new Logger(AgentToolsService.name);

  constructor(
    private readonly integrations: IntegrationsService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly triggers: AgentTriggersService,
  ) {}

  /**
   * `memory` (com agentId) acrescenta as ferramentas de memória do próprio
   * agente: guardar e esquecer fatos que valem para as próximas conversas.
   */
  async toolbox(
    tenantId: string,
    agentTools: unknown,
    memory?: { agentId: string; messageId: string | null; channelId: string | null },
  ): Promise<Toolbox> {
    const allowed = new Set(Array.isArray(agentTools) ? agentTools.map(String) : []);
    const tools = new Map<string, BoundTool>();
    if (memory) {
      for (const tool of this.memoryTools(tenantId, memory.agentId, memory.messageId, memory.channelId)) {
        tools.set(tool.name, { integration: 'memory', integrationName: 'memória', tool, config: null });
      }
    }
    if (allowed.size) {
      for (const { plugin, config } of await this.integrations.active(tenantId)) {
        if (!allowed.has(plugin.key)) continue;
        for (const tool of plugin.tools ?? []) {
          if (tool.enabled && !tool.enabled(config)) continue;
          tools.set(tool.name, { integration: plugin.key, integrationName: plugin.name, tool, config });
        }
      }
    }
    const specs: ToolSpec[] = [...tools.values()].map(({ tool }) => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.requiresApproval ? `${tool.description} (vai para aprovação; não acontece na hora)` : tool.description,
        parameters: tool.parameters,
      },
    }));
    return { specs, tools };
  }

  /** Ferramentas da memória do agente (sem aprovação: só afetam o próprio agente, e a tela mostra tudo). */
  private memoryTools(tenantId: string, agentId: string, messageId: string | null, channelId: string | null): AgentTool<unknown>[] {
    return [
      {
        name: 'memory_save',
        description: `Guarda algo curto para lembrar nas próximas conversas. Dois tipos: "fato" vale sempre (preferências, regras, decisões; ex.: "o Pedro prefere planos com no máximo 6 passos"); "evento" é o que aconteceu (ex.: "a NOW-861 foi para STG em 28/11") e sai da memória em ${EVENT_TTL_DAYS} dias. Não guarde segredos nem o que já está no Jira.`,
        requiresApproval: false,
        parameters: {
          type: 'object',
          properties: {
            content: { type: 'string', description: `Em uma frase (até ${MEMORY_MAX_CHARS} caracteres)` },
            kind: { type: 'string', enum: ['fato', 'evento'], description: 'fato = vale sempre; evento = o que aconteceu (vence em 30 dias)' },
          },
          required: ['content', 'kind'],
        },
        run: async (_cfg, args) => {
          const content = typeof args.content === 'string' ? args.content.trim().slice(0, MEMORY_MAX_CHARS) : '';
          if (content.length < 3) return { error: 'Fato vazio' };
          const kind = args.kind === 'evento' ? 'EVENT' : 'FACT';
          // Evento vencido não volta mais ao prompt: abre espaço antes de contar.
          await this.prisma.agentMemory.deleteMany({ where: { tenantId, agentId, expiresAt: { lt: new Date() } } });
          const count = await this.prisma.agentMemory.count({ where: { tenantId, agentId } });
          if (count >= MAX_MEMORIES) return { error: `Memória cheia (${MAX_MEMORIES}). Peça para alguém apagar o que não vale mais.` };
          const refs = await this.taskRefs(tenantId, content);
          // O canal fica junto: memória de conversa privada só volta nela (e para quem está nela).
          const m = await this.prisma.agentMemory.create({
            data: {
              tenantId,
              agentId,
              content,
              messageId,
              channelId,
              kind,
              expiresAt: kind === 'EVENT' ? eventExpiry() : null,
              ...(refs.length && { refs }),
            },
            select: { id: true },
          });
          return { saved: true, id: m.id, kind: kind === 'EVENT' ? 'evento' : 'fato' };
        },
      },
      {
        name: 'memory_forget',
        description: 'Apaga um fato da sua memória pelo id (quando ficou errado ou não vale mais).',
        requiresApproval: false,
        parameters: { type: 'object', properties: { id: { type: 'string', description: 'Id do fato' } }, required: ['id'] },
        run: async (_cfg, args) => {
          const id = typeof args.id === 'string' ? args.id : '';
          // Só o que este canal enxerga, menos o que um admin escreveu na tela (channelId vazio): esse só admin apaga.
          const { count } = await this.prisma.agentMemory.deleteMany({
            where: { id, tenantId, agentId, OR: [...(channelId ? [{ channelId }] : []), { channel: { kind: 'PUBLIC' as const } }] },
          });
          if (count) return { forgotten: true };
          const typed = await this.prisma.agentMemory.count({ where: { id, tenantId, agentId, channelId: null } });
          return typed
            ? { error: 'Essa anotação foi escrita por uma pessoa na tela e só um admin apaga. Se ela está errada, diga isso na resposta.' }
            : { error: 'Fato não encontrado' };
        },
      },
    ];
  }

  /** Status de hoje das tarefas citadas no texto (para saber depois se o fato ficou desatualizado). */
  async taskRefs(tenantId: string, content: string): Promise<MemoryRef[]> {
    const keys = taskKeys(content).slice(0, MAX_REFS_PER_MEMORY);
    if (!keys.length) return [];
    const statuses = await this.currentStatuses(tenantId, keys);
    return keys.flatMap((key) => (statuses.has(key) ? [{ key, status: statuses.get(key)! }] : []));
  }

  /**
   * Memórias que citam tarefas cujo status mudou desde que foram guardadas: id → nota
   * para o prompt (ex.: "NOW-861 agora está Concluído"). Sem integração de tarefas ou com
   * erro, não marca nada.
   */
  async staleNotes(tenantId: string, memories: { id: string; refs: unknown }[]) {
    const notes = new Map<string, string>();
    const withRefs = memories.flatMap((m) => {
      const refs = Array.isArray(m.refs) ? (m.refs as MemoryRef[]).filter((r) => r?.key && r?.status) : [];
      return refs.length ? [{ id: m.id, refs }] : [];
    });
    const keys = [...new Set(withRefs.flatMap((m) => m.refs.map((r) => r.key)))].slice(0, MAX_REFS_CHECKED);
    if (!keys.length) return notes;
    const current = await this.currentStatuses(tenantId, keys);
    for (const m of withRefs) {
      const changed = m.refs.filter((r) => current.has(r.key) && current.get(r.key) !== r.status);
      if (changed.length) notes.set(m.id, changed.map((r) => `${r.key} agora está ${current.get(r.key)}`).join('; '));
    }
    return notes;
  }

  private async currentStatuses(tenantId: string, keys: string[]) {
    const statuses = new Map<string, string>();
    try {
      const source = await this.integrations.activeWithTasks(tenantId);
      if (!source?.plugin.tasks) return statuses;
      const tasks = await Promise.all(keys.map((key) => source.plugin.tasks!.get(source.config, key).catch(() => null)));
      tasks.forEach((t, i) => t && statuses.set(keys[i], t.status));
    } catch (e) {
      this.logger.warn(`não consegui conferir o status das tarefas: ${(e as Error).message}`);
    }
    return statuses;
  }

  /** Executa uma chamada do modelo e devolve o texto que volta para ele. */
  async execute(
    box: Toolbox,
    call: ToolCall,
    ctx: { tenantId: string; runId: string; messageId: string; channelId: string; requestedForId: string | null },
  ): Promise<string> {
    const bound = box.tools.get(call.name);
    if (!bound) return JSON.stringify({ error: `Ferramenta ${call.name} não existe` });
    let args: Record<string, unknown>;
    try {
      args = call.arguments ? (JSON.parse(call.arguments) as Record<string, unknown>) : {};
    } catch {
      return JSON.stringify({ error: 'Argumentos não são JSON válido' });
    }

    if (bound.tool.requiresApproval) {
      // A prévia também valida os argumentos: erro volta para o modelo, sem criar aprovação.
      let preview: string | null = null;
      try {
        preview = bound.tool.preview?.(bound.config, args) ?? null;
      } catch (e) {
        return JSON.stringify({ error: (e as Error).message });
      }
      const approval = await this.prisma.toolApproval.create({
        data: {
          tenantId: ctx.tenantId,
          messageId: ctx.messageId,
          agentRunId: ctx.runId,
          integration: bound.integration,
          tool: call.name,
          summary: bound.tool.describe?.(args) ?? call.name,
          preview,
          args: args as Prisma.InputJsonValue,
          requestedForId: ctx.requestedForId,
        },
      });
      return JSON.stringify({
        status: 'pending_approval',
        approvalId: approval.id,
        note: 'Ainda NÃO foi feito. Aparece um botão "Aprovar" na sua mensagem; diga que está aguardando aprovação.',
      });
    }

    try {
      const result = await bound.tool.run(bound.config, args);
      return JSON.stringify(result).slice(0, RESULT_MAX_CHARS);
    } catch (e) {
      this.logger.warn(`ferramenta ${call.name} falhou: ${(e as Error).message}`);
      return JSON.stringify({ error: (e as Error).message });
    }
  }

  /**
   * Aprovar ou recusar uma ação pendente. Pode decidir quem começou a conversa
   * com o agente ou um admin da empresa.
   */
  async decide(
    approvalId: string,
    approve: boolean,
    who: { tenantId: string; userId: string; role: MemberRole },
  ) {
    const approval = await this.prisma.toolApproval.findFirst({
      where: { id: approvalId, tenantId: who.tenantId },
      include: { message: { select: { channelId: true } } },
    });
    if (!approval) throw new NotFoundException('Pedido não encontrado');
    const member = await this.prisma.channelMember.count({ where: { channelId: approval.message.channelId, userId: who.userId } });
    const channel = await this.prisma.channel.findUnique({ where: { id: approval.message.channelId }, select: { kind: true } });
    if (!member && channel?.kind !== 'PUBLIC') throw new NotFoundException('Pedido não encontrado');
    if (approval.requestedForId !== who.userId && !ADMIN_ROLES.includes(who.role)) {
      throw new ForbiddenException('Só quem chamou o agente ou um admin pode decidir');
    }

    // Trava: só um clique decide, mesmo com dois cliques ao mesmo tempo.
    const { count } = await this.prisma.toolApproval.updateMany({
      where: { id: approvalId, status: 'PENDING' },
      data: { status: approve ? 'APPROVED' : 'REJECTED', decidedById: who.userId, decidedAt: new Date() },
    });
    if (count === 0) return this.emit(approval.messageId);
    if (!approve) {
      const dto = await this.emit(approval.messageId);
      await this.afterDecision(approval.messageId, approval.agentRunId, dto);
      return dto;
    }

    const box = await this.toolbox(who.tenantId, [approval.integration]);
    const bound = box.tools.get(approval.tool);
    try {
      if (!bound) throw new Error('A integração foi desligada');
      const result = await bound.tool.run(bound.config, approval.args as Record<string, unknown>);
      await this.prisma.toolApproval.update({ where: { id: approvalId }, data: { result: result as Prisma.InputJsonValue } });
    } catch (e) {
      await this.prisma.toolApproval.update({
        where: { id: approvalId },
        data: { status: 'FAILED', error: (e as Error).message.slice(0, 500) },
      });
    }
    const dto = await this.emit(approval.messageId);
    await this.afterDecision(approval.messageId, approval.agentRunId, dto);
    return dto;
  }

  /**
   * Quando todas as ações da mensagem foram decididas:
   * - se todas deram certo, entram os agentes chamados nela (recusa ou falha param a cadeia);
   * - se alguma foi aprovada (deu certo ou não), o próprio agente volta para contar o resultado.
   *   Tudo recusado: a pessoa já disse não, ele não volta.
   */
  private async afterDecision(messageId: string, agentRunId: string, dto: Awaited<ReturnType<AgentToolsService['emit']>>) {
    const all = await this.prisma.toolApproval.findMany({ where: { messageId }, select: { status: true } });
    if (all.some((a) => a.status === 'PENDING')) return;
    const run = await this.prisma.agentRun.findUnique({
      where: { id: agentRunId },
      select: {
        tenantId: true,
        agentId: true,
        chainId: true,
        depth: true,
        triggeredById: true,
        channelId: true,
        agent: { select: { canMentionAgents: true } },
      },
    });
    if (!run) return;
    const channel = await this.prisma.channel.findUnique({ where: { id: run.channelId }, select: { id: true, kind: true, archivedAt: true } });
    if (!channel || channel.archivedAt) return;
    // Primeiro os chamados: a continuação do agente já sabe que eles entraram e não os chama de novo.
    if (run.agent.canMentionAgents && all.every((a) => a.status === 'APPROVED')) await this.triggers.fromAgent(run, channel, dto);
    if (all.some((a) => a.status !== 'REJECTED')) await this.triggers.followUp(run, channel, { id: messageId, parentId: dto.parentId });
  }

  private async emit(messageId: string) {
    const message = await this.prisma.message.findUniqueOrThrow({ where: { id: messageId }, include: messageInclude });
    const dto = toMessageDto(message);
    this.realtime.emitToChannel(message.channelId, 'message.updated', dto);
    return dto;
  }
}
