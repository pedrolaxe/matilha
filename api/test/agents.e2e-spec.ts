import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { io, type Socket } from 'socket.io-client';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { AgentRunnerProcessor } from './../src/agents/agent-runner.processor.js';
import { AGENT_QUEUE } from './../src/agents/agent-triggers.service.js';
import { EVAL_QUEUE, EvalRunnerProcessor } from './../src/agents/evals/evals.service.js';
import { JobQueues } from './../src/jobs/job-queues.js';
import { LlmClient, type ChatChunk, type ChatRequest } from './../src/llm/llm-client.js';
import { LlmConfigService } from './../src/llm/llm-config.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Fase 3: agentes. O LLM é falso (responde conforme o @slug do agente no prompt),
// então nada vai para o OpenRouter. Usa o seed do Studio 1001 e apaga o que criou.
const TENANT = 'studio-1001';
const PASSWORD = process.env.SEED_ADMIN_PASSWORD!;

type Script = (req: ChatRequest) => string;
const scripts = new Map<string, Script>();
let slowMs = 0;

class FakeLlm extends LlmClient {
  readonly calls: ChatRequest[] = [];
  async *stream(req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatChunk> {
    this.calls.push(req);
    // O juiz das avaliações não tem @slug no prompt: vai pelo modelo.
    const slug = req.model.startsWith('judge/') ? 'judge' : (/\(@([a-z0-9-]+)\)/.exec(req.messages[0].content)?.[1] ?? '');
    const text = (scripts.get(slug) ?? (() => `Resposta de @${slug}`))(req);
    for (const word of text.split(/(?<= )/)) {
      if (slowMs) await sleep(slowMs, undefined, { signal });
      yield { type: 'delta', text: word };
    }
    yield { type: 'usage', usage: { promptTokens: 100, completionTokens: 20, costUsd: 0.0012 } };
  }
  listModels() {
    return Promise.resolve([{ id: 'fake/model', name: 'Fake', contextLength: 1000, promptPrice: 1, completionPrice: 2 }]);
  }
}

interface Msg {
  id: string;
  channelId: string;
  content: string;
  status: string;
  agent: { id: string; slug: string } | null;
}

describe('Agentes (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let baseUrl: string;
  const llm = new FakeLlm();
  const startedAt = new Date();
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const channels: string[] = [];
  const agents: string[] = [];
  const sockets: Socket[] = [];
  let savedConfig: Awaited<ReturnType<PrismaService['llmConfig']['findUnique']>>;

  const as = (who: string) => ({
    get: (path: string) => http.get(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT),
    post: (path: string, body?: object) =>
      http.post(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    patch: (path: string, body?: object) =>
      http.patch(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    put: (path: string, body?: object) =>
      http.put(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
  });

  function connect(who: string) {
    const socket = io(baseUrl, { auth: { token: tokens[who], tenant: TENANT }, transports: ['websocket'] });
    sockets.push(socket);
    return new Promise<Socket>((resolve, reject) => {
      socket.once('connect', () => setTimeout(() => resolve(socket), 150));
      socket.once('connect_error', reject);
    });
  }

  function next<T>(socket: Socket, event: string, match: (payload: T) => boolean = () => true, ms = 5000) {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout esperando ${event}`)), ms);
      const handler = (payload: T) => {
        if (!match(payload)) return;
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      };
      socket.on(event, handler);
    });
  }

  /** Espera a fila esvaziar para o canal (nenhuma execução na fila ou rodando). */
  async function settle(channelId: string) {
    for (let i = 0; i < 100; i++) {
      const busy = await prisma.agentRun.count({ where: { channelId, status: { in: ['QUEUED', 'RUNNING'] } } });
      if (busy === 0) return;
      await sleep(100);
    }
    throw new Error('execuções não terminaram');
  }

  async function privateChannel() {
    const res = await as('pedro')
      .post('/channels', { name: `e2e-ag-${Date.now().toString(36)}`, kind: 'PRIVATE' })
      .expect(201);
    channels.push(res.body.id);
    return res.body.id as string;
  }

  async function newAgent(slug: string, extra: object = {}) {
    const res = await as('pedro')
      .post('/agents', {
        name: `E2E ${slug}`,
        slug,
        color: '#a855f7',
        systemPrompt: 'Agente de teste do e2e.',
        model: 'fake/model',
        ...extra,
      })
      .expect(201);
    agents.push(res.body.id);
    return res.body.id as string;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LlmClient)
      .useValue(llm)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    baseUrl = `http://127.0.0.1:${((app.getHttpServer() as unknown as import('node:net').Server).address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    const emails = { pedro: process.env.SEED_ADMIN_EMAIL!, ana: 'ana.po@agent-central.local', bruno: 'bruno.dev@agent-central.local' };
    for (const [who, email] of Object.entries(emails)) {
      const res = await http.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
      tokens[who] = res.body.accessToken;
    }
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug: TENANT } });
    ids.tenant = tenant.id;
    savedConfig = await prisma.llmConfig.findUnique({ where: { tenantId: tenant.id } });
    const list = await as('pedro').get('/agents').expect(200);
    for (const a of list.body as { id: string; slug: string }[]) ids[a.slug] = a.id;
  });

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    scripts.clear();
    await prisma.evalRun.deleteMany({ where: { tenantId: ids.tenant, createdAt: { gte: startedAt } } });
    await prisma.evalCase.deleteMany({ where: { tenantId: ids.tenant, createdAt: { gte: startedAt } } });
    await prisma.agentRun.deleteMany({
      where: { tenantId: ids.tenant, createdAt: { gte: startedAt }, OR: [{ channelId: { in: channels } }, { agentId: { in: agents } }] },
    });
    await prisma.channel.deleteMany({ where: { id: { in: channels } } });
    await prisma.agent.deleteMany({ where: { id: { in: agents } } });
    await prisma.llmConfig.deleteMany({ where: { tenantId: ids.tenant } });
    if (savedConfig) await prisma.llmConfig.create({ data: savedConfig });
    await app.close();
  });

  it('configuração do OpenRouter: só admin troca, a chave nunca volta', async () => {
    await as('ana').put('/agents/settings', { apiKey: 'sk-or-e2e-0000000000' }).expect(403);
    const res = await as('pedro')
      .put('/agents/settings', { apiKey: 'sk-or-e2e-0000000000', monthlyBudgetUsd: null })
      .expect(200);
    expect(res.body).toMatchObject({ hasOwnKey: true, keySource: 'tenant' });
    expect(JSON.stringify(res.body)).not.toContain('sk-or');
    const row = await prisma.llmConfig.findUniqueOrThrow({ where: { tenantId: ids.tenant } });
    expect(row.openrouterKeyEnc).not.toContain('sk-or');

    // Contexto da empresa: só admin muda, todo mundo lê; vazio vira null.
    await as('ana').put('/agents/settings', { agentContext: 'não pode' }).expect(403);
    await as('pedro').put('/agents/settings', { agentContext: 'x'.repeat(20_001) }).expect(400);
    await as('pedro').put('/agents/settings', { agentContext: '   ' }).expect(200);
    expect((await as('ana').get('/agents/settings').expect(200)).body.agentContext).toBeNull();
    const context = '## Repos\n- Grupo E2E: repo-e2e (base main)';
    const ctx = await as('pedro').put('/agents/settings', { agentContext: context }).expect(200);
    expect(ctx.body.agentContext).toBe(context);
    expect(ctx.body.hasOwnKey).toBe(true); // mudar o contexto não mexe na chave

    const models = await as('ana').get('/agents/models').expect(200);
    expect(models.body[0].id).toBe('fake/model');
  });

  it('CRUD de agentes: admin cria e edita; slug repetido dá 409', async () => {
    await as('ana').post('/agents', { name: 'X', color: '#000000', systemPrompt: 'qualquer coisa', model: 'a/b' }).expect(403);
    const id = await newAgent('e2e-crud', { description: 'para testar' });
    await as('pedro')
      .post('/agents', { name: 'Outro', slug: 'e2e-crud', color: '#000000', systemPrompt: 'qualquer coisa', model: 'a/b' })
      .expect(409);
    const patched = await as('pedro').patch(`/agents/${id}`, { color: '#ef4444', isActive: false }).expect(200);
    expect(patched.body).toMatchObject({ color: '#ef4444', isActive: false });

    const visible = await as('ana').get('/agents').expect(200);
    expect(visible.body.some((a: { id: string }) => a.id === id)).toBe(false);
    const all = await as('pedro').get('/agents?all=1').expect(200);
    expect(all.body.some((a: { id: string }) => a.id === id)).toBe(true);
  });

  it('sugestões do que pedir: geradas pelo modelo com o contexto, em cache, e de novo com refresh', async () => {
    scripts.set(
      '',
      () => '```json\n["Resuma a [NOW-123] em critérios de aceite", "Quais histórias estão sem critério?", "Quebre o épico [NOW-2] em entregas"]\n```',
    );
    const before = llm.calls.length;
    const first = await as('pedro').get(`/agents/${ids['po-ia']}/suggestions?refresh=1`).expect(200);
    expect(first.body).toEqual({
      source: 'model',
      suggestions: ['Resuma a [NOW-123] em critérios de aceite', 'Quais histórias estão sem critério?', 'Quebre o épico [NOW-2] em entregas'],
    });
    expect(llm.calls.length).toBe(before + 1);
    expect(llm.calls.at(-1)!.messages[1].content).toContain('Contexto da empresa (trecho)');
    expect(llm.calls.at(-1)!.tools).toBeUndefined();

    await as('ana').get(`/agents/${ids['po-ia']}/suggestions`).expect(200); // do cache
    expect(llm.calls.length).toBe(before + 1);
    await as('ana').get(`/agents/${ids['po-ia']}/suggestions?refresh=1`).expect(200); // só admin gera de novo: a Ana lê o cache
    expect(llm.calls.length).toBe(before + 1);
    await as('pedro').get(`/agents/${ids['po-ia']}/suggestions?refresh=1`).expect(200);
    expect(llm.calls.length).toBe(before + 2);

    // Resposta que não é uma lista: cai nas sugestões fixas.
    scripts.set('', () => 'Desculpe, não entendi.');
    const fallback = await as('pedro').get(`/agents/${ids['po-ia']}/suggestions?refresh=1`).expect(200);
    expect(fallback.body.source).toBe('fallback');
    expect(fallback.body.suggestions.length).toBeGreaterThan(0);
    scripts.delete('');
  });

  it('@menção: o agente responde em streaming, com contexto, e registra uso', async () => {
    const channelId = await privateChannel();
    const socket = await connect('pedro');
    scripts.set('po-ia', () => 'Critérios de aceite: 1) login com SSO; 2) erro claro.');

    const created = next<Msg>(socket, 'message.created', (m) => m.channelId === channelId && m.agent?.slug === 'po-ia');
    const delta = next<{ id: string; content: string }>(socket, 'message.delta', (d) => d.content.length > 0);
    const done = next<Msg>(socket, 'message.updated', (m) => m.channelId === channelId && m.status === 'DONE' && !!m.agent);

    const trigger = await as('pedro')
      .post(`/channels/${channelId}/messages`, { content: `<@agent:${ids['po-ia']}> refina a história de login` })
      .expect(201);

    const first = await created;
    expect(first.status).toBe('STREAMING');
    expect((await delta).id).toBe(first.id);
    const final = await done;
    expect(final.id).toBe(first.id);
    expect(final.content).toBe('Critérios de aceite: 1) login com SSO; 2) erro claro.');

    const call = llm.calls.at(-1)!;
    expect(call.model).toBe((await prisma.agent.findUniqueOrThrow({ where: { id: ids['po-ia'] } })).model);
    expect(call.apiKey).toBe('sk-or-e2e-0000000000');
    // O contexto da empresa (salvo no teste anterior) abre o prompt, antes das instruções do agente.
    expect(call.messages[0].content).toMatch(/^# Contexto da empresa .+\n\n## Repos\n- Grupo E2E: repo-e2e \(base main\)\n/);
    expect(call.messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringMatching(/^Pedro Laxe (.+): @po-ia refina a história de login$/) });

    await settle(channelId);
    const run = await prisma.agentRun.findFirstOrThrow({ where: { triggerMessageId: trigger.body.id } });
    expect(run).toMatchObject({ status: 'DONE', depth: 0, messageId: first.id, promptTokens: 100, completionTokens: 20 });
    expect(Number(run.costUsd)).toBeCloseTo(0.0012);
  });

  it('uso: soma por agente e por dia de Brasília, bate com o orçamento e não vaza de outra empresa', async () => {
    const id = await newAgent('e2e-uso');
    const channelId = await privateChannel();
    const run = (createdAt: string, extra: object = {}) => ({
      tenantId: ids.tenant, agentId: id, channelId, triggerMessageId: randomUUID(), chainId: randomUUID(), model: 'fake/model',
      status: 'DONE' as const, promptTokens: 100, completionTokens: 20, cachedTokens: 50, costUsd: 0.5,
      createdAt: new Date(createdAt), finishedAt: new Date(new Date(createdAt).getTime() + 10_000), ...extra,
    });
    const other = await prisma.tenant.create({ data: { name: 'Outra', slug: `e2e-uso-${Date.now().toString(36)}` } });
    try {
      await prisma.agentRun.createMany({
        data: [
          run('2025-03-10T15:00:00Z'),
          run('2025-03-11T02:00:00Z', { finishedAt: new Date('2025-03-11T02:00:30Z') }), // ainda dia 10 em Brasília
          run('2025-04-01T02:59:00Z', { status: 'ERROR', promptTokens: 0, completionTokens: 0, cachedTokens: 0, costUsd: 0 }), // ainda março
          run('2025-04-01T03:00:00Z', { costUsd: 9 }), // já é abril
          run('2025-02-20T12:00:00Z', { promptTokens: 30, completionTokens: 0 }),
          run('2025-03-12T12:00:00Z', { tenantId: other.id, costUsd: 99 }),
        ],
      });
      await prisma.evalRun.create({ data: { tenantId: ids.tenant, agentId: id, status: 'DONE', config: {}, version: 'x', costUsd: 0.25, createdAt: new Date('2025-03-15T12:00:00Z') } });

      const res = await as('ana').get('/usage?month=2025-03').expect(200);
      expect(res.body).toMatchObject({ month: '2025-03', isCurrent: false, firstMonth: '2025-02', elapsed: 1, budgetUsd: null, previous: { tokens: 30, costUsd: 0.5 } });
      const mine = res.body.agents.find((a: { id: string }) => a.id === id);
      expect(mine).toMatchObject({ runs: 2, failed: 1, tokens: 240, cachedTokens: 100, costUsd: 1.25, evalCostUsd: 0.25, avgSeconds: 20 });
      expect(mine.days).toEqual([
        { day: '2025-03-10', runs: 2, tokens: 240, costUsd: 1 },
        { day: '2025-03-15', runs: 0, tokens: 0, costUsd: 0.25 },
        { day: '2025-03-31', runs: 0, tokens: 0, costUsd: 0 },
      ]);

      // Mês atual: a soma dos agentes é o gasto que conta no orçamento.
      const now = await as('pedro').get('/usage').expect(200);
      const settings = await as('pedro').get('/agents/settings').expect(200);
      const total = now.body.agents.reduce((sum: number, a: { costUsd: number }) => sum + a.costUsd, 0);
      expect(total).toBeCloseTo(settings.body.spentThisMonthUsd, 6);

      await as('ana').get('/usage?month=2999-01').expect(400);
      await as('ana').get('/usage?month=2025-13').expect(400);
      await http.get('/api/usage').set('x-tenant', TENANT).expect(401);
    } finally {
      await prisma.agentRun.deleteMany({ where: { agentId: id } });
      await prisma.evalRun.deleteMany({ where: { agentId: id } });
      await prisma.tenant.delete({ where: { id: other.id } });
    }
  });

  it('conversa maior que a janela: resume o que saiu dela e o resumo entra no prompt seguinte', async () => {
    const channelId = await privateChannel();
    for (let i = 0; i < 26; i++) {
      await as('pedro').post(`/channels/${channelId}/messages`, { content: `assunto ${i}` }).expect(201);
    }
    const trigger = await as('pedro').post(`/channels/${channelId}/messages`, { content: `<@agent:${ids['po-ia']}> e aí?` }).expect(201);

    // O job usa o modelo padrão e guarda o resumo do que ficou antes das últimas 20 mensagens.
    let summary = null;
    for (let i = 0; i < 50 && !summary; i++) {
      summary = await prisma.conversationSummary.findUnique({ where: { channelId_scope: { channelId, scope: 'main' } } });
      if (!summary) await sleep(100);
    }
    expect(summary).toMatchObject({ messageCount: 7 }); // assunto 0..6 saíram da janela
    const summaryCall = llm.calls.find((c) => c.messages[1]?.content.includes('Mensagens novas:'))!;
    expect(summaryCall.messages[1].content).toContain('assunto 6');
    expect(summaryCall.messages[1].content).not.toContain('assunto 7');
    // O custo do resumo entra na execução que disparou.
    const run = await prisma.agentRun.findFirstOrThrow({ where: { triggerMessageId: trigger.body.id } });
    expect(Number(run.costUsd)).toBeCloseTo(0.0024);

    await settle(channelId);
    const again = await as('pedro').post(`/channels/${channelId}/messages`, { content: `<@agent:${ids['po-ia']}> e agora?` }).expect(201);
    for (let i = 0; i < 50; i++) {
      const done = await prisma.agentRun.count({ where: { triggerMessageId: again.body.id, status: 'DONE' } });
      if (done) break;
      await sleep(100);
    }
    const call = llm.calls.findLast((c) => c.messages.at(-1)?.content.includes('e agora?'))!;
    expect(call.messages[0].content).toContain(`Resumo do que foi conversado antes das mensagens abaixo`);
    expect(call.messages[0].content).toContain(summary!.content);
  });

  it('API que caiu no meio: a resposta e a avaliação são encerradas, sem recomeçar nem travar o agente', async () => {
    const channelId = await privateChannel();
    const agentId = ids['po-ia'];
    const jobs = app.get(JobQueues);
    const trigger = await as('pedro').post(`/channels/${channelId}/messages`, { content: 'oi, pessoal' }).expect(201);
    const old = new Date(Date.now() - 2 * 60_000);
    const calls = llm.calls.length;
    const stuck = async (status: 'QUEUED' | 'RUNNING', messageStatus: 'STREAMING' | 'DONE', createdAt = old) => {
      const message = await prisma.message.create({
        data: { tenantId: ids.tenant, channelId, authorType: 'AGENT', agentId, content: messageStatus === 'DONE' ? 'Pronto.' : '', status: messageStatus, createdAt },
      });
      return prisma.agentRun.create({
        data: { tenantId: ids.tenant, agentId, channelId, triggerMessageId: trigger.body.id, chainId: randomUUID(), model: 'x', status, messageId: message.id, createdAt },
      });
    };
    const state = async (run: { id: string; messageId: string | null }) => {
      const [r, m] = await Promise.all([
        prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } }),
        prisma.message.findUniqueOrThrow({ where: { id: run.messageId! } }),
      ]);
      return { run: r.status, message: m.status, text: m.content };
    };
    const interrupted = { run: 'ERROR', message: 'ERROR', text: expect.stringContaining('interrompida') };
    const evalRun = (createdAt: Date) =>
      prisma.evalRun.create({ data: { tenantId: ids.tenant, agentId, status: 'RUNNING', config: {}, version: 'x', total: 1, createdAt } });

    // A fila entrega de novo o que estava rodando.
    const redelivered = await stuck('RUNNING', 'STREAMING', new Date());
    const redeliveredEval = await evalRun(new Date());
    await jobs.add(AGENT_QUEUE, redelivered.id, { runId: redelivered.id });
    await jobs.add(EVAL_QUEUE, redeliveredEval.id, { runId: redeliveredEval.id });
    for (let i = 0; i < 50; i++) {
      const [a, b] = await Promise.all([state(redelivered), prisma.evalRun.findUniqueOrThrow({ where: { id: redeliveredEval.id } })]);
      if (a.run === 'ERROR' && b.status === 'ERROR') break;
      await sleep(50);
    }
    expect(await state(redelivered)).toEqual(interrupted);

    // Ao subir: sem trabalho na fila, encerra; recém-criada fica; a que já tinha respondido vale como terminada.
    const orphan = await stuck('RUNNING', 'STREAMING');
    const fresh = await stuck('RUNNING', 'STREAMING', new Date());
    const answered = await stuck('RUNNING', 'DONE');
    const orphanEval = await evalRun(old);
    await app.get(AgentRunnerProcessor).onApplicationBootstrap();
    await app.get(EvalRunnerProcessor).onApplicationBootstrap();
    expect(await state(orphan)).toEqual(interrupted);
    expect(await state(fresh)).toMatchObject({ run: 'RUNNING', message: 'STREAMING' });
    expect(await state(answered)).toEqual({ run: 'DONE', message: 'DONE', text: 'Pronto.' });
    const evals = await prisma.evalRun.findMany({ where: { id: { in: [redeliveredEval.id, orphanEval.id] } } });
    expect(evals.map((e) => [e.status, e.error])).toEqual(Array(2).fill(['ERROR', 'Interrompida (a API reiniciou)']));
    expect(llm.calls).toHaveLength(calls);

    await prisma.evalRun.deleteMany({ where: { id: { in: evals.map((e) => e.id) } } });
    await prisma.agentRun.deleteMany({ where: { id: fresh.id } });
  });

  it('avaliação: resposta vira caso, a rodada repete com a configuração atual e marca o que mudou', async () => {
    const channelId = await privateChannel();
    scripts.set('po-ia', () => 'A NOW-843 está pronta.');
    const trigger = await as('pedro').post(`/channels/${channelId}/messages`, { content: `<@agent:${ids['po-ia']}> como está a NOW-843?` }).expect(201);
    let run = null;
    for (let i = 0; i < 50 && !run; i++) {
      run = await prisma.agentRun.findFirst({ where: { triggerMessageId: trigger.body.id, status: 'DONE' } });
      if (!run) await sleep(100);
    }
    if (!run) throw new Error('o agente não respondeu');
    expect(run.trace).toMatchObject({ input: { history: [{ content: expect.stringContaining('NOW-843') }] }, toolCalls: [] });

    // Só admin salva; a resposta de pessoa não vira caso.
    await as('ana').post(`/messages/${run.messageId}/eval-case`, {}).expect(403);
    await as('pedro').post(`/messages/${trigger.body.id}/eval-case`, {}).expect(404);
    const saved = await as('pedro').post(`/messages/${run.messageId}/eval-case`, {}).expect(201);
    expect(saved.body).toMatchObject({ name: 'como está a NOW-843?', reference: 'A NOW-843 está pronta.' });
    expect((await as('pedro').get(`/agents/${ids['po-ia']}/eval-cases`).expect(200)).body).toHaveLength(1);
    // O canal é privado e a Ana não está nele: o caso (com a conversa) não aparece para ela.
    expect((await as('ana').get(`/agents/${ids['po-ia']}/eval-cases`).expect(200)).body).toHaveLength(0);

    // Uma por agente de cada vez (rodada na fila criada direto, para não depender do tempo).
    const queued = await prisma.evalRun.create({
      data: { tenantId: ids.tenant, agentId: ids['po-ia'], status: 'QUEUED', config: {}, version: 'x', total: 1 },
    });
    await as('pedro').post(`/agents/${ids['po-ia']}/eval-runs`).expect(409);
    await prisma.evalRun.delete({ where: { id: queued.id } });

    async function evaluate() {
      const started = await as('pedro').post(`/agents/${ids['po-ia']}/eval-runs`).expect(201);
      for (let i = 0; i < 50; i++) {
        const r = await as('pedro').get(`/eval-runs/${started.body.id}`).expect(200);
        if (r.body.status === 'DONE' || r.body.status === 'ERROR') return r.body;
        await sleep(100);
      }
      throw new Error('avaliação não terminou');
    }

    // Agora o agente inventa uma chave: o caso falha nessa checagem.
    scripts.set('po-ia', () => 'A NOW-843 está pronta, junto com a NOW-999.');
    const first = await evaluate();
    expect(first).toMatchObject({ status: 'DONE', total: 1, done: 1, passed: 0, previous: null });
    expect(first.results[0].checks).toContainEqual(expect.objectContaining({ id: 'invented_keys', ok: false, detail: 'Citou sem ter visto: NOW-999' }));
    expect(Number(first.costUsd)).toBeCloseTo(0.0012);
    // O prompt foi remontado a partir do caso: a mesma pergunta no fim.
    expect(llm.calls.at(-1)!.messages.at(-1)!.content).toMatch(/como está a NOW-843\?$/);

    // Regra do caso e nova versão do agente: passa, e a rodada anterior fica como comparação.
    await as('pedro').patch(`/eval-cases/${saved.body.id}`, { mustInclude: ['pronta'] }).expect(200);
    scripts.set('po-ia', () => 'A NOW-843 está pronta.');
    const second = await evaluate();
    expect(second).toMatchObject({ passed: 1, previous: { id: first.id, passed: { [saved.body.id]: false } } });
    expect((await as('pedro').get(`/agents/${ids['po-ia']}/eval-runs`).expect(200)).body.runs.map((r: { id: string }) => r.id)).toEqual([second.id, first.id]);

    // Nem admin de fora do canal salva a resposta, mexe no caso ou vê o resultado dele.
    const ana = await prisma.user.findUniqueOrThrow({ where: { email: 'ana.po@agent-central.local' }, select: { id: true } });
    const membership = { tenantId_userId: { tenantId: ids.tenant, userId: ana.id } };
    await prisma.membership.update({ where: membership, data: { role: 'ADMIN' } });
    try {
      await as('ana').post(`/messages/${run.messageId}/eval-case`, {}).expect(404);
      await as('ana').patch(`/eval-cases/${saved.body.id}`, { mustInclude: [] }).expect(404);
      const seen = await as('ana').get(`/eval-runs/${second.id}`).expect(200);
      expect(seen.body).toMatchObject({ passed: 1, results: [], previous: { passed: {} } });
    } finally {
      await prisma.membership.update({ where: membership, data: { role: 'MEMBER' } });
    }

    // Juiz: outro modelo compara com a referência e confere os critérios do caso.
    await as('pedro').put('/agents/settings', { judgeModel: 'judge/model' }).expect(200);
    await as('pedro').patch(`/eval-cases/${saved.body.id}`, { rubric: '- cita a chave\n- diz o status' }).expect(200);
    scripts.set('judge', () => '{"comparacao":"pior","nota":2,"criterios":[{"criterio":"","ok":true,"motivo":"cita"}],"motivo":"perdeu o status"}');
    const judged = await evaluate();
    const judgeCall = llm.calls.findLast((c) => c.model === 'judge/model')!;
    expect(judgeCall.messages[1].content).toContain('<referencia>\nA NOW-843 está pronta.\n</referencia>');
    expect(judged).toMatchObject({ passed: 0, config: { judgeModel: 'judge/model' } });
    expect(Number(judged.costUsd)).toBeCloseTo(0.0024); // agente + juiz
    expect(judged.results[0]).toMatchObject({
      judge: {
        comparison: 'pior',
        score: 2,
        criteria: [
          { criterion: 'cita a chave', ok: true },
          { criterion: 'diz o status', ok: false },
        ],
      },
    });
    expect(judged.results[0].checks).toContainEqual(
      expect.objectContaining({ id: 'judge', ok: false, detail: 'Pior que a referência: perdeu o status · Não atendeu: diz o status' }),
    );

    // Calibração: admin marca se concorda com o juiz; membro não marca.
    await as('ana').patch(`/eval-runs/${judged.id}/results/${saved.body.id}`, { human: 'agree' }).expect(403);
    await as('pedro').patch(`/eval-runs/${judged.id}/results/${saved.body.id}`, { human: 'disagree' }).expect(200);
    await as('pedro').patch(`/eval-runs/${first.id}/results/${saved.body.id}`, { human: 'agree' }).expect(400); // sem juiz
    const listed = await as('pedro').get(`/agents/${ids['po-ia']}/eval-runs`).expect(200);
    expect(listed.body.judgeAgreement).toEqual({ agree: 0, disagree: 1 });
    expect((await as('pedro').get(`/eval-runs/${judged.id}`).expect(200)).body.results[0].human).toBe('disagree');

    // O custo das avaliações conta no orçamento.
    const spent = await app.get(LlmConfigService).spentThisMonth(ids.tenant);
    expect(spent).toBeGreaterThanOrEqual(0.0024);
  }, 20_000);

  it('agente → agente: a menção na resposta aciona o outro, e a cadeia para na profundidade 5', async () => {
    const channelId = await privateChannel();
    scripts.set('po-ia', () => 'Pronto. @qa-ia, escreve os casos de teste?');
    scripts.set('qa-ia', () => 'Casos de teste: CT1, CT2.');
    const trigger = await as('pedro')
      .post(`/channels/${channelId}/messages`, { content: `<@agent:${ids['po-ia']}> história nova` })
      .expect(201);
    await sleep(300);
    await settle(channelId);
    const runs = await prisma.agentRun.findMany({ where: { channelId }, orderBy: { depth: 'asc' }, include: { agent: true } });
    expect(runs.map((r) => [r.agent.slug, r.depth, r.status])).toEqual([
      ['po-ia', 0, 'DONE'],
      ['qa-ia', 1, 'DONE'],
    ]);
    expect(runs[1].chainId).toBe(runs[0].chainId);
    const poMsg = await prisma.message.findUniqueOrThrow({ where: { id: runs[0].messageId! } });
    expect(poMsg.mentions).toEqual([{ type: 'agent', id: ids['qa-ia'] }]);
    expect(trigger.body.id).toBe(runs[0].triggerMessageId);

    // Dois agentes que sempre chamam um ao outro: 0..5 e para.
    const ping = await newAgent('e2e-ping');
    await newAgent('e2e-pong');
    scripts.set('e2e-ping', () => 'bola com @e2e-pong');
    scripts.set('e2e-pong', () => 'devolve para @e2e-ping');
    const loopChannel = await privateChannel();
    await as('pedro').post(`/channels/${loopChannel}/messages`, { content: `<@agent:${ping}> começa` }).expect(201);
    for (let i = 0; i < 6; i++) {
      await sleep(250);
      await settle(loopChannel);
    }
    const chain = await prisma.agentRun.findMany({ where: { channelId: loopChannel }, orderBy: { depth: 'asc' } });
    expect(chain.map((r) => r.depth)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(chain.every((r) => r.status === 'DONE')).toBe(true);
  });

  it('canal do agente: responde sem @ e é fechado para os outros', async () => {
    const dm = await as('ana').post(`/agents/${ids['qa-ia']}/dm`).expect(200);
    const again = await as('ana').post(`/agents/${ids['qa-ia']}/dm`).expect(200);
    expect(again.body.id).toBe(dm.body.id);
    const isNew = !(await prisma.agentRun.count({ where: { channelId: dm.body.id } }));
    if (isNew) channels.push(dm.body.id);

    const sidebar = await as('ana').get('/channels').expect(200);
    expect(sidebar.body.agentDms.find((d: { id: string }) => d.id === dm.body.id)).toMatchObject({ agentId: ids['qa-ia'] });

    scripts.set('qa-ia', (req) => `Recebi: ${req.messages.at(-1)!.content}`);
    const socket = await connect('ana');
    const done = next<Msg>(socket, 'message.updated', (m) => m.channelId === dm.body.id && m.status === 'DONE');
    const msg = await as('ana').post(`/channels/${dm.body.id}/messages`, { content: 'me ajuda com o checkout' }).expect(201);
    expect((await done).content).toBe('Recebi: Ana Souza (Product Owner): me ajuda com o checkout');
    await settle(dm.body.id);
    if (!isNew) {
      // DM já existia no banco de dev: limpa só o que este teste criou.
      await prisma.agentRun.deleteMany({ where: { triggerMessageId: msg.body.id } });
      await prisma.message.deleteMany({ where: { channelId: dm.body.id, createdAt: { gte: startedAt } } });
    }

    await as('bruno').get(`/channels/${dm.body.id}/messages`).expect(404);
  });

  it('parar: interrompe a resposta em curso e cancela a cadeia', async () => {
    const channelId = await privateChannel();
    const socket = await connect('pedro');
    slowMs = 80;
    scripts.set('po-ia', () => Array.from({ length: 40 }, (_, i) => `palavra${i} `).join('') + '@qa-ia');
    try {
      const firstDelta = next<{ id: string }>(socket, 'message.delta', () => true);
      const stopped = next<Msg>(socket, 'message.updated', (m) => m.channelId === channelId && m.status === 'DONE' && !!m.agent);
      await as('pedro').post(`/channels/${channelId}/messages`, { content: `<@agent:${ids['po-ia']}> fala muito` }).expect(201);
      const { id } = await firstDelta;
      await as('bruno').post(`/messages/${id}/stop`).expect(404); // não está no canal privado
      await as('pedro').post(`/messages/${id}/stop`).expect(204);
      const final = await stopped;
      expect(final.content).toMatch(/_\(parado\)_$/);
      expect(final.content).not.toContain('palavra39');
      await settle(channelId);
      const runs = await prisma.agentRun.findMany({ where: { channelId } });
      expect(runs.map((r) => r.status)).toEqual(['CANCELLED']); // o @qa-ia do fim nunca chegou a acionar
    } finally {
      slowMs = 0;
    }
  });

  it('orçamento estourado: o agente avisa em vez de chamar o modelo', async () => {
    await as('pedro').put('/agents/settings', { monthlyBudgetUsd: 0 }).expect(200);
    const channelId = await privateChannel();
    const socket = await connect('pedro');
    const calls = llm.calls.length;
    const notice = next<Msg>(socket, 'message.updated', (m) => m.channelId === channelId && m.status === 'ERROR');
    await as('pedro').post(`/channels/${channelId}/messages`, { content: `<@agent:${ids['po-ia']}> oi` }).expect(201);
    expect((await notice).content).toContain('orçamento mensal');
    expect(llm.calls.length).toBe(calls);
    await settle(channelId);
    const usage = await as('pedro').get('/agents/settings').expect(200);
    expect(usage.body).toMatchObject({ effectiveBudgetUsd: 0 });
  });
});
