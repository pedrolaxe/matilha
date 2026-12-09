import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { Prisma } from '../generated/prisma/client.js';
import { LlmClient, type ChatChunk, type ChatMessage, type ChatUsage, type ToolCall } from '../llm/llm-client.js';
import { LlmConfigService } from '../llm/llm-config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AGENT_LIMITS, buildPrompt, linkMentions, type Directory, type HistoryMessage } from './agent-context.js';
import { AgentMessagesService } from './agent-messages.service.js';
import { HOOK_PREFIX } from './automation/hooks.js';
import { activityLabel, AgentToolsService } from './agent-tools.service.js';
import { AGENT_QUEUE, AgentTriggersService, type AgentJob } from './agent-triggers.service.js';

const DELTA_EVERY_MS = 100;

const approvalSelect = { summary: true, status: true, result: true, error: true } as const;
const APPROVAL_LABEL = { PENDING: 'esperando aprovação', APPROVED: 'aprovada', REJECTED: 'recusada', FAILED: 'falhou' } as const;

/** O que aconteceu com as ações da mensagem, para quem lê o histórico (ex.: a chave da issue criada). */
export function withApprovals(
  content: string,
  approvals: { summary: string; status: keyof typeof APPROVAL_LABEL; result: unknown; error: string | null }[],
) {
  if (!approvals.length) return content;
  const lines = approvals.map((a) => {
    const outcome = a.error ? ` (erro: ${a.error.slice(0, 200)})` : a.result ? ` → ${JSON.stringify(a.result).slice(0, 300)}` : '';
    return `[Ação ${APPROVAL_LABEL[a.status]}: ${a.summary}${outcome}]`;
  });
  return `${content}\n\n${lines.join('\n')}`.trim();
}
const CANCEL_POLL_MS = 500;
/** Rodadas de ferramenta por resposta (ex.: procurar, depois ler uma issue). */
const MAX_TOOL_ROUNDS = 6;
/** Fatos da memória do agente que entram no prompt (os mais novos). */
const MEMORIES_IN_PROMPT = 40;
/** Rodadas extras quando a resposta é cortada pelo max_tokens. */
const MAX_CONTINUATIONS = 2;
const CONTINUE_PROMPT = 'Sua resposta foi cortada pelo limite de tamanho. Continue exatamente de onde parou, sem repetir o que já escreveu.';
const FINAL_NUDGE =
  'Você já usou todas as consultas que cabem nesta resposta. Responda agora com o que já tem e diga o que ficou faltando, sem chamar mais ferramentas.';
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

    // Acionado pela própria mensagem: as ações que ele pediu foram decididas (AgentToolsService.decide).
    const followUp = trigger.authorType === 'AGENT' && trigger.agentId === run.agentId;
    const directory = await this.directory(run.tenantId);
    // Só o que pode ser dito aqui: memórias deste canal, de canais públicos e as adicionadas na tela.
    const memories = await this.prisma.agentMemory.findMany({
      where: {
        tenantId: run.tenantId,
        agentId: run.agentId,
        OR: [{ channelId: null }, { channelId: channel.id }, { channel: { kind: 'PUBLIC' } }],
      },
      select: { id: true, content: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: MEMORIES_IN_PROMPT,
    });
    const prompt = buildPrompt({
      agent: run.agent,
      tenantName: run.tenant.name,
      companyContext: llm.agentContext,
      memories,
      where: await this.describePlace(channel, trigger.parentId, run.triggeredById, directory),
      directory,
      history: await this.history(channel.id, trigger),
      followUp,
    });

    const model = run.agent.model || llm.defaultModel;
    const message = await this.messages.start({ ...place, parentId });
    await this.prisma.agentRun.update({ where: { id: run.id }, data: { status: 'RUNNING', messageId: message.id, model } });

    // Evento de fora não grava nem apaga memória (nem os agentes chamados por ele).
    const memory = (await this.startedByWebhook(run.chainId)) ? undefined : { agentId: run.agentId, messageId: message.id, channelId: channel.id };
    const box = await this.tools.toolbox(run.tenantId, run.agent.tools, memory);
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
    const usage: Required<ChatUsage> = { promptTokens: 0, completionTokens: 0, costUsd: 0, cachedTokens: 0 };
    let lastEmit = 0;
    let failure: string | undefined;
    let approvals = 0;
    const conversation: ChatMessage[] = [...prompt];
    let toolRounds = 0;
    let continuations = 0;
    let usedTools = false;
    let nudged = false;
    let truncated = false;
    let lastRoundText = '';
    let glue = SEPARATOR;
    try {
      // Rodadas: o modelo pode pedir ferramentas (até MAX_TOOL_ROUNDS); depois disso não recebe mais
      // nenhuma e precisa responder. Resposta cortada pelo max_tokens ganha até MAX_CONTINUATIONS
      // rodadas de "continue de onde parou".
      while (!cancelled) {
        const offerTools = box.specs.length > 0 && toolRounds < MAX_TOOL_ROUNDS;
        if (!offerTools && usedTools && !nudged) {
          // Sem isso, alguns modelos devolvem vazio quando as ferramentas somem no meio da conversa.
          conversation.push({ role: 'user', content: FINAL_NUDGE });
          nudged = true;
        }
        const first = toolRounds === 0 && continuations === 0;
        let roundText = '';
        let calls: ToolCall[] = [];
        let finish: string | null = null;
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
        if (offerTools && first) stream = this.withoutToolsOnRejection(stream, box, conversation, llm.apiKey, model, run.agent, abort.signal);
        for await (const chunk of stream) {
          if (chunk.type === 'usage') {
            usage.promptTokens += chunk.usage.promptTokens;
            usage.completionTokens += chunk.usage.completionTokens;
            usage.costUsd += chunk.usage.costUsd;
            usage.cachedTokens += chunk.usage.cachedTokens ?? 0;
          } else if (chunk.type === 'tool_calls') {
            calls = chunk.calls;
          } else if (chunk.type === 'finish') {
            finish = chunk.reason;
          } else {
            if (!roundText && text) text += glue;
            roundText += chunk.text;
            text += chunk.text;
            if (Date.now() - lastEmit >= DELTA_EVERY_MS) {
              lastEmit = Date.now();
              this.messages.delta(message, text);
            }
          }
        }
        glue = SEPARATOR;
        lastRoundText = roundText;

        if (calls.length > 0 && offerTools) {
          toolRounds++;
          usedTools = true;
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
          continue;
        }

        // Cortada no max_tokens: pede para continuar, emendando o texto sem separador.
        if (finish === 'length' && continuations < MAX_CONTINUATIONS) {
          continuations++;
          conversation.push({ role: 'assistant', content: roundText }, { role: 'user', content: CONTINUE_PROMPT });
          glue = '';
          continue;
        }
        truncated = finish === 'length';
        break;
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
      cachedTokens: usage.cachedTokens,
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
    // Resposta que não terminou fica marcada, em vez de parecer que o agente sumiu no meio da frase.
    let ending = '';
    if (truncated) {
      ending = `_(a resposta passou do limite de ${run.agent.maxTokens} tokens deste agente e foi cortada: aumente o "Máx. de tokens" na edição do agente ou peça para continuar)_`;
    } else if (usedTools && text.trim() && !lastRoundText.trim() && !approvals) {
      ending = '_(não consegui fechar a resposta depois das consultas: peça para continuar)_';
    }
    const body = ending && text.trim() ? `${text.trimEnd()}\n\n${ending}` : text.trim() || ending;
    const linked = linkMentions(body || fallback, directory);
    // Quem não pode chamar outros agentes também não os aciona por acidente.
    const mentions = run.agent.canMentionAgents ? linked.mentions : linked.mentions.filter((m) => m.type === 'user');
    const dto = await this.messages.finish(handle, linked.content, 'DONE', mentions);
    await finishRun({ status: 'DONE', ...usageData });

    // Com ação esperando aprovação, os agentes chamados só entram depois que ela der certo
    // (AgentToolsService.decide), e já veem o resultado (ex.: a chave da tarefa criada).
    if (run.agent.canMentionAgents && !approvals) {
      // Na continuação, quem a mensagem anterior já acionou não entra de novo.
      const skip = followUp
        ? (await this.prisma.agentRun.findMany({ where: { triggerMessageId: trigger.id }, select: { agentId: true } })).map((r) => r.agentId)
        : [];
      await this.triggers.fromAgent(run, { id: channel.id, kind: channel.kind }, dto, skip);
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

  /** A cadeia começou num webhook? (a primeira mensagem é de sistema, com a marca dele) */
  private async startedByWebhook(chainId: string) {
    const first = await this.prisma.agentRun.findFirst({ where: { chainId, depth: 0 }, select: { triggerMessageId: true } });
    if (!first) return false;
    const message = await this.prisma.message.findUnique({ where: { id: first.triggerMessageId }, select: { authorType: true, content: true } });
    return message?.authorType === 'SYSTEM' && message.content.startsWith(HOOK_PREFIX);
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
      select: { authorType: true, userId: true, agentId: true, content: true, approvals: { select: approvalSelect } },
      orderBy: { createdAt: 'desc' },
      take: AGENT_LIMITS.historyMessages,
    });
    rows.reverse();
    if (trigger.parentId) {
      const parent = await this.prisma.message.findUnique({
        where: { id: trigger.parentId },
        select: { authorType: true, userId: true, agentId: true, content: true, deletedAt: true, approvals: { select: approvalSelect } },
      });
      if (parent && !parent.deletedAt) rows.unshift(parent);
    }
    return rows.map(({ approvals, ...m }) => ({ ...m, content: withApprovals(m.content, approvals) }));
  }

  private async directory(tenantId: string): Promise<Directory> {
    const [members, agents] = await Promise.all([
      this.prisma.membership.findMany({
        where: { tenantId, status: { in: ['ACTIVE', 'DISABLED'] } },
        select: { status: true, role: true, title: true, user: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'asc' }, // ordem fixa: o começo do prompt fica igual e o cache do provedor vale
      }),
      this.prisma.agent.findMany({
        where: { tenantId },
        select: { id: true, name: true, slug: true, description: true, isActive: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const active = members.filter((m) => m.status === 'ACTIVE');
    const former = members.filter((m) => m.status === 'DISABLED');
    return {
      users: new Map(active.map((m) => [m.user.id, { name: m.user.name, role: m.title ?? ROLE_LABEL[m.role] }])),
      agents: new Map(agents.map((a) => [a.id, a])),
      former: new Map(former.map((m) => [m.user.id, { name: m.user.name }])),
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
