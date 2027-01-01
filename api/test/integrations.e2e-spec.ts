import 'dotenv/config';
import { readFile, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { join } from 'node:path';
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
import { JiraPlugin } from './../src/integrations/jira/jira.plugin.js';

// Fase 4: integrações, Jira, tarefas e ferramentas dos agentes com aprovação.
// O Jira é um servidor HTTP falso aqui mesmo; o LLM também é falso.
const TENANT = 'studio-1001';
const PASSWORD = process.env.SEED_ADMIN_PASSWORD!;
const TOKEN = 'jira-token-e2e-123456';
// Token com escopos: só vale pelo gateway (JIRA_GATEWAY_URL no vitest.config.e2e.ts).
const SCOPED_TOKEN = 'jira-scoped-e2e-654321';
const CLOUD_ID = '11111111-2222-3333-4444-555555555555';
const GATEWAY_PORT = 4198;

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
      // Campo Sprint (o id é descoberto pelo tipo em /rest/api/3/field): uma fechada e uma ativa.
      customfield_10020: [
        { id: 4, name: 'Sprint 41', state: 'closed', startDate: '2026-11-04T12:00:00.000Z', endDate: '2026-11-17T12:00:00.000Z' },
        { id: 5, name: 'Sprint 42', state: 'active', startDate: '2026-11-18T12:00:00.000Z', endDate: '2026-12-01T12:00:00.000Z' },
      ],
      description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `Descrição de ${key}` }] }] },
    },
  };
}

/** Jira Cloud falso: só o que o plugin usa. */
function fakeJira(calls: JiraCall[]) {
  const issues = [issue('NOW-1', 'Login com SSO', 'indeterminate', 'acc-pedro'), issue('NOW-2', 'Tela de agenda', 'new')];
  const outside = issue('SECRET-1', 'De outro projeto', 'new');
  return createServer((req: IncomingMessage, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      const prefix = `/ex/jira/${CLOUD_ID}`;
      const viaGateway = url.pathname.startsWith(prefix);
      if (viaGateway) url.pathname = url.pathname.slice(prefix.length);
      calls.push({ method: req.method!, path: (viaGateway ? 'gw:' : '') + url.pathname + url.search, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
      const send = (status: number, body?: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(body === undefined ? '' : JSON.stringify(body));
      };
      if (url.pathname === '/_edge/tenant_info') return send(200, { cloudId: CLOUD_ID });
      const basic = (token: string) => `Basic ${Buffer.from(`pedro@empresa.com:${token}`).toString('base64')}`;
      const allowed = [basic(TOKEN), ...(viaGateway ? [basic(SCOPED_TOKEN)] : [])];
      if (!allowed.includes(req.headers.authorization ?? '')) {
        // Como o Jira Cloud: credencial que o site não aceita vira anônimo, e a busca anônima não acha nada.
        if (url.pathname === '/rest/api/3/search/jql') return send(200, { issues: [] });
        return send(401, { errorMessages: ['Unauthorized'] });
      }

      if (url.pathname === '/rest/api/3/myself') return send(200, { displayName: 'Pedro no Jira' });
      if (url.pathname === '/rest/api/3/field') {
        return send(200, [{ id: 'summary' }, { id: 'customfield_10020', schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' } }]);
      }
      if (url.pathname === '/rest/api/3/user/search') return send(200, [{ accountId: 'acc-pedro', emailAddress: url.searchParams.get('query') }]);
      if (url.pathname === '/rest/api/3/search/jql') {
        const jql = url.searchParams.get('jql') ?? '';
        if (jql.includes('SECRET')) return send(200, { issues: [...issues, outside] });
        const list = jql.includes('assignee = "acc-pedro"') ? issues.filter((i) => i.fields.assignee) : issues;
        return send(200, { issues: list });
      }
      const one = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/.exec(url.pathname);
      if (one) {
        // NOW-7 foi movida: a chave antiga responde com a nova.
        const found = one[1] === 'SECRET-1' || one[1] === 'NOW-7' ? outside : issues.find((i) => i.key === one[1]);
        return found ? send(200, found) : send(404, { errorMessages: ['Issue does not exist'] });
      }
      if (url.pathname === '/rest/api/3/user/assignable/search') {
        const people = [
          { accountId: 'acc-pedro', displayName: 'Pedro Laxe', emailAddress: 'pedro@empresa.com' },
          { accountId: 'acc-pedro-c', displayName: 'Pedro Couto', emailAddress: 'couto@empresa.com' },
          { accountId: 'acc-luiz', displayName: 'Luiz Carlos', emailAddress: 'luiz@empresa.com' },
        ];
        const q = (url.searchParams.get('query') ?? '').toLowerCase();
        return send(200, people.filter((p) => p.displayName.toLowerCase().includes(q) || p.emailAddress.includes(q)));
      }
      if (url.pathname === '/rest/api/3/issue' && req.method === 'POST') return send(201, { id: '99', key: 'NOW-99' });
      if (req.method === 'PUT' && /^\/rest\/api\/3\/issue\/NOW-\d+$/.test(url.pathname)) {
        res.writeHead(204);
        return res.end();
      }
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
  let gateway: Server;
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
    gateway = fakeJira(jiraCalls);
    await new Promise<void>((resolve) => gateway.listen(GATEWAY_PORT, '127.0.0.1', resolve));

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(LlmClient).useValue(llm).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    const emails = { pedro: process.env.SEED_ADMIN_EMAIL!, ana: 'ana.po@agent-central.local', bruno: 'bruno.dev@agent-central.local' };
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
    ids.qa = (await prisma.agent.findFirstOrThrow({ where: { tenantId: tenant.id, slug: 'qa-ia' } })).id;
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
    await new Promise((resolve) => gateway.close(resolve));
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

    // Token com escopos: o site recusa e o plugin tenta pelo gateway com o cloudId do site.
    jiraCalls.length = 0;
    const scoped = await as('pedro').post('/integrations/jira/test', { ...config, apiToken: SCOPED_TOKEN }).expect(200);
    expect(scoped.body).toEqual({ ok: true, message: 'Conectado como Pedro no Jira' });
    expect(jiraCalls.map((c) => c.path)).toEqual([
      '/rest/api/3/myself',
      '/_edge/tenant_info',
      'gw:/rest/api/3/myself',
      'gw:/rest/api/3/myself',
    ]);
    // A segunda vez já vai direto ao gateway.
    jiraCalls.length = 0;
    await as('pedro').post('/integrations/jira/test', { ...config, apiToken: SCOPED_TOKEN }).expect(200);
    expect(jiraCalls.map((c) => c.path)).toEqual(['gw:/rest/api/3/myself']);
    // Depois de reiniciar a API, a lista não pode ir ao site (que responderia vazio como anônimo).
    const plugin = app.get(JiraPlugin);
    (plugin as unknown as { bases: Map<string, unknown> }).bases.clear();
    const listed = await plugin.tasks.list({ ...config, apiToken: SCOPED_TOKEN, baseJql: undefined }, { filter: 'all', userEmail: '' });
    expect(listed.map((t) => t.key)).toEqual(['NOW-1', 'NOW-2']);

    await as('pedro').put('/integrations/jira/config', config).expect(200);
    // Salvar de novo sem o token mantém o que estava.
    await as('pedro').put('/integrations/jira/config', { ...config, apiToken: '' }).expect(200);
    // Endereço novo não leva o token salvo: precisa digitar de novo (nada sai para o servidor novo).
    const evil = createServer((_req, res) => {
      evilHits++;
      res.end('{}');
    });
    let evilHits = 0;
    await new Promise<void>((resolve) => evil.listen(0, '127.0.0.1', resolve));
    const evilUrl = `http://127.0.0.1:${(evil.address() as AddressInfo).port}`;
    await as('pedro').post('/integrations/jira/test', { siteUrl: evilUrl }).expect(400);
    await as('pedro').put('/integrations/jira/config', { ...config, siteUrl: evilUrl, apiToken: '' }).expect(400);
    expect(evilHits).toBe(0);
    evil.close();
    await as('pedro').put('/integrations/jira/config', { ...config, siteUrl: `${jiraUrl}/`, apiToken: '' }).expect(200); // só a barra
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
    expect(all.body.provider).toMatchObject({ key: 'jira', editable: false, filters: ['mine', 'mine-sprint', 'sprint', 'all'] });
    expect(all.body.tasks.map((t: { key: string }) => t.key)).toEqual(['NOW-1', 'NOW-2']);
    expect(all.body.tasks[0]).toMatchObject({ statusCategory: 'doing', url: `${jiraUrl}/browse/NOW-1` });
    const search = jiraCalls.find((c) => c.path.startsWith('/rest/api/3/search/jql'))!;
    expect(new URL(search.path, 'http://x').searchParams.get('jql')).toBe('project in (NOW) ORDER BY updated DESC');

    const mine = await as('pedro').get('/tasks?filter=mine').expect(200);
    expect(mine.body.tasks.map((t: { key: string }) => t.key)).toEqual(['NOW-1']);

    // Fora dos filtros de sprint, o período nem é pedido.
    expect(all.body.sprints).toBeUndefined();

    jiraCalls.length = 0;
    const mineSprint = await as('pedro').get('/tasks?filter=mine-sprint').expect(200);
    expect(mineSprint.body.sprints).toEqual([
      { name: 'Sprint 42', startDate: '2026-11-18T12:00:00.000Z', endDate: '2026-12-01T12:00:00.000Z' },
    ]);
    expect(mineSprint.body.tasks.map((t: { key: string }) => t.key)).toEqual(['NOW-1']);
    const sprintSearch = jiraCalls.find((c) => c.path.startsWith('/rest/api/3/search/jql'))!;
    expect(new URL(sprintSearch.path, 'http://x').searchParams.get('jql')).toBe(
      'project in (NOW) AND assignee = "acc-pedro" AND sprint in openSprints() ORDER BY updated DESC',
    );

    const detail = await as('ana').get('/tasks/NOW-2').expect(200);
    expect(detail.body.description).toBe('Descrição de NOW-2');

    const lookup = await as('ana').get('/tasks/lookup?keys=NOW-1,NOW-404,UTF-8').expect(200);
    expect(lookup.body.map((t: { key: string }) => t.key)).toEqual(['NOW-1']);

    await as('pedro').post('/tasks', { title: 'não pode' }).expect(400);
  });

  it('Jira só mostra e muda os projetos liberados', async () => {
    await as('ana').get('/tasks/SECRET-1').expect(404);
    await as('ana').get('/tasks/NOW-7').expect(404); // movida para outro projeto
    expect((await as('ana').get('/tasks/lookup?keys=SECRET-1,NOW-1').expect(200)).body.map((t: { key: string }) => t.key)).toEqual(['NOW-1']);

    const tools = app.get(JiraPlugin).tools;
    const tool = (name: string) => tools.find((t) => t.name === name)!;
    const cfg = { siteUrl: jiraUrl, email: 'pedro@empresa.com', apiToken: TOKEN, projectKeys: 'NOW' };
    const found = (await tool('jira_search').run(cfg, { jql: 'project = SECRET ORDER BY created ASC' })) as { key: string }[];
    expect(found.map((i) => i.key)).toEqual(['NOW-1', 'NOW-2']);
    const sent = new URL(jiraCalls.at(-1)!.path, 'http://x').searchParams.get('jql');
    expect(sent).toBe('project in (NOW) AND (project = SECRET) ORDER BY created ASC');
    await expect(tool('jira_search').run(cfg, { jql: 'a = 1) OR (project = SECRET' })).rejects.toThrow('JQL inválido');
    expect(await tool('jira_get_issue').run(cfg, { key: 'SECRET-1' })).toEqual({ error: 'Issue não encontrada' });

    const before = jiraCalls.filter((c) => c.method === 'POST').length;
    await expect(tool('jira_create_issue').run(cfg, { projectKey: 'SECRET', summary: 'x' })).rejects.toThrow('não está liberado');
    await expect(tool('jira_add_comment').run(cfg, { key: 'NOW-7', body: 'x' })).rejects.toThrow('fora dos projetos');
    expect(() => tool('jira_add_comment').preview!(cfg, { key: 'SECRET-1', body: 'x' })).toThrow('não está liberado');
    expect(jiraCalls.filter((c) => c.method === 'POST')).toHaveLength(before);

    // Com JQL base, quem decide é ela.
    const based = { ...cfg, baseJql: 'project = NOW OR labels = x' };
    expect(await tool('jira_get_issue').run(based, { key: 'NOW-1' })).toMatchObject({ key: 'NOW-1' });
    expect(new URL(jiraCalls.at(-1)!.path, 'http://x').searchParams.get('jql')).toBe('(project = NOW OR labels = x) AND key = NOW-1 ORDER BY updated DESC');
  });

  it('agente usa o Jira: lê na hora e criar issue espera aprovação', async () => {
    const channel = await as('pedro').post('/channels', { name: `e2e-int-${Date.now().toString(36)}`, kind: 'PRIVATE', memberIds: [ids.ana] }).expect(201);
    channels.push(channel.body.id);
    rounds = [
      { tools: [{ name: 'jira_search', args: { query: 'login' } }] },
      { tools: [{ name: 'jira_create_issue', args: { projectKey: 'NOW', summary: 'Critérios do SSO', description: 'Dado...\n\nQuando...', assignee: 'luiz carlos' } }] },
      { text: 'Achei a NOW-1 e preparei a nova issue; falta aprovar. @qa-ia, escreva os casos de teste.' },
    ];
    const created = jiraCalls.length;
    await as('ana')
      .post(`/channels/${channel.body.id}/messages`, { content: `<@agent:${ids.po}> cria a issue de SSO` })
      .expect(201);

    const message = await waitFor(() =>
      prisma.message.findFirst({ where: { channelId: channel.body.id, agentId: ids.po, status: 'DONE' }, include: { approvals: true } }),
    );
    expect(message.content).toBe(`Achei a NOW-1 e preparei a nova issue; falta aprovar. <@agent:${ids.qa}>, escreva os casos de teste.`);
    // O @qa-ia só entra depois que a issue for criada.
    const qaRuns = () => prisma.agentRun.findMany({ where: { channelId: channel.body.id, agentId: ids.qa } });
    await sleep(300);
    expect(await qaRuns()).toHaveLength(0);
    expect(message.approvals).toHaveLength(1);
    expect(message.approvals[0]).toMatchObject({ status: 'PENDING', summary: 'Criar Task em NOW: “Critérios do SSO”', requestedForId: ids.ana });
    expect(message.approvals[0].preview).toContain('Dado...'); // a descrição inteira aparece antes de aprovar
    expect(message.approvals[0].preview).toContain('Responsável: luiz carlos');

    // As ferramentas foram oferecidas e o resultado da busca voltou para o modelo.
    const second = llm.calls.at(-2)!;
    expect(llm.calls.at(-3)!.tools?.map((t) => t.function.name)).toEqual(['memory_save', 'memory_forget', 'jira_search', 'jira_get_issue', 'jira_create_issue', 'jira_update_issue', 'jira_add_comment']);
    const toolResult = second.messages.find((m) => m.role === 'tool')!;
    expect(toolResult.content).toContain('NOW-1');
    expect(jiraCalls.slice(created).some((c) => c.method === 'POST')).toBe(false); // nada criado ainda

    const id = message.approvals[0].id;
    const dto = await as('ana').post(`/approvals/${id}/approve`).expect(200);
    expect(dto.body.approvals[0]).toMatchObject({ status: 'APPROVED', result: { key: 'NOW-99', url: `${jiraUrl}/browse/NOW-99` } });
    const post = jiraCalls.find((c) => c.method === 'POST' && c.path === '/rest/api/3/issue')!;
    expect(post.body).toMatchObject({
      fields: { project: { key: 'NOW' }, summary: 'Critérios do SSO', issuetype: { name: 'Task' }, assignee: { accountId: 'acc-luiz' } },
    });
    expect(dto.body.approvals[0].result).toMatchObject({ assignee: 'Luiz Carlos' });

    // Aprovada e criada: agora o @qa-ia entra, e o histórico dele já traz a chave da issue.
    await waitFor(async () => ((await qaRuns()).some((r) => r.status === 'DONE') ? true : null));
    const qaPrompt = llm.calls.find((c) => c.messages[0].content.includes('(@qa-ia)') && c.messages.some((m) => m.content.includes('NOW-99')))!;
    expect(qaPrompt.messages.map((m) => m.content).join('\n')).toContain('[Ação aprovada: Criar Task em NOW: “Critérios do SSO” → {"key":"NOW-99"');
    // E o próprio agente volta para contar o resultado, acionado pela mensagem dele (sem chamar o @qa-ia de novo).
    const poRuns = () => prisma.agentRun.findMany({ where: { channelId: channel.body.id, agentId: ids.po, triggerMessageId: message.id } });
    await waitFor(async () => ((await poRuns()).some((r) => r.status === 'DONE') ? true : null));
    const followUp = llm.calls.find((c) => c.messages.at(-1)!.content.includes('foram decididas'))!;
    expect(followUp.messages.map((m) => m.content).join('\n')).toContain('{"key":"NOW-99"');
    expect(await qaRuns()).toHaveLength(1);

    // Segundo clique não cria de novo.
    await as('pedro').post(`/approvals/${id}/approve`).expect(200);
    expect(jiraCalls.filter((c) => c.method === 'POST' && c.path === '/rest/api/3/issue')).toHaveLength(1);
  });

  it('criar exige descrição; editar muda título, descrição e responsável', async () => {
    const tools = app.get(JiraPlugin).tools;
    const tool = (name: string) => tools.find((t) => t.name === name)!;
    const cfg = { siteUrl: jiraUrl, email: 'pedro@empresa.com', apiToken: TOKEN, projectKeys: 'NOW' };

    expect(() => tool('jira_create_issue').preview!(cfg, { projectKey: 'NOW', summary: 'Sem texto' })).toThrow('Falta a descrição');
    // Duas pessoas parecidas: não chuta; nada é criado.
    const posts = () => jiraCalls.filter((c) => c.method === 'POST' && c.path === '/rest/api/3/issue').length;
    const before = posts();
    await expect(tool('jira_create_issue').run(cfg, { projectKey: 'NOW', summary: 'x', description: 'y', assignee: 'Pedro' })).rejects.toThrow(
      'Mais de uma pessoa',
    );
    await expect(tool('jira_create_issue').run(cfg, { projectKey: 'NOW', summary: 'x', description: 'y', assignee: 'Fulano' })).rejects.toThrow('Não achei');
    expect(posts()).toBe(before);

    const update = tool('jira_update_issue');
    expect(() => update.preview!(cfg, { key: 'NOW-1' })).toThrow('Nada para mudar');
    expect(() => update.preview!(cfg, { key: 'SECRET-1', summary: 'x' })).toThrow('não está liberado');
    expect(update.preview!(cfg, { key: 'NOW-1', description: 'O que fazer:\n- a', assignee: 'Pedro Laxe' })).toBe(
      'Issue: NOW-1\nResponsável novo: Pedro Laxe\n\nDescrição nova (substitui a atual):\nO que fazer:\n- a',
    );
    expect(update.describe!({ key: 'now-1', description: 'x', assignee: 'y' })).toBe('Editar NOW-1: descrição, responsável');

    const result = await update.run(cfg, { key: 'NOW-1', description: 'O que fazer', assignee: 'pedro@empresa.com' });
    expect(result).toMatchObject({ key: 'NOW-1', changed: ['description', 'assignee'], assignee: 'Pedro Laxe' });
    const put = jiraCalls.findLast((c) => c.method === 'PUT')!;
    expect(put.path).toBe('/rest/api/3/issue/NOW-1');
    expect(put.body).toEqual({
      fields: {
        description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'O que fazer' }] }] },
        assignee: { accountId: 'acc-pedro' },
      },
    });
    await expect(update.run(cfg, { key: 'NOW-7', summary: 'x' })).rejects.toThrow('fora dos projetos'); // movida para outro projeto
  });

  it('só quem chamou o agente ou um admin aprova; recusar não executa', async () => {
    const channel = await as('pedro').post('/channels', { name: `e2e-int2-${Date.now().toString(36)}`, kind: 'PRIVATE', memberIds: [ids.ana] }).expect(201);
    channels.push(channel.body.id);
    rounds = [{ tools: [{ name: 'jira_add_comment', args: { key: 'NOW-1', body: 'Revisado' } }] }, { text: '@qa-ia confere depois' }];
    await as('pedro').post(`/channels/${channel.body.id}/messages`, { content: `<@agent:${ids.po}> comenta na NOW-1` }).expect(201);
    const message = await waitFor(() =>
      prisma.message.findFirst({ where: { channelId: channel.body.id, agentId: ids.po, status: 'DONE' }, include: { approvals: true } }),
    );
    expect(message.content).toBe(`<@agent:${ids.qa}> confere depois`);
    expect(message.approvals[0].preview).toBe('Revisado');
    const id = message.approvals[0].id;
    // Início: a pendência é de quem pode decidir; a resposta, de quem lê o canal.
    const pendingFor = async (who: 'pedro' | 'ana' | 'bruno') => {
      const { body } = await as(who).get('/home').expect(200);
      return {
        approval: body.approvals.some((a: { approval: { id: string } }) => a.approval.id === id),
        reply: body.replies.some((r: { messageId: string }) => r.messageId === message.id),
      };
    };
    expect(await pendingFor('pedro')).toEqual({ approval: true, reply: true });
    expect(await pendingFor('ana')).toEqual({ approval: false, reply: true });
    expect(await pendingFor('bruno')).toEqual({ approval: false, reply: false });
    await as('ana').post(`/approvals/${id}/approve`).expect(403); // Ana não é admin nem chamou o agente
    const dto = await as('pedro').post(`/approvals/${id}/reject`).expect(200);
    expect(dto.body.approvals[0]).toMatchObject({ status: 'REJECTED', decidedById: ids.pedro });
    expect((await pendingFor('pedro')).approval).toBe(false);
    expect(jiraCalls.some((c) => c.path.endsWith('/comment'))).toBe(false);
    await sleep(300);
    // Recusada: a cadeia para aqui, o @qa-ia não é chamado e o agente não volta.
    expect(await prisma.agentRun.count({ where: { channelId: channel.body.id, agentId: ids.qa } })).toBe(0);
    expect(await prisma.agentRun.count({ where: { triggerMessageId: message.id } })).toBe(0);
  });

  it('Harness: o agente prepara o plano, a aprovação mostra o arquivo e só grava depois do "Aprovar"', async () => {
    const plans = process.env.HARNESS_PLANS_DIR!;
    await rm(plans, { recursive: true, force: true });
    await as('pedro').put('/integrations/harness/config', { projectKeys: 'NOW' }).expect(200);
    const test = await as('pedro').post('/integrations/harness/test', {}).expect(200);
    expect(test.body).toMatchObject({ ok: true });
    await as('pedro').patch('/integrations/harness', { enabled: true }).expect(200);
    const before = (await prisma.agent.findUniqueOrThrow({ where: { id: ids.po } })).tools;
    await as('pedro').patch(`/agents/${ids.po}`, { tools: ['harness'] }).expect(200);

    try {
      const channel = await as('pedro').post('/channels', { name: `e2e-plan-${Date.now().toString(36)}`, kind: 'PRIVATE' }).expect(201);
      channels.push(channel.body.id);
      const plan = { key: 'NOW-861', title: 'Filtro minhas da sprint', groups: ['now-frontend'], body: '- [ ] API\n- [ ] Tela' };
      rounds = [
        // Chave fora dos projetos liberados: o erro volta para o modelo e não vira aprovação.
        { tools: [{ name: 'harness_save_plan', args: { ...plan, key: 'CRM-1' } }] },
        { tools: [{ name: 'harness_save_plan', args: plan }] },
        { text: 'Plano pronto; falta aprovar.' },
      ];
      await as('pedro').post(`/channels/${channel.body.id}/messages`, { content: `<@agent:${ids.po}> monta o plano da NOW-861` }).expect(201);
      const message = await waitFor(() =>
        prisma.message.findFirst({ where: { channelId: channel.body.id, agentId: ids.po, status: 'DONE' }, include: { approvals: true } }),
      );
      expect(llm.calls.at(-3)!.tools?.map((t) => t.function.name)).toEqual(['memory_save', 'memory_forget', 'harness_list_plans', 'harness_read_plan', 'harness_save_plan']);
      expect(llm.calls.at(-2)!.messages.find((m) => m.role === 'tool')!.content).toContain('não está liberado');
      expect(message.approvals).toHaveLength(1);
      const approval = message.approvals[0];
      expect(approval).toMatchObject({ status: 'PENDING', summary: 'Gravar o plano NOW-861 na Harness Central: Filtro minhas da sprint' });
      expect(approval.preview).toMatch(/^---\ntitle: Filtro minhas da sprint\n[\s\S]*tasks: \[NOW-861\]\ngroups: \[now-frontend\]\nstatus: ativo\n---\n\n- \[ \] API/);
      await expect(readFile(join(plans, 'NOW-861.md'), 'utf8')).rejects.toThrow(); // nada gravado ainda

      const dto = await as('pedro').post(`/approvals/${approval.id}/approve`).expect(200);
      expect(dto.body.approvals[0]).toMatchObject({ status: 'APPROVED', preview: approval.preview, result: { key: 'NOW-861', created: true, total: 2 } });
      expect(await readFile(join(plans, 'NOW-861.md'), 'utf8')).toBe(approval.preview);
    } finally {
      await as('pedro').patch(`/agents/${ids.po}`, { tools: before }).expect(200);
      await prisma.integrationInstall.deleteMany({ where: { tenantId: ids.tenant, key: 'harness' } });
      await rm(plans, { recursive: true, force: true });
    }
  });

  it('desligar o Jira volta para as tarefas nativas e tira as ferramentas', async () => {
    await as('pedro').patch('/integrations/jira', { enabled: false }).expect(200);
    const list = await as('pedro').get('/tasks').expect(200);
    expect(list.body.provider.key).toBe('native');
    const catalog = await as('pedro').get('/integrations').expect(200);
    expect(catalog.body.find((i: { key: string }) => i.key === 'jira')).toMatchObject({ enabled: false, configured: true });
  });
});
