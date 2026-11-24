import 'dotenv/config';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { LlmClient, type ChatChunk, type ChatRequest } from './../src/llm/llm-client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Fase 4: integrações, Jira, tarefas e ferramentas dos agentes com aprovação.
// O Jira é um servidor HTTP falso aqui mesmo; o LLM também é falso.
const TENANT = 'studio-1001';
const PASSWORD = process.env.SEED_ADMIN_PASSWORD!;
const TOKEN = 'jira-token-e2e-123456';

interface JiraCall {
  method: string;
  path: string;
  auth: string | undefined;
  body: unknown;
}

function issue(key: string, summary: string, category: 'new' | 'indeterminate' | 'done', assignee?: string) {
  return {
    id: key.replace(/\D/g, ''),
    key,
    fields: {
      summary,
      status: { name: { new: 'A fazer', indeterminate: 'Em progresso', done: 'Concluído' }[category], statusCategory: { key: category } },
      assignee: assignee ? { accountId: assignee, displayName: 'Pedro no Jira', avatarUrls: {} } : null,
      priority: { name: 'Medium' },
      issuetype: { name: 'Task' },
      updated: '2026-11-24T10:00:00.000+0000',
      duedate: null,
      description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `Descrição de ${key}` }] }] },
    },
  };
}

/** Jira Cloud falso: só o que o plugin usa. */
function fakeJira(calls: JiraCall[]) {
  const issues = [issue('NOW-1', 'Login com SSO', 'indeterminate', 'acc-pedro'), issue('NOW-2', 'Tela de agenda', 'new')];
  return createServer((req: IncomingMessage, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      calls.push({ method: req.method!, path: url.pathname + url.search, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
      const send = (status: number, body?: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(body === undefined ? '' : JSON.stringify(body));
      };
      const expected = `Basic ${Buffer.from(`pedro@empresa.com:${TOKEN}`).toString('base64')}`;
      if (req.headers.authorization !== expected) return send(401, { errorMessages: ['Unauthorized'] });

      if (url.pathname === '/rest/api/3/myself') return send(200, { displayName: 'Pedro no Jira' });
      if (url.pathname === '/rest/api/3/user/search') return send(200, [{ accountId: 'acc-pedro', emailAddress: url.searchParams.get('query') }]);
      if (url.pathname === '/rest/api/3/search/jql') {
        const jql = url.searchParams.get('jql') ?? '';
        const list = jql.includes('assignee = "acc-pedro"') ? issues.filter((i) => i.fields.assignee) : issues;
        return send(200, { issues: list });
      }
      const one = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/.exec(url.pathname);
      if (one) {
        const found = issues.find((i) => i.key === one[1]);
        return found ? send(200, found) : send(404, { errorMessages: ['Issue does not exist'] });
      }
      if (url.pathname === '/rest/api/3/issue' && req.method === 'POST') return send(201, { id: '99', key: 'NOW-99' });
      send(404, { errorMessages: ['rota falsa não existe'] });
    });
  });
}

type Round = { text?: string; tools?: { name: string; args: object }[] };
let rounds: Round[] = [];

class ToolLlm extends LlmClient {
  readonly calls: ChatRequest[] = [];
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.calls.push(structuredClone(req));
    const round = rounds.shift() ?? { text: 'ok' };
    if (round.tools) {
      yield { type: 'tool_calls', calls: round.tools.map((t, i) => ({ id: `call_${i}`, name: t.name, arguments: JSON.stringify(t.args) })) };
    }
    if (round.text) yield { type: 'delta', text: round.text };
    yield { type: 'usage', usage: { promptTokens: 50, completionTokens: 10, costUsd: 0.0001 } };
  }
  listModels() {
    return Promise.resolve([]);
  }
}

describe('Integrações e tarefas (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let jira: Server;
  let jiraUrl: string;
  const jiraCalls: JiraCall[] = [];
  const llm = new ToolLlm();
  const startedAt = new Date();
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const channels: string[] = [];
  let savedInstall: Awaited<ReturnType<PrismaService['integrationInstall']['findUnique']>>;
  let savedLlm: Awaited<ReturnType<PrismaService['llmConfig']['findUnique']>>;

  const as = (who: string) => ({
    get: (path: string) => http.get(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT),
    post: (path: string, body?: object) =>
      http.post(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    put: (path: string, body?: object) =>
      http.put(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    patch: (path: string, body?: object) =>
      http.patch(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    del: (path: string) => http.delete(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT),
  });

  async function waitFor<T>(fn: () => Promise<T | null | undefined>, ms = 5000): Promise<T> {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const value = await fn();
      if (value) return value;
      await sleep(100);
    }
    throw new Error('timeout');
  }

  beforeAll(async () => {
    jira = fakeJira(jiraCalls);
    await new Promise<void>((resolve) => jira.listen(0, '127.0.0.1', resolve));
    jiraUrl = `http://127.0.0.1:${(jira.address() as AddressInfo).port}`;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(LlmClient).useValue(llm).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    const emails = { pedro: process.env.SEED_ADMIN_EMAIL!, ana: 'ana.po@agent-central.local' };
    for (const [who, email] of Object.entries(emails)) {
      const res = await http.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
      tokens[who] = res.body.accessToken;
      ids[who] = (await http.get('/api/auth/me').auth(tokens[who], { type: 'bearer' })).body.user.id;
    }
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug: TENANT } });
    ids.tenant = tenant.id;
    savedInstall = await prisma.integrationInstall.findUnique({ where: { tenantId_key: { tenantId: tenant.id, key: 'jira' } } });
    savedLlm = await prisma.llmConfig.findUnique({ where: { tenantId: tenant.id } });
    await prisma.integrationInstall.deleteMany({ where: { tenantId: tenant.id, key: 'jira' } });
    // Uma chave qualquer: o LLM é falso, mas o runner exige chave configurada.
    await as('pedro').put('/agents/settings', { apiKey: 'sk-or-e2e-0000000000' }).expect(200);
    ids.po = (await prisma.agent.findFirstOrThrow({ where: { tenantId: tenant.id, slug: 'po-ia' } })).id;
  });

  afterAll(async () => {
    await prisma.agentRun.deleteMany({ where: { tenantId: ids.tenant, createdAt: { gte: startedAt }, channelId: { in: channels } } });
    await prisma.channel.deleteMany({ where: { id: { in: channels } } });
    await prisma.task.deleteMany({ where: { tenantId: ids.tenant, createdAt: { gte: startedAt } } });
    await prisma.integrationInstall.deleteMany({ where: { tenantId: ids.tenant, key: 'jira' } });
    if (savedInstall) await prisma.integrationInstall.create({ data: savedInstall });
    await prisma.llmConfig.deleteMany({ where: { tenantId: ids.tenant } });
    if (savedLlm) await prisma.llmConfig.create({ data: savedLlm });
    await app.close();
    await new Promise((resolve) => jira.close(resolve));
  });

  it('tarefas nativas quando nenhuma integração de tarefas está ligada', async () => {
    const list = await as('pedro').get('/tasks').expect(200);
    expect(list.body.provider).toMatchObject({ key: 'native', editable: true });

    const created = await as('pedro').post('/tasks', { title: 'Revisar plano e2e', assigneeId: ids.ana }).expect(201);
    expect(created.body).toMatchObject({ title: 'Revisar plano e2e', status: 'A fazer', statusCategory: 'todo', assignee: { id: ids.ana } });
    const moved = await as('ana').patch(`/tasks/${created.body.id}`, { status: 'IN_PROGRESS' }).expect(200);
    expect(moved.body.statusCategory).toBe('doing');

    const mine = await as('ana').get('/tasks?filter=mine').expect(200);
    expect(mine.body.tasks.map((t: { id: string }) => t.id)).toContain(created.body.id);
    const pedroMine = await as('pedro').get('/tasks?filter=mine').expect(200);
    expect(pedroMine.body.tasks.map((t: { id: string }) => t.id)).not.toContain(created.body.id);

    await as('pedro').del(`/tasks/${created.body.id}`).expect(204);
    await as('pedro').get(`/tasks/${created.body.id}`).expect(404);
  });

  it('configura, testa e liga o Jira; segredo nunca volta', async () => {
    const catalog = await as('ana').get('/integrations').expect(200);
    const entry = catalog.body.find((i: { key: string }) => i.key === 'jira');
    expect(entry).toMatchObject({ enabled: false, configured: false, capabilities: { tasks: true } });
    expect(entry.schema.properties.apiToken.secret).toBe(true);

    const config = { siteUrl: jiraUrl, email: 'pedro@empresa.com', apiToken: TOKEN, projectKeys: 'NOW' };
    await as('ana').put('/integrations/jira/config', config).expect(403);
    await as('pedro').patch('/integrations/jira', { enabled: true }).expect(400); // sem configuração
    await as('pedro').put('/integrations/jira/config', { ...config, siteUrl: 'não é url' }).expect(400);

    const wrong = await as('pedro').post('/integrations/jira/test', { ...config, apiToken: 'errado-errado-errado' }).expect(200);
    expect(wrong.body).toMatchObject({ ok: false });
    const ok = await as('pedro').post('/integrations/jira/test', config).expect(200);
    expect(ok.body).toEqual({ ok: true, message: 'Conectado como Pedro no Jira' });

    await as('pedro').put('/integrations/jira/config', config).expect(200);
    // Salvar de novo sem o token mantém o que estava.
    await as('pedro').put('/integrations/jira/config', { ...config, apiToken: '' }).expect(200);
    const row = await prisma.integrationInstall.findUniqueOrThrow({ where: { tenantId_key: { tenantId: ids.tenant, key: 'jira' } } });
    expect(row.configEnc).not.toContain(TOKEN);

    await as('pedro').patch('/integrations/jira', { enabled: true }).expect(200);
    const after = (await as('pedro').get('/integrations').expect(200)).body.find((i: { key: string }) => i.key === 'jira');
    expect(after).toMatchObject({ enabled: true, configured: true, secretsSet: ['apiToken'], values: { siteUrl: jiraUrl, projectKeys: 'NOW' } });
    expect(JSON.stringify(after)).not.toContain(TOKEN);
  });

  it('com o Jira ligado, Tarefas vira o Jira (lista, minhas, detalhe e prévia)', async () => {
    const all = await as('pedro').get('/tasks').expect(200);
    expect(all.body.provider).toMatchObject({ key: 'jira', editable: false, filters: ['mine', 'sprint', 'all'] });
    expect(all.body.tasks.map((t: { key: string }) => t.key)).toEqual(['NOW-1', 'NOW-2']);
    expect(all.body.tasks[0]).toMatchObject({ statusCategory: 'doing', url: `${jiraUrl}/browse/NOW-1` });
    const search = jiraCalls.find((c) => c.path.startsWith('/rest/api/3/search/jql'))!;
    expect(new URL(search.path, 'http://x').searchParams.get('jql')).toBe('project in (NOW) ORDER BY updated DESC');

    const mine = await as('pedro').get('/tasks?filter=mine').expect(200);
    expect(mine.body.tasks.map((t: { key: string }) => t.key)).toEqual(['NOW-1']);

    const detail = await as('ana').get('/tasks/NOW-2').expect(200);
    expect(detail.body.description).toBe('Descrição de NOW-2');

    const lookup = await as('ana').get('/tasks/lookup?keys=NOW-1,NOW-404,UTF-8').expect(200);
    expect(lookup.body.map((t: { key: string }) => t.key)).toEqual(['NOW-1']);

    await as('pedro').post('/tasks', { title: 'não pode' }).expect(400);
  });

  it('agente usa o Jira: lê na hora e criar issue espera aprovação', async () => {
    const channel = await as('pedro').post('/channels', { name: `e2e-int-${Date.now().toString(36)}`, kind: 'PRIVATE', memberIds: [ids.ana] }).expect(201);
    channels.push(channel.body.id);
    rounds = [
      { tools: [{ name: 'jira_search', args: { query: 'login' } }] },
      { tools: [{ name: 'jira_create_issue', args: { projectKey: 'NOW', summary: 'Critérios do SSO', description: 'Dado...\n\nQuando...' } }] },
      { text: 'Achei a NOW-1 e preparei a nova issue; falta aprovar.' },
    ];
    const created = jiraCalls.length;
    await as('ana')
      .post(`/channels/${channel.body.id}/messages`, { content: `<@agent:${ids.po}> cria a issue de SSO` })
      .expect(201);

    const message = await waitFor(() =>
      prisma.message.findFirst({ where: { channelId: channel.body.id, agentId: ids.po, status: 'DONE' }, include: { approvals: true } }),
    );
    expect(message.content).toBe('Achei a NOW-1 e preparei a nova issue; falta aprovar.');
    expect(message.approvals).toHaveLength(1);
    expect(message.approvals[0]).toMatchObject({ status: 'PENDING', summary: 'Criar Task em NOW: “Critérios do SSO”', requestedForId: ids.ana });

    // As ferramentas foram oferecidas e o resultado da busca voltou para o modelo.
    const second = llm.calls.at(-2)!;
    expect(llm.calls.at(-3)!.tools?.map((t) => t.function.name)).toEqual(['jira_search', 'jira_get_issue', 'jira_create_issue', 'jira_add_comment']);
    const toolResult = second.messages.find((m) => m.role === 'tool')!;
    expect(toolResult.content).toContain('NOW-1');
    expect(jiraCalls.slice(created).some((c) => c.method === 'POST')).toBe(false); // nada criado ainda

    const id = message.approvals[0].id;
    const dto = await as('ana').post(`/approvals/${id}/approve`).expect(200);
    expect(dto.body.approvals[0]).toMatchObject({ status: 'APPROVED', result: { key: 'NOW-99', url: `${jiraUrl}/browse/NOW-99` } });
    const post = jiraCalls.find((c) => c.method === 'POST' && c.path === '/rest/api/3/issue')!;
    expect(post.body).toMatchObject({ fields: { project: { key: 'NOW' }, summary: 'Critérios do SSO', issuetype: { name: 'Task' } } });

    // Segundo clique não cria de novo.
    await as('pedro').post(`/approvals/${id}/approve`).expect(200);
    expect(jiraCalls.filter((c) => c.method === 'POST' && c.path === '/rest/api/3/issue')).toHaveLength(1);
  });

  it('só quem chamou o agente ou um admin aprova; recusar não executa', async () => {
    const channel = await as('pedro').post('/channels', { name: `e2e-int2-${Date.now().toString(36)}`, kind: 'PRIVATE', memberIds: [ids.ana] }).expect(201);
    channels.push(channel.body.id);
    rounds = [{ tools: [{ name: 'jira_add_comment', args: { key: 'NOW-1', body: 'Revisado' } }] }, { text: '' }];
    await as('pedro').post(`/channels/${channel.body.id}/messages`, { content: `<@agent:${ids.po}> comenta na NOW-1` }).expect(201);
    const message = await waitFor(() =>
      prisma.message.findFirst({ where: { channelId: channel.body.id, agentId: ids.po, status: 'DONE' }, include: { approvals: true } }),
    );
    expect(message.content).toContain('só acontece depois que alguém aprovar');
    const id = message.approvals[0].id;
    await as('ana').post(`/approvals/${id}/approve`).expect(403); // Ana não é admin nem chamou o agente
    const dto = await as('pedro').post(`/approvals/${id}/reject`).expect(200);
    expect(dto.body.approvals[0]).toMatchObject({ status: 'REJECTED', decidedById: ids.pedro });
    expect(jiraCalls.some((c) => c.path.endsWith('/comment'))).toBe(false);
  });

  it('desligar o Jira volta para as tarefas nativas e tira as ferramentas', async () => {
    await as('pedro').patch('/integrations/jira', { enabled: false }).expect(200);
    const list = await as('pedro').get('/tasks').expect(200);
    expect(list.body.provider.key).toBe('native');
    const catalog = await as('pedro').get('/integrations').expect(200);
    expect(catalog.body.find((i: { key: string }) => i.key === 'jira')).toMatchObject({ enabled: false, configured: true });
  });
});
