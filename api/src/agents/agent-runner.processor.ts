import { TRACE_RESULT_CHARS, type RunTrace, type TraceInput } from './evals/eval-trace.js';
import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { INTERRUPTED, JobQueues, ORPHAN_AFTER_MS, type Job } from '../jobs/job-queues.js';
import { Prisma } from '../generated/prisma/client.js';
import { LlmClient, type ChatChunk, type ChatMessage, type ChatUsage, type ToolCall } from '../llm/llm-client.js';
import { LlmConfigService } from '../llm/llm-config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AGENT_LIMITS, approvalSelect, buildPrompt, linkMentions, withApprovals, type Directory, type HistoryMessage } from './agent-context.js';
import { AgentMessagesService } from './agent-messages.service.js';
import { loadDirectory } from './agent-directory.js';
import { ConversationSummaryService, MAIN_SCOPE } from './conversation-summary.service.js';
import { HOOK_PREFIX } from './automation/hooks.js';
import { activityLabel, AgentToolsService } from './agent-tools.service.js';
import { AGENT_QUEUE, AgentTriggersService, type AgentJob } from './agent-triggers.service.js';

const DELTA_EVERY_MS = 100;

const CANCEL_POLL_MS = 500;
/** Rodadas de ferramenta por resposta (ex.: procurar, depois ler uma issue). */
export const MAX_TOOL_ROUNDS = 6;
/** Rodadas extras quando a resposta é cortada pelo max_tokens. */
export const MAX_CONTINUATIONS = 2;
export const CONTINUE_PROMPT = 'Sua resposta foi cortada pelo limite de tamanho. Continue exatamente de onde parou, sem repetir o que já escreveu.';
export const FINAL_NUDGE =
  'Você já usou todas as consultas que cabem nesta resposta. Responda agora com o que já tem e diga o que ficou faltando, sem chamar mais ferramentas.';
/** Entre o texto de uma rodada e o da seguinte. */
export const SEPARATOR = '\n\n';
/** Execução que ainda não terminou. */
const OPEN = { status: { in: ['QUEUED', 'RUNNING'] } } satisfies Prisma.AgentRunWhereInput;

/** Executa uma resposta de agente: contexto → OpenRouter em streaming → mensagem no canal. */
@Injectable()
export class AgentRunnerProcessor implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(AgentRunnerProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmClient,
    private readonly llmConfig: LlmConfigService,
    private readonly messages: AgentMessagesService,
    private readonly triggers: AgentTriggersService,
    private readonly tools: AgentToolsService,
    private readonly summaries: ConversationSummaryService,
    private readonly jobs: JobQueues,
  ) {}

  onModuleInit() {
    this.jobs.work<AgentJob>(AGENT_QUEUE, 4, (job) => this.process(job));
  }

  /**
   * Ao subir (ou ao importar um banco), encerra o que ficou aberto e não tem mais trabalho na fila. O que ainda tem
   * não é tocado: ou está rodando em outra instância, ou a fila entrega de novo (ver `process`).
   */
  async closeInterrupted() {
    const old = { createdAt: { lt: new Date(Date.now() - ORPHAN_AFTER_MS) } };
    const open = await this.prisma.agentRun.findMany({ where: { ...OPEN, ...old }, select: { id: true, messageId: true } });
    for (const run of open) if (!(await this.jobs.has(AGENT_QUEUE, run.id))) await this.interrupt(run);
    // Mensagem sem execução aberta que a represente (a API caiu antes de ligar uma à outra).
    await this.prisma.message.updateMany({
      where: { status: 'STREAMING', ...old, id: { notIn: open.flatMap((r) => r.messageId ?? []) } },
      data: { status: 'ERROR' },
    });
  }

  onApplicationBootstrap() {
    return this.closeInterrupted();
  }

  private async interrupt(run: { id: string; messageId: string | null }) {
    const answered = run.messageId ? await this.messages.interrupt(run.messageId) : false;
    await this.prisma.agentRun.updateMany({
      where: { id: run.id, ...OPEN },
      data: { finishedAt: new Date(), ...(answered ? { status: 'DONE' } : { status: 'ERROR', error: INTERRUPTED }) },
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
    // Já rodando e entregue de novo: a API caiu no meio. Não recomeça, para não repetir custo nem ações.
    if (run?.status === 'RUNNING') return this.interrupt(run);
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
        'Não há chave do OpenRouter configurada. Um admin pode colocar a chave em **Configurações → OpenRouter**.',
      );
      await finishRun({ status: 'ERROR', error: 'Sem chave do OpenRouter' });
      return;
    }
    if (llm.budgetUsd !== null && llm.spentUsd >= llm.budgetUsd) {
      await this.messages.notice(
        { ...place, parentId },
        `O orçamento mensal de agentes desta empresa (US$ ${llm.budgetUsd.toFixed(2)}) acabou. Um admin pode aumentá-lo em **Configurações → OpenRouter**.`,
      );
      await finishRun({ status: 'ERROR', error: 'Orçamento mensal atingido' });
      return;
    }

    // Acionado pela própria mensagem: as ações que ele pediu foram decididas (AgentToolsService.decide).
    const followUp = trigger.authorType === 'AGENT' && trigger.agentId === run.agentId;
    // Conversa = o canal ou a thread: cada uma tem seu resumo do que saiu da janela.
    const scope = trigger.parentId ?? MAIN_SCOPE;
    const window = await this.history(channel.id, trigger);
    const directory = await this.directory(run.tenantId);
    // Só o que pode ser dito aqui: memórias deste canal, de canais públicos e as adicionadas na tela.
    const memories = await this.prisma.agentMemory.findMany({
      where: {
        tenantId: run.tenantId,
        agentId: run.agentId,
        OR: [{ channelId: null }, { channelId: channel.id }, { channel: { kind: 'PUBLIC' } }],
        AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }], // evento vencido sai
      },
      select: { id: true, content: true, createdAt: true, kind: true, refs: true },
      orderBy: [{ kind: 'asc' }, { createdAt: 'desc' }], // fatos (valem sempre) antes dos eventos
      take: AGENT_LIMITS.memories,
    });
    // Tarefa citada que mudou de status desde que o agente guardou: vai marcada.
    const stale = await this.tools.staleNotes(run.tenantId, memories);
    // O que muda de uma conversa para outra; vai gravado na execução para virar caso de avaliação.
    const input: TraceInput = {
      where: await this.describePlace(channel, trigger.parentId, run.triggeredById, directory),
      history: window.messages,
      summary: await this.summaries.current(channel.id, scope),
      memories: memories.map(({ refs: _refs, ...m }) => ({ ...m, stale: stale.get(m.id) ?? null })),
      followUp,
    };
    const trace: RunTrace = { input, toolCalls: [] };
    const prompt = buildPrompt({ agent: run.agent, tenantName: run.tenant.name, companyContext: llm.agentContext, directory, ...input });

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
            const result = await this.tools.execute(box, call, toolCtx);
            trace.toolCalls.push({ name: call.name, arguments: call.arguments, result: result.slice(0, TRACE_RESULT_CHARS) });
            conversation.push({ role: 'tool', tool_call_id: call.id, content: result });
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
    await finishRun({ status: 'DONE', ...usageData, trace: trace as unknown as Prisma.InputJsonValue });

    // Tem conversa antes da janela: atualiza o resumo dela (em segundo plano, com o modelo padrão).
    if (window.olderBefore) {
      await this.summaries
        .schedule({ tenantId: run.tenantId, channelId: channel.id, scope, beforeAt: window.olderBefore.toISOString(), runId: run.id })
        .catch((e: Error) => this.logger.warn(`não agendei o resumo de ${channel.id}: ${e.message}`));
    }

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

  /**
   * Últimas mensagens do canal (ou da thread) até a que acionou o agente. `olderBefore`:
   * se há mensagens antes da janela, a data da primeira dela (o resumo cobre o que vem antes).
   */
  private async history(
    channelId: string,
    trigger: { id: string; parentId: string | null; createdAt: Date },
  ): Promise<{ messages: HistoryMessage[]; olderBefore: Date | null }> {
    const where: Prisma.MessageWhereInput = {
      deletedAt: null,
      status: 'DONE',
      createdAt: { lte: trigger.createdAt },
      ...(trigger.parentId ? { parentId: trigger.parentId } : { channelId, parentId: null }),
    };
    const rows = await this.prisma.message.findMany({
      where,
      select: { authorType: true, userId: true, agentId: true, content: true, createdAt: true, approvals: { select: approvalSelect } },
      orderBy: { createdAt: 'desc' },
      take: AGENT_LIMITS.historyMessages + 1,
    });
    const hasOlder = rows.length > AGENT_LIMITS.historyMessages;
    if (hasOlder) rows.pop();
    rows.reverse();
    const olderBefore = hasOlder ? rows[0].createdAt : null;
    if (trigger.parentId) {
      const parent = await this.prisma.message.findUnique({
        where: { id: trigger.parentId },
        select: { authorType: true, userId: true, agentId: true, content: true, deletedAt: true, approvals: { select: approvalSelect } },
      });
      if (parent && !parent.deletedAt) rows.unshift({ ...parent, createdAt: new Date(0) });
    }
    return {
      messages: rows.map(({ approvals, createdAt: _at, deletedAt: _del, ...m }: (typeof rows)[number] & { deletedAt?: Date | null }) => ({
        ...m,
        content: withApprovals(m.content, approvals),
      })),
      olderBefore,
    };
  }

  private directory(tenantId: string): Promise<Directory> {
    return loadDirectory(this.prisma, tenantId);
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
    return `${thread}no canal #${channel.name}`;
  }
}
