import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { INTERRUPTED, JobQueues, ORPHAN_AFTER_MS, type Job } from '../../jobs/job-queues.js';
import { Prisma } from '../../generated/prisma/client.js';
import { LlmClient, type ChatMessage, type ToolCall } from '../../llm/llm-client.js';
import { LlmConfigService } from '../../llm/llm-config.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantContext } from '../../tenancy/tenant-context.js';
import { TenantPrisma } from '../../tenancy/tenant-prisma.service.js';
import { buildPrompt } from '../agent-context.js';
import { loadDirectory } from '../agent-directory.js';
import { CONTINUE_PROMPT, FINAL_NUDGE, MAX_CONTINUATIONS, MAX_TOOL_ROUNDS, SEPARATOR } from '../agent-runner.processor.js';
import { AgentToolsService } from '../agent-tools.service.js';
import { casePassed, recordedAnswer, runChecks, type EvalCheck, type ReplayCall, type ReplayOutcome } from './eval-checks.js';
import { JUDGE_MAX_TOKENS, judgeCheck, judgePrompt, parseVerdict, type JudgeVerdict } from './eval-judge.js';
import { readInput, type RunTrace, type TraceToolCall } from './eval-trace.js';

export const EVAL_QUEUE = 'agent-evals';
/** Casos por agente (cada rodada repete todos). */
export const MAX_EVAL_CASES = 50;
/** Tempo máximo de cada caso (todas as rodadas do modelo). */
const CASE_TIMEOUT_MS = 180_000;
/** Tempo máximo do juiz em cada caso. */
const JUDGE_TIMEOUT_MS = 90_000;

export type HumanVerdict = 'agree' | 'disagree';

export interface EvalJob {
  runId: string;
}

export interface EvalCaseResult {
  caseId: string;
  name: string;
  passed: boolean;
  answer: string;
  calls: ReplayCall[];
  checks: EvalCheck[];
  costUsd: number;
  /** O que o juiz achou (só quando a empresa tem modelo de juiz). */
  judge?: JudgeVerdict;
  /** Se um admin concorda com o juiz neste caso: é o que calibra o juiz. */
  human?: HumanVerdict;
}

const caseSelect = {
  id: true,
  name: true,
  sourceRunId: true,
  reference: true,
  mustInclude: true,
  mustNotInclude: true,
  rubric: true,
  toolCalls: true,
  createdAt: true,
} satisfies Prisma.EvalCaseSelect;

const runSelect = {
  id: true,
  status: true,
  version: true,
  config: true,
  total: true,
  done: true,
  passed: true,
  costUsd: true,
  error: true,
  createdAt: true,
  finishedAt: true,
} satisfies Prisma.EvalRunSelect;

/** O que define o comportamento do agente: rodadas com o mesmo hash avaliaram a mesma versão. */
function agentConfig(agent: { model: string | null; temperature: number; maxTokens: number; tools: unknown; systemPrompt: string }, defaultModel: string) {
  const config = {
    model: agent.model || defaultModel,
    temperature: agent.temperature,
    maxTokens: agent.maxTokens,
    tools: agent.tools,
    systemPrompt: agent.systemPrompt,
  };
  return { config, version: createHash('sha256').update(JSON.stringify(config)).digest('hex').slice(0, 8) };
}

/** Pedido que gerou a resposta, sem os tokens de menção: vira o nome do caso. */
function caseName(trigger: string | undefined) {
  const text = (trigger ?? '')
    .replace(/<@(agent|user):[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, 80) : 'Caso de avaliação';
}

/**
 * Avaliação dos agentes: casos tirados de respostas reais (com o que as ferramentas
 * devolveram naquela hora) e rodadas que repetem todos com a configuração atual do
 * agente, sem tocar nas integrações. O custo entra no orçamento da empresa.
 */
@Injectable()
export class EvalsService {
  constructor(
    private readonly db: TenantPrisma,
    private readonly tenant: TenantContext,
    private readonly llmConfig: LlmConfigService,
    private readonly jobs: JobQueues,
  ) {}

  async saveCase(messageId: string, name?: string) {
    const { tenantId, userId } = this.tenant.require();
    // Só resposta de canal que a pessoa lê (público ou do qual é membro): o caso copia a conversa.
    const visible = await this.db.client.message.findFirst({
      where: { id: messageId, channel: { archivedAt: null, ...this.visibleChannel() } },
      select: { channelId: true },
    });
    const run = visible
      ? await this.db.client.agentRun.findFirst({
          where: { messageId, status: 'DONE' },
          select: { id: true, agentId: true, trace: true, triggerMessageId: true },
        })
      : null;
    if (!visible || !run) throw new NotFoundException('Esta mensagem não é uma resposta terminada de agente.');
    if (!run.trace) {
      throw new BadRequestException('Esta resposta é de antes da gravação das execuções. Peça de novo ao agente e salve a resposta nova.');
    }
    const count = await this.db.client.evalCase.count({ where: { agentId: run.agentId } });
    if (count >= MAX_EVAL_CASES) throw new BadRequestException(`Este agente já tem ${MAX_EVAL_CASES} casos; apague algum antes.`);
    const [message, trigger] = await Promise.all([
      this.db.client.message.findFirst({ where: { id: messageId }, select: { content: true } }),
      this.db.client.message.findFirst({ where: { id: run.triggerMessageId }, select: { content: true } }),
    ]);
    const trace = run.trace as unknown as RunTrace;
    return this.db.client.evalCase.create({
      data: {
        tenantId,
        agentId: run.agentId,
        name: name?.trim() || caseName(trigger?.content),
        sourceRunId: run.id,
        channelId: visible.channelId,
        input: trace.input as unknown as Prisma.InputJsonValue,
        toolCalls: trace.toolCalls as unknown as Prisma.InputJsonValue,
        reference: message?.content ?? '',
        createdById: userId,
      },
      select: caseSelect,
    });
  }

  async listCases(agentId: string) {
    await this.agent(agentId);
    const cases = await this.db.client.evalCase.findMany({
      where: { agentId, channel: this.visibleChannel() },
      select: caseSelect,
      orderBy: { createdAt: 'asc' },
    });
    // Para a tela, só os nomes das consultas gravadas (os resultados podem ser grandes).
    return cases.map(({ toolCalls, ...c }) => ({ ...c, tools: (toolCalls as unknown as TraceToolCall[]).map((t) => t.name) }));
  }

  async updateCase(id: string, input: { name?: string; mustInclude?: string[]; mustNotInclude?: string[]; rubric?: string | null }) {
    await this.caseOrThrow(id);
    const { toolCalls: _t, ...updated } = await this.db.client.evalCase.update({ where: { id }, data: input, select: caseSelect });
    return updated;
  }

  async deleteCase(id: string) {
    await this.caseOrThrow(id);
    await this.db.client.evalCase.delete({ where: { id } });
  }

  async startRun(agentId: string) {
    const { tenantId, userId } = this.tenant.require();
    const agent = await this.agent(agentId);
    const total = await this.db.client.evalCase.count({ where: { agentId } });
    if (!total) throw new BadRequestException('Este agente ainda não tem casos. Salve respostas dele como caso pelo menu da mensagem.');
    const busy = await this.db.client.evalRun.count({ where: { agentId, status: { in: ['QUEUED', 'RUNNING'] } } });
    if (busy) throw new ConflictException('Já há uma avaliação deste agente rodando.');
    const llm = await this.llmConfig.resolve(tenantId);
    if (!llm.apiKey) throw new BadRequestException('Não há chave do OpenRouter configurada.');
    if (llm.budgetUsd !== null && llm.spentUsd >= llm.budgetUsd) throw new BadRequestException('O orçamento mensal de agentes desta empresa acabou.');
    const { config, version } = agentConfig(agent, llm.defaultModel);
    const run = await this.db.client.evalRun.create({
      // O juiz não muda a versão (ela é do agente), mas fica registrado na rodada.
      data: { tenantId, agentId, config: { ...config, judgeModel: llm.judgeModel } as Prisma.InputJsonValue, version, total, createdById: userId },
      select: runSelect,
    });
    await this.jobs.add<EvalJob>(EVAL_QUEUE, run.id, { runId: run.id });
    return run;
  }

  async listRuns(agentId: string) {
    await this.agent(agentId);
    const [runs, visible] = await Promise.all([
      this.db.client.evalRun.findMany({ where: { agentId }, select: { ...runSelect, results: true }, orderBy: { createdAt: 'desc' }, take: 20 }),
      this.visibleCases(agentId),
    ]);
    // Quanto o juiz bate com as marcações dos admins (só casos que a pessoa vê).
    let agree = 0;
    let disagree = 0;
    const list = runs.map(({ results, ...run }) => {
      for (const r of results as unknown as EvalCaseResult[]) {
        if (!visible.has(r.caseId)) continue;
        if (r.human === 'agree') agree++;
        else if (r.human === 'disagree') disagree++;
      }
      return run;
    });
    return { runs: list, judgeAgreement: { agree, disagree } };
  }

  /** Admin diz se concorda com o juiz num caso da rodada (null tira a marcação). */
  async markJudge(runId: string, caseId: string, human: HumanVerdict | null) {
    const run = await this.db.client.evalRun.findFirst({ where: { id: runId }, select: { status: true, agentId: true, results: true } });
    if (!run) throw new NotFoundException('Avaliação não encontrada');
    if (run.status !== 'DONE') throw new ConflictException('Marque depois que a avaliação terminar.');
    const visible = await this.visibleCases(run.agentId);
    const results = run.results as unknown as EvalCaseResult[];
    const target = results.find((r) => r.caseId === caseId);
    if (!target || !visible.has(caseId)) throw new NotFoundException('Caso não encontrado nesta avaliação');
    if (!target.judge) throw new BadRequestException('Este caso não passou pelo juiz.');
    if (human) target.human = human;
    else delete target.human;
    await this.db.client.evalRun.update({ where: { id: runId }, data: { results: results as unknown as Prisma.InputJsonValue } });
    return { caseId, human };
  }

  private async visibleCases(agentId: string) {
    const rows = await this.db.client.evalCase.findMany({ where: { agentId, channel: this.visibleChannel() }, select: { id: true } });
    return new Set(rows.map((c) => c.id));
  }

  /** A rodada com os resultados e, para comparar, o que cada caso deu na rodada terminada anterior. */
  async getRun(id: string) {
    const run = await this.db.client.evalRun.findFirst({ where: { id }, select: { ...runSelect, agentId: true, results: true } });
    if (!run) throw new NotFoundException('Avaliação não encontrada');
    const previous = await this.db.client.evalRun.findFirst({
      where: { agentId: run.agentId, status: 'DONE', createdAt: { lt: run.createdAt } },
      select: { id: true, version: true, results: true },
      orderBy: { createdAt: 'desc' },
    });
    // Resultado traz a resposta do agente: só os dos casos que a pessoa vê (caso de canal privado ou DM fica de fora).
    const visible = await this.visibleCases(run.agentId);
    const shown = (results: unknown) => (results as EvalCaseResult[]).filter((r) => visible.has(r.caseId));
    return {
      ...run,
      results: shown(run.results),
      previous: previous && {
        id: previous.id,
        version: previous.version,
        passed: Object.fromEntries(shown(previous.results).map((r) => [r.caseId, r.passed])),
      },
    };
  }

  /** Canal público ou do qual a pessoa é membro. */
  private visibleChannel() {
    const { userId } = this.tenant.require();
    return { OR: [{ kind: 'PUBLIC' as const }, { members: { some: { userId } } }] };
  }

  private async agent(id: string) {
    const agent = await this.db.client.agent.findFirst({
      where: { id },
      select: { id: true, model: true, temperature: true, maxTokens: true, tools: true, systemPrompt: true },
    });
    if (!agent) throw new NotFoundException('Agente não encontrado');
    return agent;
  }

  private async caseOrThrow(id: string) {
    const c = await this.db.client.evalCase.findFirst({ where: { id, channel: this.visibleChannel() }, select: { id: true } });
    if (!c) throw new NotFoundException('Caso não encontrado');
  }
}

/** Roda uma avaliação: repete cada caso com a configuração atual do agente e confere. */
@Injectable()
export class EvalRunnerProcessor implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(EvalRunnerProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmClient,
    private readonly llmConfig: LlmConfigService,
    private readonly tools: AgentToolsService,
    private readonly jobs: JobQueues,
  ) {}

  onModuleInit() {
    this.jobs.work<EvalJob>(EVAL_QUEUE, 1, (job) => this.process(job));
  }

  /** Rodada aberta sem trabalho na fila ficaria para sempre "rodando" e impediria a próxima do agente. */
  async closeInterrupted() {
    const open = await this.prisma.evalRun.findMany({
      where: { status: { in: ['QUEUED', 'RUNNING'] }, createdAt: { lt: new Date(Date.now() - ORPHAN_AFTER_MS) } },
      select: { id: true },
    });
    for (const { id } of open) if (!(await this.jobs.has(EVAL_QUEUE, id))) await this.interrupt(id);
  }

  onApplicationBootstrap() {
    return this.closeInterrupted();
  }

  private async interrupt(id: string) {
    await this.prisma.evalRun.updateMany({
      where: { id, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'ERROR', error: INTERRUPTED, finishedAt: new Date() },
    });
  }

  async process(job: Job<EvalJob>) {
    const run = await this.prisma.evalRun.findUnique({ where: { id: job.data.runId }, include: { agent: true, tenant: { select: { name: true } } } });
    // Entregue de novo: a API caiu no meio da rodada.
    if (run?.status === 'RUNNING') return this.interrupt(run.id);
    if (!run || run.status !== 'QUEUED') return;
    try {
      await this.evaluate(run);
    } catch (e) {
      this.logger.warn(`avaliação ${run.id} falhou: ${(e as Error).message}`);
      await this.prisma.evalRun.update({ where: { id: run.id }, data: { status: 'ERROR', error: (e as Error).message.slice(0, 500), finishedAt: new Date() } });
    }
  }

  private async evaluate(run: Prisma.EvalRunGetPayload<{ include: { agent: true; tenant: { select: { name: true } } } }>) {
    const { tenantId, agent } = run;
    await this.prisma.evalRun.update({ where: { id: run.id }, data: { status: 'RUNNING' } });
    const cases = await this.prisma.evalCase.findMany({ where: { tenantId, agentId: agent.id }, orderBy: { createdAt: 'asc' } });
    const directory = await loadDirectory(this.prisma, tenantId);
    // Só as definições das ferramentas: nada é executado (as respostas vêm da gravação).
    const box = await this.tools.toolbox(tenantId, agent.tools, { agentId: agent.id, messageId: null, channelId: null });
    const results: EvalCaseResult[] = [];
    let costUsd = 0;

    for (const c of cases) {
      const llm = await this.llmConfig.resolve(tenantId);
      if (!llm.apiKey) throw new Error('Não há chave do OpenRouter configurada.');
      if (llm.budgetUsd !== null && llm.spentUsd >= llm.budgetUsd) throw new Error('O orçamento mensal acabou no meio da avaliação.');
      const spec = {
        input: readInput(c.input),
        toolCalls: c.toolCalls as unknown as TraceToolCall[],
        mustInclude: c.mustInclude,
        mustNotInclude: c.mustNotInclude,
      };
      const prompt = buildPrompt({ agent, tenantName: run.tenant.name, companyContext: llm.agentContext, directory, ...spec.input });
      const outcome = await this.replay(prompt, spec.toolCalls, box.specs, {
        apiKey: llm.apiKey,
        model: (run.config as { model: string }).model,
        temperature: agent.temperature,
        maxTokens: agent.maxTokens,
      });
      const checks = runChecks(spec, outcome);
      let caseCost = outcome.costUsd;
      let judge: JudgeVerdict | undefined;
      // O juiz só vê resposta que terminou: a que falhou antes já está reprovada pelas checagens.
      if (llm.judgeModel && outcome.answer.trim() && !outcome.error) {
        const j = await this.judge(llm.apiKey, llm.judgeModel, {
          input: spec.input,
          toolCalls: spec.toolCalls,
          reference: c.reference,
          answer: outcome.answer,
          rubric: c.rubric,
        });
        caseCost += j.costUsd;
        judge = j.verdict ?? undefined;
        checks.push(judgeCheck(j.verdict, j.error));
      }
      results.push({
        caseId: c.id,
        name: c.name,
        passed: casePassed(checks),
        answer: outcome.answer,
        calls: outcome.calls,
        checks,
        costUsd: caseCost,
        ...(judge && { judge }),
      });
      costUsd += caseCost;
      await this.prisma.evalRun.update({
        where: { id: run.id },
        data: {
          done: results.length,
          passed: results.filter((r) => r.passed).length,
          costUsd: new Prisma.Decimal(costUsd),
          results: results as unknown as Prisma.InputJsonValue,
        },
      });
    }
    await this.prisma.evalRun.update({ where: { id: run.id }, data: { status: 'DONE', finishedAt: new Date() } });
  }

  /** Uma chamada ao juiz, sem ferramentas e com raciocínio curto (há modelos que não aceitam desligar). */
  async judge(apiKey: string, model: string, spec: Parameters<typeof judgePrompt>[0]) {
    let text = '';
    let costUsd = 0;
    try {
      const request = { apiKey, model, messages: judgePrompt(spec), temperature: 0, maxTokens: JUDGE_MAX_TOKENS, reasoning: 'low' as const };
      for await (const chunk of this.llm.stream(request, AbortSignal.timeout(JUDGE_TIMEOUT_MS))) {
        if (chunk.type === 'usage') costUsd += chunk.usage.costUsd;
        else if (chunk.type === 'delta') text += chunk.text;
      }
    } catch (e) {
      return { verdict: null, error: (e as Error).message || 'Erro desconhecido', costUsd };
    }
    const verdict = parseVerdict(text, model, spec.rubric);
    // Sem o texto: o juiz pode repetir trechos da conversa (canal privado, DM).
    if (!verdict) this.logger.warn(`juiz ${model} respondeu fora do formato (${text.length} caracteres, ${text.includes('{') ? 'com' : 'sem'} JSON)`);
    return { verdict, error: verdict ? undefined : 'resposta fora do formato', costUsd };
  }

  /** O mesmo laço do runner (rodadas de ferramenta, aviso final, continuações), com as ferramentas gravadas. */
  async replay(
    prompt: ChatMessage[],
    recorded: TraceToolCall[],
    specs: Awaited<ReturnType<AgentToolsService['toolbox']>>['specs'],
    opts: { apiKey: string; model: string; temperature: number; maxTokens: number },
  ): Promise<ReplayOutcome & { costUsd: number }> {
    const conversation: ChatMessage[] = [...prompt];
    const calls: ReplayCall[] = [];
    const used = new Set<number>();
    let answer = '';
    let costUsd = 0;
    let toolRounds = 0;
    let continuations = 0;
    let usedTools = false;
    let nudged = false;
    let truncated = false;
    let glue = SEPARATOR;
    const signal = AbortSignal.timeout(CASE_TIMEOUT_MS);
    try {
      for (;;) {
        const offerTools = specs.length > 0 && toolRounds < MAX_TOOL_ROUNDS;
        if (!offerTools && usedTools && !nudged) {
          conversation.push({ role: 'user', content: FINAL_NUDGE });
          nudged = true;
        }
        let roundText = '';
        let roundCalls: ToolCall[] = [];
        let finish: string | null = null;
        for await (const chunk of this.llm.stream({ ...opts, messages: conversation, tools: offerTools ? specs : undefined }, signal)) {
          if (chunk.type === 'usage') costUsd += chunk.usage.costUsd;
          else if (chunk.type === 'tool_calls') roundCalls = chunk.calls;
          else if (chunk.type === 'finish') finish = chunk.reason;
          else {
            if (!roundText && answer) answer += glue;
            roundText += chunk.text;
            answer += chunk.text;
          }
        }
        glue = SEPARATOR;
        if (roundCalls.length > 0 && offerTools) {
          toolRounds++;
          usedTools = true;
          conversation.push({
            role: 'assistant',
            content: roundText,
            tool_calls: roundCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })),
          });
          for (const call of roundCalls) {
            const { result, match } = recordedAnswer(recorded, used, call.name, call.arguments);
            calls.push({ name: call.name, arguments: call.arguments, match });
            conversation.push({ role: 'tool', tool_call_id: call.id, content: result });
          }
          continue;
        }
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
      return { answer, calls, truncated, error: (e as Error).message || 'Erro desconhecido', costUsd };
    }
    return { answer, calls, truncated, costUsd };
  }
}
