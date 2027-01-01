import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job, JobQueues } from '../jobs/job-queues.js';
import type { ChatChunk, ChatRequest, LlmClient } from '../llm/llm-client.js';
import type { LlmConfigService } from '../llm/llm-config.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { Directory } from './agent-context.js';
import type { AgentMessagesService } from './agent-messages.service.js';
import { AgentRunnerProcessor } from './agent-runner.processor.js';
import type { AgentJob, AgentTriggersService } from './agent-triggers.service.js';
import type { AgentToolsService, Toolbox } from './agent-tools.service.js';
import type { ConversationSummaryService } from './conversation-summary.service.js';

// Runner com tudo falso em volta: o que importa é a decisão de cada caso.
const AGENT = '00000000-0000-4000-8000-00000000000a';
const OTHER = '00000000-0000-4000-8000-00000000000b';
const USER = '00000000-0000-4000-8000-0000000000aa';

type Round = ChatChunk[] | Error;

/** LLM que responde cada chamada com a próxima rodada da lista (a última se repete). */
class ScriptedLlm {
  readonly requests: ChatRequest[] = [];
  constructor(private readonly rounds: Round[]) {}
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push({ ...req, tools: req.tools ? [...req.tools] : undefined });
    const round = this.rounds[Math.min(this.requests.length - 1, this.rounds.length - 1)];
    if (round instanceof Error) throw round;
    for (const chunk of round) yield await Promise.resolve(chunk);
  }
}

const text = (t: string): ChatChunk => ({ type: 'delta', text: t });
const usage = (cost: number): ChatChunk => ({ type: 'usage', usage: { promptTokens: 10, completionTokens: 5, costUsd: cost, cachedTokens: 4 } });
const toolCall = (name: string): ChatChunk => ({ type: 'tool_calls', calls: [{ id: `call-${name}`, name, arguments: '{}' }] });

describe('AgentRunnerProcessor', () => {
  let agent: Record<string, unknown>;
  let runUpdates: Record<string, unknown>[];
  let messages: {
    notice: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    delta: ReturnType<typeof vi.fn>;
    finish: ReturnType<typeof vi.fn>;
  };
  let triggers: { isCancelled: ReturnType<typeof vi.fn>; fromAgent: ReturnType<typeof vi.fn> };
  let llmConfig: { resolve: ReturnType<typeof vi.fn> };
  let toolbox: Toolbox;
  let tools: { toolbox: ReturnType<typeof vi.fn>; execute: ReturnType<typeof vi.fn>; staleNotes: ReturnType<typeof vi.fn> };
  let summaries: { current: ReturnType<typeof vi.fn>; schedule: ReturnType<typeof vi.fn> };
  let window: { messages: unknown[]; olderBefore: Date | null };

  function runner(llm: ScriptedLlm, trigger: Record<string, unknown> = { id: 'trigger', parentId: null, deletedAt: null }) {
    const prisma = {
      agentMemory: { findMany: vi.fn().mockResolvedValue([]) },
      agentRun: {
        findFirst: vi.fn().mockResolvedValue({ triggerMessageId: 'trigger' }),
        findMany: vi.fn().mockResolvedValue([{ agentId: OTHER }]),
        findUnique: vi.fn().mockResolvedValue({
          id: 'run1',
          status: 'QUEUED',
          tenantId: 't1',
          agentId: AGENT,
          channelId: 'c1',
          chainId: 'chain',
          depth: 0,
          triggeredById: USER,
          triggerMessageId: 'trigger',
          agent,
          tenant: { name: 'Studio', status: 'ACTIVE' },
        }),
        update: vi.fn(({ data }: { data: Record<string, unknown> }) => {
          runUpdates.push(data);
          return Promise.resolve({});
        }),
      },
      message: { findUnique: vi.fn().mockResolvedValue(trigger) },
      channel: { findUnique: vi.fn().mockResolvedValue({ id: 'c1', kind: 'PUBLIC', name: 'general', archivedAt: null }) },
    };
    const r = new AgentRunnerProcessor(
      prisma as unknown as PrismaService,
      llm as unknown as LlmClient,
      llmConfig as unknown as LlmConfigService,
      messages as unknown as AgentMessagesService,
      triggers as unknown as AgentTriggersService,
      tools as unknown as AgentToolsService,
      summaries as unknown as ConversationSummaryService,
      { work: vi.fn() } as unknown as JobQueues,
    );
    const directory: Directory = {
      users: new Map([[USER, { name: 'Ana Souza' }]]),
      agents: new Map([
        [AGENT, { name: 'PO IA', slug: 'po-ia', description: null, isActive: true }],
        [OTHER, { name: 'QA IA', slug: 'qa-ia', description: null, isActive: true }],
      ]),
    };
    const internals = r as unknown as Record<string, unknown>;
    internals.directory = vi.fn().mockResolvedValue(directory);
    internals.history = vi.fn().mockResolvedValue(window);
    internals.describePlace = vi.fn().mockResolvedValue('no canal #general');
    return r;
  }

  const job = { data: { runId: 'run1' } } as Job<AgentJob>;
  const finalStatus = () => runUpdates.at(-1);

  beforeEach(() => {
    summaries = { current: vi.fn().mockResolvedValue(null), schedule: vi.fn().mockResolvedValue(undefined) };
    window = { messages: [], olderBefore: null };
    agent = {
      id: AGENT,
      slug: 'po-ia',
      name: 'PO IA',
      isActive: true,
      model: 'deepseek/x',
      temperature: 0.4,
      maxTokens: 800,
      systemPrompt: 'Você é o PO.',
      canMentionAgents: true,
      tools: ['jira'],
    };
    runUpdates = [];
    messages = {
      notice: vi.fn(),
      start: vi.fn().mockResolvedValue({ id: 'reply' }),
      delta: vi.fn(),
      finish: vi.fn((_handle: unknown, content: string, status: string, mentions: unknown[] = []) =>
        Promise.resolve({ id: 'reply', content, status, mentions }),
      ),
    };
    triggers = { isCancelled: vi.fn().mockResolvedValue(false), fromAgent: vi.fn() };
    llmConfig = {
      resolve: vi.fn().mockResolvedValue({ apiKey: 'sk-test', defaultModel: 'deepseek/x', budgetUsd: null, spentUsd: 0 }),
    };
    toolbox = {
      specs: [{ type: 'function', function: { name: 'jira_search', description: 'buscar', parameters: {} } }],
      tools: new Map([['jira_search', { integration: 'jira', integrationName: 'Jira', tool: { requiresApproval: false } }]]) as Toolbox['tools'],
    };
    tools = {
      toolbox: vi.fn().mockResolvedValue(toolbox),
      execute: vi.fn().mockResolvedValue('{"issues":[]}'),
      staleNotes: vi.fn().mockResolvedValue(new Map()),
    };
  });

  it('sem chave do OpenRouter: avisa no chat e não chama o modelo', async () => {
    llmConfig.resolve.mockResolvedValue({ apiKey: null, defaultModel: 'x', budgetUsd: null, spentUsd: 0 });
    const llm = new ScriptedLlm([[text('oi')]]);
    await runner(llm).process(job);
    expect(llm.requests).toHaveLength(0);
    expect(messages.notice).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('chave do OpenRouter'));
    expect(finalStatus()).toMatchObject({ status: 'ERROR' });
  });

  it('orçamento do mês acabou: avisa e não chama o modelo', async () => {
    llmConfig.resolve.mockResolvedValue({ apiKey: 'sk', defaultModel: 'x', budgetUsd: 5, spentUsd: 5.01 });
    const llm = new ScriptedLlm([[text('oi')]]);
    await runner(llm).process(job);
    expect(llm.requests).toHaveLength(0);
    expect(messages.notice).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('orçamento mensal'));
  });

  it('cadeia já parada: cancela sem escrever nada', async () => {
    triggers.isCancelled.mockResolvedValue(true);
    const llm = new ScriptedLlm([[text('oi')]]);
    await runner(llm).process(job);
    expect(messages.start).not.toHaveBeenCalled();
    expect(finalStatus()).toMatchObject({ status: 'CANCELLED' });
  });

  it('responde, soma o custo e aciona o agente mencionado na resposta', async () => {
    const llm = new ScriptedLlm([[text('Pronto. @qa-ia, '), text('pode testar?'), usage(0.002)]]);
    await runner(llm).process(job);
    const [, content, status, mentions] = messages.finish.mock.calls[0] as [unknown, string, string, unknown[]];
    expect(status).toBe('DONE');
    expect(content).toContain(`<@agent:${OTHER}>`);
    expect(mentions).toEqual([{ type: 'agent', id: OTHER }]);
    expect(finalStatus()).toMatchObject({ status: 'DONE', promptTokens: 10, completionTokens: 5, cachedTokens: 4 });
    expect(triggers.fromAgent).toHaveBeenCalledTimes(1);
  });

  it('pediu ação com aprovação e chamou outro agente: segura a chamada até aprovarem', async () => {
    toolbox.tools.set('jira_create_issue', { integration: 'jira', integrationName: 'Jira', tool: { requiresApproval: true } } as never);
    const llm = new ScriptedLlm([[toolCall('jira_create_issue')], [text('Criando a tarefa. @qa-ia, escreva os testes.')]]);
    await runner(llm).process(job);
    const mentions = messages.finish.mock.calls[0][3] as unknown[];
    expect(mentions).toEqual([{ type: 'agent', id: OTHER }]); // o chip aparece
    expect(triggers.fromAgent).not.toHaveBeenCalled(); // mas só entra depois da aprovação
  });

  it('ações decididas: o agente volta pela própria mensagem e não chama de novo quem já entrou', async () => {
    const own = { id: 'trigger', parentId: null, deletedAt: null, authorType: 'AGENT', agentId: AGENT };
    const llm = new ScriptedLlm([[text('Criei a NOW-99. @qa-ia já está nos testes.')]]);
    await runner(llm, own).process(job);
    expect(llm.requests[0].messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringContaining('foram decididas') });
    expect(triggers.fromAgent).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), [OTHER]);
  });

  it('conversa maior que a janela: resumo vai no prompt e o runner pede um resumo novo', async () => {
    summaries.current.mockResolvedValue('- Combinaram subir a NOW-861 para STG na sexta');
    window = { messages: [], olderBefore: new Date('2026-12-01T10:00:00Z') };
    const llm = new ScriptedLlm([[text('ok')]]);
    await runner(llm).process(job);
    expect(llm.requests[0].messages[0].content).toContain('Combinaram subir a NOW-861');
    expect(summaries.schedule).toHaveBeenCalledWith({
      tenantId: 't1',
      channelId: 'c1',
      scope: 'main',
      beforeAt: '2026-12-01T10:00:00.000Z',
      runId: 'run1',
    });
  });

  it('conversa que cabe na janela: não pede resumo', async () => {
    await runner(new ScriptedLlm([[text('ok')]])).process(job);
    expect(summaries.schedule).not.toHaveBeenCalled();
  });

  it('agente sem permissão de chamar outros não aciona ninguém', async () => {
    agent.canMentionAgents = false;
    const llm = new ScriptedLlm([[text('@qa-ia e @Ana Souza, olhem isso')]]);
    await runner(llm).process(job);
    const mentions = messages.finish.mock.calls[0][3] as unknown[];
    expect(mentions).toEqual([{ type: 'user', id: USER }]);
    expect(triggers.fromAgent).not.toHaveBeenCalled();
  });

  it('modelo pedindo ferramenta para sempre: para depois de 6 rodadas, avisa que acabaram e responde sem ferramentas', async () => {
    const llm = new ScriptedLlm([[toolCall('jira_search')]]);
    await runner(llm).process(job);
    expect(tools.execute).toHaveBeenCalledTimes(6);
    expect(llm.requests).toHaveLength(7);
    const last = llm.requests.at(-1)!;
    expect(last.tools).toBeUndefined();
    expect(last.messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringContaining('Responda agora com o que já tem') });
    expect(messages.finish.mock.calls[0][2]).toBe('DONE');
  });

  it('resposta cortada no max_tokens: pede para continuar e emenda o texto sem separador', async () => {
    const llm = new ScriptedLlm([
      [text('Pedro Laxe (board'), { type: 'finish', reason: 'length' }],
      [text(' NOW): 4 tarefas.'), { type: 'finish', reason: 'stop' }],
    ]);
    await runner(llm).process(job);
    expect(llm.requests).toHaveLength(2);
    expect(llm.requests[1].messages.slice(-2)).toEqual([
      { role: 'assistant', content: 'Pedro Laxe (board' },
      { role: 'user', content: expect.stringContaining('Continue exatamente de onde parou') },
    ]);
    expect(messages.finish.mock.calls[0][1]).toBe('Pedro Laxe (board NOW): 4 tarefas.');
  });

  it('cortada de novo depois das continuações: termina com o aviso do limite', async () => {
    const llm = new ScriptedLlm([[text('parte'), { type: 'finish', reason: 'length' }]]);
    await runner(llm).process(job);
    expect(llm.requests).toHaveLength(3); // a original e duas continuações
    const content = messages.finish.mock.calls[0][1] as string;
    expect(content.startsWith('parteparteparte')).toBe(true);
    expect(content).toContain('passou do limite de');
  });

  it('consultou e voltou sem texto no fim: avisa em vez de parecer que sumiu', async () => {
    const llm = new ScriptedLlm([[text('Vou fechar a contagem.'), toolCall('jira_search')], []]);
    await runner(llm).process(job);
    expect(messages.finish.mock.calls[0][1]).toBe(
      'Vou fechar a contagem.\n\n_(não consegui fechar a resposta depois das consultas: peça para continuar)_',
    );
  });

  it('resultado da ferramenta volta para o modelo na rodada seguinte', async () => {
    const llm = new ScriptedLlm([[toolCall('jira_search')], [text('Não há issues abertas.')]]);
    await runner(llm).process(job);
    const second = llm.requests[1].messages;
    expect(second.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'call-jira_search', content: '{"issues":[]}' });
    expect(messages.finish.mock.calls[0][1]).toBe('Não há issues abertas.');
  });

  it('modelo que não aceita ferramentas: refaz a rodada sem elas', async () => {
    const llm = new ScriptedLlm([new Error('No endpoints found that support tool use'), [text('Respondo sem Jira.')]]);
    await runner(llm).process(job);
    expect(llm.requests).toHaveLength(2);
    expect(llm.requests[1].tools).toBeUndefined();
    expect(messages.finish.mock.calls[0][1]).toBe('Respondo sem Jira.');
  });

  it('erro do provedor no meio: guarda o que já tinha e marca como erro', async () => {
    agent.tools = [];
    toolbox.specs = [];
    const llm = new ScriptedLlm([new Error('429 rate limited')]);
    await runner(llm).process(job);
    const [, content, status] = messages.finish.mock.calls[0] as [unknown, string, string];
    expect(status).toBe('ERROR');
    expect(content).toContain('429 rate limited');
    expect(finalStatus()).toMatchObject({ status: 'ERROR' });
    expect(triggers.fromAgent).not.toHaveBeenCalled();
  });
});
