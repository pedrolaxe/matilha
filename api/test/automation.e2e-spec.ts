import 'dotenv/config';
import { setTimeout as sleep } from 'node:timers/promises';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { AgentToolsService } from './../src/agents/agent-tools.service.js';
import { ROUTINE_QUEUE } from './../src/agents/automation/routines.js';
import { LlmClient, type ChatChunk, type ChatRequest } from './../src/llm/llm-client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Agentes proativos: rotinas, gatilhos por webhook e memória. LLM falso; empresa do seed.
const TENANT = 'studio-1001';
const PASSWORD = process.env.SEED_ADMIN_PASSWORD!;

class FakeLlm extends LlmClient {
  readonly calls: ChatRequest[] = [];
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.calls.push(req);
    yield { type: 'delta', text: 'Feito pelo agente.' };
    yield { type: 'usage', usage: { promptTokens: 10, completionTokens: 5, costUsd: 0.0001 } };
  }
  listModels() {
    return Promise.resolve([]);
  }
}

describe('Agentes proativos (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let queue: Queue;
  const llm = new FakeLlm();
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const startedAt = new Date();
  let savedLlm: Awaited<ReturnType<PrismaService['llmConfig']['findUnique']>>;

  const as = (who: string) => ({
    get: (path: string) => http.get(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT),
    post: (path: string, body?: object) => http.post(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    patch: (path: string, body?: object) => http.patch(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    put: (path: string, body?: object) => http.put(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    del: (path: string) => http.delete(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT),
  });

  async function agentReply(after: Date) {
    for (let i = 0; i < 100; i++) {
      const m = await prisma.message.findFirst({
        where: { channelId: ids.channel, agentId: ids.po, status: 'DONE', createdAt: { gt: after } },
        orderBy: { createdAt: 'desc' },
      });
      if (m) return m;
      await sleep(100);
    }
    throw new Error('o agente não respondeu');
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(LlmClient).useValue(llm).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
    queue = app.get(getQueueToken(ROUTINE_QUEUE));
    for (const [who, email] of Object.entries({ pedro: process.env.SEED_ADMIN_EMAIL!, ana: 'ana.po@agent-central.local' })) {
      tokens[who] = (await http.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200)).body.accessToken;
    }
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug: TENANT } });
    ids.tenant = tenant.id;
    ids.po = (await prisma.agent.findFirstOrThrow({ where: { tenantId: tenant.id, slug: 'po-ia' } })).id;
    savedLlm = await prisma.llmConfig.findUnique({ where: { tenantId: tenant.id } });
    await as('pedro').put('/agents/settings', { apiKey: 'sk-or-e2e-0000000000' }).expect(200);
    ids.channel = (await as('pedro').post('/channels', { name: `e2e-auto-${Date.now().toString(36)}`, kind: 'PRIVATE', memberIds: [] }).expect(201)).body.id;
  });

  afterAll(async () => {
    await prisma.agentRun.deleteMany({ where: { tenantId: ids.tenant, channelId: ids.channel } });
    await prisma.channel.deleteMany({ where: { id: ids.channel } }); // leva rotinas e gatilhos junto
    await prisma.agentMemory.deleteMany({ where: { tenantId: ids.tenant, agentId: ids.po, createdAt: { gte: startedAt } } });
    await prisma.llmConfig.deleteMany({ where: { tenantId: ids.tenant } });
    if (savedLlm) await prisma.llmConfig.create({ data: savedLlm });
    await app.close();
  });

  it('rotina: só admin cria; vira agendamento; "rodar agora" posta no canal e o agente responde; desligar tira do agendador', async () => {
    const body = { name: 'Resumo diário', prompt: 'Resuma o que aconteceu ontem.', channelId: ids.channel, days: [1, 2, 3, 4, 5], time: '09:00' };
    await as('ana').post(`/agents/${ids.po}/routines`, body).expect(403);
    await as('pedro').post(`/agents/${ids.po}/routines`, { ...body, days: [] }).expect(400);
    await as('pedro').post(`/agents/${ids.po}/routines`, { ...body, time: '25:00' }).expect(400);
    const created = await as('pedro').post(`/agents/${ids.po}/routines`, body).expect(201);
    expect(created.body).toMatchObject({ name: 'Resumo diário', schedule: 'seg a sex às 09:00', enabled: true, lastRunAt: null });
    const id = created.body.id as string;
    const scheduler = (await queue.getJobSchedulers()).find((s) => s.key === id);
    expect(scheduler).toMatchObject({ pattern: '0 9 * * 1,2,3,4,5', tz: 'America/Sao_Paulo' });

    const before = new Date();
    const ran = await as('pedro').post(`/routines/${id}/run`).expect(200);
    expect(ran.body.lastRunAt).not.toBeNull();
    const system = await prisma.message.findFirstOrThrow({ where: { channelId: ids.channel, authorType: 'SYSTEM' }, orderBy: { createdAt: 'desc' } });
    expect(system.content).toBe('⏰ Rotina **Resumo diário** (seg a sex às 09:00)\n\nResuma o que aconteceu ontem.');
    expect((await agentReply(before)).content).toBe('Feito pelo agente.');

    // Agenda: todas as rotinas da empresa e o que já rodou no período.
    const range = `from=${new Date(before.getTime() - 60_000).toISOString()}&to=${new Date(Date.now() + 60_000).toISOString()}`;
    const mine = ((await as('pedro').get('/routines').expect(200)).body as { id: string }[]).find((r) => r.id === id);
    expect(mine).toMatchObject({ schedule: 'seg a sex às 09:00', agent: { slug: 'po-ia' } });
    const runs = ((await as('pedro').get(`/routines/runs?${range}`).expect(200)).body as { routineId: string }[]).filter((r) => r.routineId === id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ messageId: expect.any(String) });
    await as('pedro').get('/routines/runs?from=2026-01-01&to=2026-12-31').expect(400);
    await as('pedro').get('/routines/runs').expect(400);
    // Canal privado sem a Ana: nem a rotina nem a execução aparecem para ela.
    expect(((await as('ana').get('/routines').expect(200)).body as { id: string }[]).some((r) => r.id === id)).toBe(false);
    expect(((await as('ana').get(`/routines/runs?${range}`).expect(200)).body as { routineId: string }[]).some((r) => r.routineId === id)).toBe(false);
    // A rotina vai para um canal público: a Ana passa a ver a rotina, mas não o que rodou no canal privado.
    const pub = (await as('pedro').post('/channels', { name: `e2e-pub-${Date.now().toString(36)}`, kind: 'PUBLIC', memberIds: [] }).expect(201)).body.id as string;
    try {
      await as('pedro').patch(`/routines/${id}`, { channelId: pub }).expect(200);
      expect(((await as('ana').get('/routines').expect(200)).body as { id: string }[]).some((r) => r.id === id)).toBe(true);
      expect(((await as('ana').get(`/routines/runs?${range}`).expect(200)).body as { routineId: string }[]).some((r) => r.routineId === id)).toBe(false);
      expect(((await as('pedro').get(`/routines/runs?${range}`).expect(200)).body as { routineId: string }[]).some((r) => r.routineId === id)).toBe(true);
      await as('pedro').patch(`/routines/${id}`, { channelId: ids.channel }).expect(200);
    } finally {
      await prisma.channel.deleteMany({ where: { id: pub } });
    }

    await as('pedro').patch(`/routines/${id}`, { enabled: false }).expect(200);
    expect((await queue.getJobSchedulers()).some((s) => s.key === id)).toBe(false);
    // O canal é privado e a Ana não está nele: ela não vê a rotina, e o Pedro não aponta rotina para canal privado alheio.
    expect((await as('pedro').get(`/agents/${ids.po}/routines`).expect(200)).body).toHaveLength(1);
    expect((await as('ana').get(`/agents/${ids.po}/routines`).expect(200)).body).toHaveLength(0);
    const anaChannel = (await as('ana').post('/channels', { name: `e2e-ana-${Date.now().toString(36)}`, kind: 'PRIVATE', memberIds: [] }).expect(201)).body.id as string;
    try {
      await as('pedro').post(`/agents/${ids.po}/routines`, { ...body, channelId: anaChannel }).expect(400);
      await as('pedro').post(`/agents/${ids.po}/triggers`, { name: 'x', source: 'generic', channelId: anaChannel, prompt: 'y' }).expect(400);
    } finally {
      await prisma.channel.deleteMany({ where: { id: anaChannel } });
    }
    await as('pedro').del(`/routines/${id}`).expect(204);
    expect((await as('pedro').get(`/agents/${ids.po}/routines`).expect(200)).body).toHaveLength(0);
  });

  it('gatilho: webhook do Sentry aciona o agente; repetido, fora do filtro e token errado não', async () => {
    await as('ana').get(`/agents/${ids.po}/triggers`).expect(403); // a lista tem a URL secreta
    const created = await as('pedro')
      .post(`/agents/${ids.po}/triggers`, { name: 'Erro novo em produção', source: 'sentry', channelId: ids.channel, prompt: 'Investigue e proponha a correção.', filter: 'production' })
      .expect(201);
    const token = created.body.token as string;
    expect(token.length).toBeGreaterThanOrEqual(30);

    const sentry = (env: string, issue = '901') => ({
      action: 'triggered',
      data: { triggered_rule: 'Novo erro', event: { issue_id: issue, title: 'TypeError: x is undefined', environment: env, web_url: `https://s/${issue}` } },
    });
    const before = new Date();
    expect((await http.post(`/api/hooks/${token}`).send(sentry('production')).expect(202)).body).toEqual({ fired: true });
    const system = await prisma.message.findFirstOrThrow({ where: { channelId: ids.channel, authorType: 'SYSTEM' }, orderBy: { createdAt: 'desc' } });
    expect(system.content).toContain('⚡ Sentry: **Erro novo em produção**');
    expect(system.content).toContain('TypeError: x is undefined');
    expect(system.content).toContain('Investigue e proponha a correção.');
    await agentReply(before);
    // Evento de fora não grava nem apaga memória.
    const offered = llm.calls.at(-1)!.tools?.map((t) => t.function.name) ?? [];
    expect(offered).not.toContain('memory_save');
    expect(offered).not.toContain('memory_forget');

    expect((await http.post(`/api/hooks/${token}`).send(sentry('production')).expect(202)).body).toEqual({ fired: false, reason: 'Evento repetido' });
    expect((await http.post(`/api/hooks/${token}`).send(sentry('staging', '902')).expect(202)).body).toEqual({ fired: false, reason: 'Não contém "production"' });
    await http.post('/api/hooks/token-que-nao-existe-0123456789').send({}).expect(404);

    const list = (await as('pedro').get(`/agents/${ids.po}/triggers`).expect(200)).body;
    expect(list[0]).toMatchObject({ fireCount: 1, source: 'sentry' });
    const rotated = await as('pedro').post(`/triggers/${created.body.id}/rotate`).expect(200);
    expect(rotated.body.token).not.toBe(token);
    await http.post(`/api/hooks/${token}`).send(sentry('production', '903')).expect(404); // o token antigo para de valer
  });

  it('memória: admin vê e apaga, o agente recebe no prompt e guarda/esquece pelas ferramentas', async () => {
    await as('ana').post(`/agents/${ids.po}/memories`, { content: 'não pode' }).expect(403);
    const added = await as('pedro').post(`/agents/${ids.po}/memories`, { content: 'A NOW-861 foi para STG em 28/11.', kind: 'EVENT' }).expect(201);
    // Evento vence em 30 dias; sem integração de tarefas, nada a conferir.
    expect(added.body).toMatchObject({ kind: 'EVENT', refs: null });
    expect(new Date(added.body.expiresAt).getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);
    // Evento vencido não vai ao prompt.
    const expired = await prisma.agentMemory.create({
      data: { tenantId: ids.tenant, agentId: ids.po, content: 'Evento velho', kind: 'EVENT', expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await as('ana').get(`/agents/${ids.po}/memories`).expect(200)).body.map((m: { content: string }) => m.content)).toContain('A NOW-861 foi para STG em 28/11.');

    // A memória entra no prompt da próxima resposta.
    const before = new Date();
    await as('pedro').post(`/channels/${ids.channel}/messages`, { content: `<@agent:${ids.po}> como está a NOW-861?` }).expect(201);
    await agentReply(before);
    const system = llm.calls.at(-1)!.messages[0].content;
    expect(system).toContain(`[${added.body.id}]`);
    expect(system).toContain('A NOW-861 foi para STG em 28/11.');
    expect(system).toContain('O que aconteceu (eventos');
    expect(system).not.toContain(`[${expired.id}]`);
    expect((await as('pedro').get(`/agents/${ids.po}/memories`).expect(200)).body.find((m: { id: string }) => m.id === expired.id)).toMatchObject({ expired: true });
    expect(llm.calls.at(-1)!.tools?.map((t) => t.function.name)).toEqual(expect.arrayContaining(['memory_save', 'memory_forget']));

    // Ferramentas: guardar e esquecer, só na memória do próprio agente.
    // O canal de teste é privado e só o Pedro está nele: o que o agente guardar ali não aparece para a Ana.
    const box = await app.get(AgentToolsService).toolbox(ids.tenant, [], { agentId: ids.po, messageId: null, channelId: ids.channel });
    const save = box.tools.get('memory_save')!;
    const saved = (await save.tool.run(null, { content: 'O Pedro prefere planos com até 6 passos.', kind: 'fato' })) as { id: string };
    expect(await prisma.agentMemory.findUnique({ where: { id: saved.id } })).toMatchObject({
      agentId: ids.po,
      channelId: ids.channel,
      content: 'O Pedro prefere planos com até 6 passos.',
      kind: 'FACT',
      expiresAt: null,
    });
    // Guardar limpa os eventos vencidos.
    expect(await prisma.agentMemory.findUnique({ where: { id: expired.id } })).toBeNull();
    const seen = (who: string) => as(who).get(`/agents/${ids.po}/memories`).then((r) => r.body.map((m: { id: string }) => m.id));
    expect(await seen('pedro')).toContain(saved.id);
    expect(await seen('ana')).not.toContain(saved.id);
    // Editar: só admin que lê o canal; a origem fica, e fato que vira evento ganha prazo.
    const edit = (who: string, id: string, body: object) => as(who).patch(`/memories/${id}`, body);
    await edit('ana', saved.id, { content: 'não pode', kind: 'FACT' }).expect(403);
    await edit('pedro', saved.id, { content: 'sem tipo' }).expect(400);
    const edited = await edit('pedro', saved.id, { content: 'O Pedro prefere planos com até 5 passos.', kind: 'EVENT' }).expect(200);
    expect(new Date(edited.body.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(await prisma.agentMemory.findUnique({ where: { id: saved.id } })).toMatchObject({
      channelId: ids.channel,
      content: 'O Pedro prefere planos com até 5 passos.',
      kind: 'EVENT',
    });
    // Evento editado mantém o prazo que tinha.
    const sameExpiry = await edit('pedro', added.body.id, { content: 'A NOW-861 foi para STG em 29/11.', kind: 'EVENT' }).expect(200);
    expect(sameExpiry.body.expiresAt).toBe(added.body.expiresAt);
    // O que vai ao prompt na conversa 1:1: a da tela, sim; a do canal privado, só nele.
    const context = (await as('pedro').get(`/agents/${ids.po}/memories`).expect(200)).body as { id: string; context: string }[];
    expect(context.find((m) => m.id === added.body.id)?.context).toBe('SENT');
    expect(context.find((m) => m.id === saved.id)?.context).toBe('OTHER_CHANNEL');
    const forget = box.tools.get('memory_forget')!;
    expect(await forget.tool.run(null, { id: saved.id })).toEqual({ forgotten: true });
    expect(await forget.tool.run(null, { id: saved.id })).toEqual({ error: 'Fato não encontrado' });

    // O que o admin escreveu na tela o agente não apaga.
    expect(await forget.tool.run(null, { id: added.body.id })).toEqual({ error: expect.stringContaining('só um admin apaga') });

    await as('ana').del(`/memories/${added.body.id}`).expect(403);
    await as('pedro').del(`/memories/${added.body.id}`).expect(204);
  });
});
