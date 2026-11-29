import 'dotenv/config';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { AgentToolsService } from './../src/agents/agent-tools.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Azure DevOps falso (porta fixa: AZURE_DEVOPS_URL no vitest.config.e2e.ts). Nunca o real.
const TENANT = 'studio-1001';
const PASSWORD = process.env.SEED_ADMIN_PASSWORD!;
const PAT = 'pat-azure-e2e-0123456789abcdef';
const PORT = 4197;

interface Call {
  method: string;
  path: string;
  body: { query?: string } | null;
}

function workItem(id: number, title: string, state: string, assignee?: string) {
  return {
    id,
    fields: {
      'System.TeamProject': 'AReCO',
      'System.Title': title,
      'System.State': state,
      'System.WorkItemType': 'User Story',
      'System.AssignedTo': assignee ? { displayName: 'Pedro no Azure', uniqueName: assignee } : undefined,
      'System.ChangedDate': '2026-11-28T10:00:00Z',
      'Microsoft.VSTS.Common.Priority': 2,
      'System.Description': '<p>Dado o filtro &amp; a sprint</p><ul><li>passo 1</li></ul>',
    },
  };
}

function fakeAzure(calls: Call[]) {
  const items = [workItem(101, 'Filtro por sprint', 'Active', 'pedro@empresa.com'), workItem(102, 'Tela de agenda', 'New')];
  return createServer((req: IncomingMessage, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      calls.push({ method: req.method!, path: decodeURIComponent(url.pathname) + url.search, body: raw ? JSON.parse(raw) : null });
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(body));
      };
      // Como o Azure DevOps de verdade: PAT ruim vira 203 com a página de login em HTML.
      if (req.headers.authorization !== `Basic ${Buffer.from(`:${PAT}`).toString('base64')}`) {
        res.writeHead(203, { 'Content-Type': 'text/html' });
        return res.end('<html>Sign in</html>');
      }
      const path = decodeURIComponent(url.pathname);
      if (path === '/ARECO/_apis/projects/AReCO') return send(200, { name: 'AReCO' });
      if (path === '/ARECO/AReCO/Time Now/_apis/work/teamsettings/iterations' && url.searchParams.get('$timeframe') === 'current') {
        return send(200, { value: [{ name: 'Sprint 12', attributes: { startDate: '2026-11-24T00:00:00Z', finishDate: '2026-12-05T00:00:00Z' } }] });
      }
      if (/^\/ARECO\/AReCO(\/Time Now)?\/_apis\/wit\/wiql$/.test(path)) return send(200, { workItems: [{ id: 101 }, { id: 102 }] });
      if (path === '/ARECO/_apis/wit/workitems') {
        const ids = (url.searchParams.get('ids') ?? '').split(',').map(Number);
        return send(200, { value: [...items].reverse().filter((w) => ids.includes(w.id)) }); // fora de ordem de propósito
      }
      const one = /^\/ARECO\/_apis\/wit\/workitems\/(\d+)$/.exec(path);
      if (one) {
        const found = items.find((w) => w.id === Number(one[1]));
        return found ? send(200, found) : send(404, { message: 'não existe' });
      }
      if (path === '/ARECO/AReCO/_apis/git/repositories') {
        return send(200, { count: 1, value: [{ name: 'now.front', defaultBranch: 'refs/heads/main', webUrl: 'http://x/now.front' }] });
      }
      if (path === '/ARECO/AReCO/_apis/git/pullrequests') {
        return send(200, {
          value: [
            {
              pullRequestId: 7,
              title: 'NOW-861 filtro da sprint',
              status: 'active',
              sourceRefName: 'refs/heads/feat/NOW-861-filtro',
              targetRefName: 'refs/heads/main',
              mergeStatus: 'conflicts',
              creationDate: '2026-11-28T09:00:00Z',
              createdBy: { displayName: 'Pedro' },
              reviewers: [{ displayName: 'Ana', vote: 10, isRequired: true }],
              repository: { name: 'now.front' },
            },
          ],
        });
      }
      send(404, { message: 'rota falsa não existe' });
    });
  });
}

describe('Azure DevOps (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let azure: Server;
  const calls: Call[] = [];
  let token = '';
  let tenantId = '';
  let savedSource: string | null = null;
  let savedJira: Awaited<ReturnType<PrismaService['integrationInstall']['findUnique']>> = null;

  const put = (path: string, body: object) => http.put(`/api${path}`).auth(token, { type: 'bearer' }).set('x-tenant', TENANT).send(body);
  const post = (path: string, body: object) => http.post(`/api${path}`).auth(token, { type: 'bearer' }).set('x-tenant', TENANT).send(body);
  const get = (path: string) => http.get(`/api${path}`).auth(token, { type: 'bearer' }).set('x-tenant', TENANT);
  const config = { organization: 'ARECO', project: 'AReCO', pat: PAT, readTasks: false, readRepos: false, readPrs: true };

  beforeAll(async () => {
    azure = fakeAzure(calls);
    await new Promise<void>((resolve) => azure.listen(PORT, '127.0.0.1', resolve));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
    const login = await http.post('/api/auth/login').send({ email: process.env.SEED_ADMIN_EMAIL, password: PASSWORD }).expect(200);
    token = login.body.accessToken;
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug: TENANT } });
    tenantId = tenant.id;
    savedSource = tenant.tasksSource;
    // Sem Jira durante o teste (a fonte "automático" seria ele); o que existia volta no fim.
    savedJira = await prisma.integrationInstall.findUnique({ where: { tenantId_key: { tenantId, key: 'jira' } } });
    await prisma.integrationInstall.deleteMany({ where: { tenantId, key: { in: ['azure-devops', 'jira'] } } });
  });

  afterAll(async () => {
    await prisma.integrationInstall.deleteMany({ where: { tenantId, key: 'azure-devops' } });
    if (savedJira) await prisma.integrationInstall.create({ data: savedJira });
    await prisma.tenant.update({ where: { id: tenantId }, data: { tasksSource: savedSource } });
    await app.close();
    await new Promise((resolve) => azure.close(resolve));
  });

  it('só PRs: as ferramentas seguem o que foi escolhido e as tarefas continuam nativas', async () => {
    await post('/integrations/azure-devops/test', { ...config, readPrs: false }).expect(200).expect(({ body }) => {
      expect(body).toMatchObject({ ok: false, message: expect.stringContaining('Ligue pelo menos uma opção') });
    });
    const wrong = await post('/integrations/azure-devops/test', { ...config, pat: 'pat-errado-0123456789abcdef' }).expect(200);
    expect(wrong.body).toEqual({ ok: false, message: 'O Azure DevOps recusou o token (PAT inválido, vencido ou de outra organização).' });
    const ok = await post('/integrations/azure-devops/test', config).expect(200);
    expect(ok.body).toEqual({ ok: true, message: 'Conectado ao projeto AReCO (1 repositórios)' });

    await put('/integrations/azure-devops/config', config).expect(200);
    await http.patch('/api/integrations/azure-devops').auth(token, { type: 'bearer' }).set('x-tenant', TENANT).send({ enabled: true }).expect(200);
    const entry = (await get('/integrations').expect(200)).body.find((i: { key: string }) => i.key === 'azure-devops');
    expect(entry.capabilities.tasks).toBe(false);
    expect(entry.capabilities.tools.map((t: { name: string }) => t.name)).toEqual(['azdo_list_prs', 'azdo_get_pr']);
    expect(entry.values).not.toHaveProperty('pat');

    const source = await get('/integrations/tasks-source').expect(200);
    expect(source.body).toMatchObject({ source: 'auto', options: [], effective: { key: 'native' } });
    expect((await get('/tasks').expect(200)).body.provider.key).toBe('native');

    // O agente recebe só as ferramentas de PR, e o resultado vem resumido.
    const box = await app.get(AgentToolsService).toolbox(tenantId, ['azure-devops']);
    expect([...box.tools.keys()]).toEqual(['azdo_list_prs', 'azdo_get_pr']);
    const bound = box.tools.get('azdo_list_prs')!;
    const prs = (await bound.tool.run(bound.config, { query: 'now-861' })) as Record<string, unknown>[];
    expect(prs).toEqual([
      expect.objectContaining({ id: 7, repo: 'now.front', branch: 'feat/NOW-861-filtro', target: 'main', conflict: true, reviewers: [{ name: 'Ana', vote: 'aprovou', required: true }] }),
    ]);
  });

  it('com tarefas: vira a fonte da página Tarefas (WIQL), e a empresa escolhe a fonte', async () => {
    await put('/integrations/azure-devops/config', { ...config, readTasks: true, team: 'Time Now', areaPath: "AReCO\\Now's" }).expect(200);
    expect((await get('/integrations/tasks-source').expect(200)).body).toMatchObject({
      source: 'auto',
      options: [{ key: 'azure-devops', name: 'Azure DevOps' }],
      effective: { key: 'azure-devops' },
    });

    calls.length = 0;
    const all = await get('/tasks?filter=all').expect(200);
    expect(all.body.provider).toMatchObject({ key: 'azure-devops', editable: false, filters: ['mine', 'mine-sprint', 'sprint', 'all'] });
    expect(all.body.tasks.map((t: { key: string }) => t.key)).toEqual(['#101', '#102']); // na ordem da WIQL
    expect(all.body.tasks[0]).toMatchObject({ statusCategory: 'doing', priority: 'P2', url: `http://127.0.0.1:${PORT}/ARECO/AReCO/_workitems/edit/101` });
    expect(all.body.tasks[1].statusCategory).toBe('todo');
    const wiql = calls.find((c) => c.path.includes('/wit/wiql'))!;
    expect(wiql.body?.query).toBe(
      "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.AreaPath] UNDER 'AReCO\\Now''s' AND [System.State] <> 'Removed' ORDER BY [System.ChangedDate] DESC",
    );

    // Minhas da sprint: responsável pelo e-mail e @CurrentIteration pelo time.
    calls.length = 0;
    const mineSprint = await get('/tasks?filter=mine-sprint').expect(200);
    expect(mineSprint.body.sprints).toEqual([{ name: 'Sprint 12', startDate: '2026-11-24T00:00:00Z', endDate: '2026-12-05T00:00:00Z' }]);
    const sprint = calls.find((c) => c.path.includes('/wit/wiql'))!;
    expect(sprint.path.startsWith('/ARECO/AReCO/Time Now/_apis/wit/wiql')).toBe(true);
    expect(sprint.body?.query).toContain(`[System.AssignedTo] = '${process.env.SEED_ADMIN_EMAIL}'`);
    expect(sprint.body?.query).toContain('[System.IterationPath] = @CurrentIteration');

    const detail = await get(`/tasks/${encodeURIComponent('#101')}`).expect(200);
    expect(detail.body).toMatchObject({ key: '#101', description: 'Dado o filtro & a sprint\n- passo 1' });

    // Escolher a fonte: nativas, de volta ao Azure DevOps, e uma desconhecida.
    expect((await put('/integrations/tasks-source', { source: 'native' }).expect(200)).body.effective.key).toBe('native');
    expect((await get('/tasks').expect(200)).body.provider.key).toBe('native');
    expect((await put('/integrations/tasks-source', { source: 'azure-devops' }).expect(200)).body.effective.key).toBe('azure-devops');
    await put('/integrations/tasks-source', { source: 'nao-existe' }).expect(400);
    // Jira escolhido mas desligado: a fonte cai para a integração de tarefas ligada.
    expect((await put('/integrations/tasks-source', { source: 'jira' }).expect(200)).body.effective.key).toBe('azure-devops');
  });
});
