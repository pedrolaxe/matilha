import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { Prisma } from '../generated/prisma/client.js';
import { LlmClient, type ChatChunk, type ChatMessage, type ChatUsage, type ToolCall } from '../llm/llm-client.js';
import { LlmConfigService } from '../llm/llm-config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AGENT_LIMITS, buildPrompt, linkMentions, type Directory, type HistoryMessage } from './agent-context.js';
import { AgentMessagesService } from './agent-messages.service.js';
import { activityLabel, AgentToolsService } from './agent-tools.service.js';
import { AGENT_QUEUE, AgentTriggersService, type AgentJob } from './agent-triggers.service.js';

const DELTA_EVERY_MS = 100;
const CANCEL_POLL_MS = 500;
/** Rodadas de ferramenta por resposta (ex.: procurar, depois ler uma issue). */
const MAX_TOOL_ROUNDS = 4;
/** Entre o texto de uma rodada e o da seguinte. */
const SEPARATOR = '\n\n';
/** Mensagem em STREAMING mais velha que isso ao subir a API ficou órfã de uma execução que caiu. */
const ORPHAN_AFTER_MS = 5 * 60 * 1000;

const ROLE_LABEL: Record<string, string> = {
  OWNER: 'dono',
  ADMIN: 'admin',
  TECH_LEAD: 'tech lead',
  PO: 'PO',
  DEV: 'dev',
  QA: 'QA',
};

/** Executa uma resposta de agente: contexto → OpenRouter em streaming → mensagem no canal. */
@Processor(AGENT_QUEUE, { concurrency: 4 })
export class AgentRunnerProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(AgentRunnerProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmClient,
    private readonly llmConfig: LlmConfigService,
    private readonly messages: AgentMessagesService,
    private readonly triggers: AgentTriggersService,
    private readonly tools: AgentToolsService,
  ) {
    super();
  }

  async onApplicationBootstrap() {
    const before = new Date(Date.now() - ORPHAN_AFTER_MS);
    await this.prisma.message.updateMany({
      where: { status: 'STREAMING', createdAt: { lt: before } },
      data: { status: 'ERROR' },
    });
    await this.prisma.agentRun.updateMany({
      where: { status: { in: ['QUEUED', 'RUNNING'] }, createdAt: { lt: before } },
      data: { status: 'ERROR', error: 'Interrompida (a API reiniciou)', finishedAt: new Date() },
    });
  }

  async process(job: Job<AgentJob>) {
    const run = await this.prisma.agentRun.findUnique({
      where: { id: job.data.runId },
      include: {
        agent: true,
        tenant: { select: { name: true, status: true } },
      },
    });
    if (!run || run.status !== 'QUEUED') return;

    const finishRun = (data: Prisma.AgentRunUpdateInput) =>
      this.prisma.agentRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), ...data } });

    const [trigger, channel] = await Promise.all([
      this.prisma.message.findUnique({ where: { id: run.triggerMessageId } }),
      this.prisma.channel.findUnique({ where: { id: run.channelId } }),
    ]);
    if (
      !trigger ||
      trigger.deletedAt ||
      !channel ||
      channel.archivedAt ||
      !run.agent.isActive ||
      run.tenant.status !== 'ACTIVE' ||
      (await this.triggers.isCancelled(run.chainId))
    ) {
      await finishRun({ status: 'CANCELLED' });
      return;
    }

    const place = { tenantId: run.tenantId, channelId: channel.id, channelKind: channel.kind, agentId: run.agentId };
    const parentId = trigger.parentId;
    const llm = await this.llmConfig.resolve(run.tenantId);

    if (!llm.apiKey) {
      await this.messages.notice(
        { ...place, parentId },
        'Não há chave do OpenRouter configurada. Um admin pode colocar a chave na página **Agentes** (engrenagem ao lado de “Agentes” na sidebar).',
      );
      await finishRun({ status: 'ERROR', error: 'Sem chave do OpenRouter' });
      return;
    }
    if (llm.budgetUsd !== null && llm.spentUsd >= llm.budgetUsd) {
      await this.messages.notice(
        { ...place, parentId },
        `O orçamento mensal de agentes desta empresa (US$ ${llm.budgetUsd.toFixed(2)}) acabou. Um admin pode aumentá-lo na página **Agentes** (engrenagem ao lado de “Agentes” na sidebar).`,
      );
      await finishRun({ status: 'ERROR', error: 'Orçamento mensal atingido' });
      return;
    }

    const directory = await this.directory(run.tenantId);
    const prompt = buildPrompt({
      agent: run.agent,
      tenantName: run.tenant.name,
      companyContext: llm.agentContext,
      where: await this.describePlace(channel, trigger.parentId, run.triggeredById, directory),
      directory,
      history: await this.history(channel.id, trigger),
    });

    const model = run.agent.model || llm.defaultModel;
    const message = await this.messages.start({ ...place, parentId });
    await this.prisma.agentRun.update({ where: { id: run.id }, data: { status: 'RUNNING', messageId: message.id, model } });

    const box = await this.tools.toolbox(run.tenantId, run.agent.tools);
    const toolCtx = {
      tenantId: run.tenantId,
      runId: run.id,
      messageId: message.id,
      channelId: channel.id,
      requestedForId: run.triggeredById,
    };

    const abort = new AbortController();
    let cancelled = false;
    const poll = setInterval(() => {
      void this.triggers.isCancelled(run.chainId).then((yes) => {
        if (yes && !cancelled) {
          cancelled = true;
          abort.abort();
        }
      });
    }, CANCEL_POLL_MS);

    let text = '';
    const usage: ChatUsage = { promptTokens: 0, completionTokens: 0, costUsd: 0 };
    let lastEmit = 0;
    let failure: string | undefined;
    let approvals = 0;
    const conversation: ChatMessage[] = [...prompt];
    try {
      // Rodadas: o modelo pode pedir ferramentas; na última não recebe mais nenhuma e precisa responder.
      for (let round = 0; round <= MAX_TOOL_ROUNDS && !cancelled; round++) {
        const offerTools = box.specs.length > 0 && round < MAX_TOOL_ROUNDS;
        let roundText = '';
        let calls: ToolCall[] = [];
        let stream = this.llm.stream(
          {
            apiKey: llm.apiKey,
            model,
            messages: conversation,
            temperature: run.agent.temperature,
            maxTokens: run.agent.maxTokens,
            tools: offerTools ? box.specs : undefined,
          },
          abort.signal,
        );
        if (offerTools && round === 0) stream = this.withoutToolsOnRejection(stream, box, conversation, llm.apiKey, model, run.agent, abort.signal);
        for await (const chunk of stream) {
          if (chunk.type === 'usage') {
            usage.promptTokens += chunk.usage.promptTokens;
            usage.completionTokens += chunk.usage.completionTokens;
            usage.costUsd += chunk.usage.costUsd;
          } else if (chunk.type === 'tool_calls') {
            calls = chunk.calls;
          } else {
            if (!roundText && text) text += SEPARATOR;
            roundText += chunk.text;
            text += chunk.text;
            if (Date.now() - lastEmit >= DELTA_EVERY_MS) {
              lastEmit = Date.now();
              this.messages.delta(message, text);
            }
          }
        }
        if (calls.length === 0 || !offerTools) break;

        conversation.push({
          role: 'assistant',
          content: roundText,
          tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })),
        });
        for (const call of calls) {
          const bound = box.tools.get(call.name);
          this.messages.delta(message, text, activityLabel(call.name, bound?.integrationName ?? 'sistema'));
          if (bound?.tool.requiresApproval) approvals++;
          conversation.push({ role: 'tool', tool_call_id: call.id, content: await this.tools.execute(box, call, toolCtx) });
        }
      }
    } catch (e) {
      if (!cancelled) failure = (e as Error).message || 'Erro desconhecido';
    } finally {
      clearInterval(poll);
    }

    const handle = { tenantId: run.tenantId, id: message.id, channelId: channel.id, channelKind: channel.kind };
    const usageData = {
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      costUsd: new Prisma.Decimal(usage.costUsd),
    };

    if (failure) {
      this.logger.warn(`agente @${run.agent.slug} falhou: ${failure}`);
      const body = text ? `${text}\n\n` : '';
      await this.messages.finish(handle, `${body}_Não consegui responder: ${failure}_`, 'ERROR');
      await finishRun({ status: 'ERROR', error: failure.slice(0, 500), ...usageData });
      return;
    }

    if (cancelled) {
      await this.messages.finish(handle, `${text}${text ? '\n\n' : ''}_(parado)_`, 'DONE');
      await finishRun({ status: 'CANCELLED', error: 'Parado por uma pessoa', ...usageData });
      return;
    }

    const fallback = approvals ? 'Preparei a ação abaixo. Ela só acontece depois que alguém aprovar.' : '_(resposta vazia)_';
    const linked = linkMentions(text.trim() || fallback, directory);
    // Quem não pode chamar outros agentes também não os aciona por acidente.
    const mentions = run.agent.canMentionAgents ? linked.mentions : linked.mentions.filter((m) => m.type === 'user');
    const dto = await this.messages.finish(handle, linked.content, 'DONE', mentions);
    await finishRun({ status: 'DONE', ...usageData });

    if (run.agent.canMentionAgents) {
      await this.triggers.fromAgent(run, { id: channel.id, kind: channel.kind }, dto);
    }
  }

  /**
   * Nem todo modelo aceita ferramentas: se o OpenRouter recusar por isso antes
   * de qualquer texto, refaz a rodada sem elas (e não oferece mais nesta resposta).
   */
  private async *withoutToolsOnRejection(
    stream: AsyncIterable<ChatChunk>,
    box: { specs: unknown[] },
    messages: ChatMessage[],
    apiKey: string,
    model: string,
    agent: { temperature: number; maxTokens: number },
    signal: AbortSignal,
  ): AsyncIterable<ChatChunk> {
    let started = false;
    try {
      for await (const chunk of stream) {
        started = true;
        yield chunk;
      }
    } catch (e) {
      if (started || !/tool/i.test((e as Error).message)) throw e;
      this.logger.warn(`modelo ${model} não aceita ferramentas; respondendo sem elas`);
      box.specs.length = 0;
      yield* this.llm.stream({ apiKey, model, messages, temperature: agent.temperature, maxTokens: agent.maxTokens }, signal);
    }
  }

  /** Últimas mensagens do canal (ou da thread) até a que acionou o agente. */
  private async history(
    channelId: string,
    trigger: { id: string; parentId: string | null; createdAt: Date },
  ): Promise<HistoryMessage[]> {
    const where: Prisma.MessageWhereInput = {
      deletedAt: null,
      status: 'DONE',
      createdAt: { lte: trigger.createdAt },
      ...(trigger.parentId ? { parentId: trigger.parentId } : { channelId, parentId: null }),
    };
    const rows = await this.prisma.message.findMany({
      where,
      select: { authorType: true, userId: true, agentId: true, content: true },
      orderBy: { createdAt: 'desc' },
      take: AGENT_LIMITS.historyMessages,
    });
    rows.reverse();
    if (trigger.parentId) {
      const parent = await this.prisma.message.findUnique({
        where: { id: trigger.parentId },
        select: { authorType: true, userId: true, agentId: true, content: true, deletedAt: true },
      });
      if (parent && !parent.deletedAt) rows.unshift(parent);
    }
    return rows;
  }

  private async directory(tenantId: string): Promise<Directory> {
    const [members, agents] = await Promise.all([
      this.prisma.membership.findMany({
        where: { tenantId, status: 'ACTIVE' },
        select: { role: true, title: true, user: { select: { id: true, name: true } } },
      }),
      this.prisma.agent.findMany({
        where: { tenantId },
        select: { id: true, name: true, slug: true, description: true, isActive: true },
      }),
    ]);
    return {
      users: new Map(members.map((m) => [m.user.id, { name: m.user.name, role: m.title ?? ROLE_LABEL[m.role] }])),
      agents: new Map(agents.map((a) => [a.id, a])),
    };
  }

  private async describePlace(
    channel: { kind: string; name: string | null; id: string },
    parentId: string | null,
    triggeredById: string | null,
    dir: Directory,
  ) {
    const thread = parentId ? 'numa thread ' : '';
    if (channel.kind === 'AGENT_DM') {
      const who = triggeredById ? dir.users.get(triggeredById)?.name : undefined;
      return `${thread}na conversa direta com ${who ?? 'uma pessoa da equipe'}; responda a toda mensagem dela`;
    }
    if (channel.kind === 'DM') return `${thread}numa conversa direta entre pessoas da equipe`;
    return `${thread}no canal #${channel.name}`;
  }
}
