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

// Sentry falso (porta fixa: SENTRY_URL no vitest.config.e2e.ts). Nunca o real.
const TENANT = 'studio-1001';
const TOKEN = 'sntryu_e2e_0123456789abcdef0123';
const PORT = 4196;
const ORG = '/api/0/organizations/arco-vf';

function issue(id: string, shortId: string, title: string) {
  return {
    id,
    shortId,
    title,
    culprit: 'src/agenda/list.tsx in AgendaList',
    level: 'error',
    status: 'unresolved',
    count: '120',
    userCount: 33,
    firstSeen: '2026-11-28T08:00:00Z',
    lifetime: { count: '900', firstSeen: '2026-10-01T08:00:00Z' },
    lastSeen: '2026-11-28T10:00:00Z',
    permalink: `https://arco-vf.sentry.io/issues/${id}/`,
    project: { id: '11', slug: 'now-front' },
    metadata: { filename: 'src/agenda/list.tsx', function: 'AgendaList' },
  };
}

function fakeSentry(calls: string[]) {
  return createServer((req: IncomingMessage, res) => {
    const url = new URL(req.url!, 'http://x');
    calls.push(decodeURIComponent(url.pathname + url.search.replace(/\+/g, ' ')));
    const send = (status: number, body: unknown, hits?: number) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...(hits !== undefined && { 'X-Hits': String(hits) }) });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { detail: 'Invalid token' });
    const path = url.pathname;
    if (path === `${ORG}/projects/`) {
      return send(200, [
        { id: '11', slug: 'now-front', name: 'Now Front' },
        { id: '12', slug: 'acessible-api', name: 'Acessible API' },
        { id: '13', slug: 'outro', name: 'Outro' },
      ]);
    }
    if (path === `${ORG}/environments/`) {
      // acessible-api aqui só tem development (como o api-procedures de verdade).
      if (url.searchParams.get('project') === '12') return send(200, [{ name: 'development' }]);
      return send(200, [{ name: 'production' }, { name: 'staging' }, { name: 'development' }]);
    }
    if (path === `${ORG}/issues/`) {
      const fresh = url.searchParams.get('query')?.includes('firstSeen:-24h');
      return send(200, fresh ? [issue('900', 'NOW-FRONT-2B', 'Erro novo')] : [issue('901', 'NOW-FRONT-1A3', "TypeError: reading 'id'")], fresh ? 1 : 57);
    }
    if (path === `${ORG}/shortids/NOW-FRONT-1A3/`) return send(200, { groupId: '901', projectSlug: 'now-front' });
    if (path.startsWith(`${ORG}/shortids/`)) return send(404, { detail: 'not found' });
    if (path === `${ORG}/issues/990/`) return send(200, { ...issue('990', 'OUTRO-1', 'Segredo'), project: { id: '13', slug: 'outro' } });
    if (path === `${ORG}/issues/901/`) return send(200, issue('901', 'NOW-FRONT-1A3', "TypeError: reading 'id'"));
    if (path === `${ORG}/issues/901/events/latest/`) {
      return send(200, {
        eventID: 'evt1',
        release: { version: 'now-front@3.5.2' },
        tags: [{ key: 'environment', value: 'production' }],
        entries: [
          {
            type: 'exception',
            data: {
              values: [
                {
                  type: 'TypeError',
                  value: "Cannot read properties of undefined (reading 'id')",
                  stacktrace: { frames: [{ filename: 'src/agenda/list.tsx', function: 'AgendaList', lineNo: 42, inApp: true, context: [[42, 'return first.id;']] }] },
                },
              ],
            },
          },
        ],
      });
    }
    send(404, { detail: 'rota falsa não existe' });
  });
}

describe('Sentry (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let sentry: Server;
  const calls: string[] = [];
  let token = '';
  let tenantId = '';
  const config = { organization: 'arco-vf', region: 'us', token: TOKEN, projects: 'now-front = relacionamento-cliente.now.front.frontend\nacessible-api' };

  const call = (method: 'get' | 'put' | 'post' | 'patch', path: string, body?: object) =>
    http[method](`/api${path}`).auth(token, { type: 'bearer' }).set('x-tenant', TENANT).send(body);

  beforeAll(async () => {
    sentry = fakeSentry(calls);
    await new Promise<void>((resolve) => sentry.listen(PORT, '127.0.0.1', resolve));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
    token = (await http.post('/api/auth/login').send({ email: process.env.SEED_ADMIN_EMAIL, password: process.env.SEED_ADMIN_PASSWORD }).expect(200)).body.accessToken;
    tenantId = (await prisma.tenant.findUniqueOrThrow({ where: { slug: TENANT } })).id;
    await prisma.integrationInstall.deleteMany({ where: { tenantId, key: 'sentry' } });
  });

  afterAll(async () => {
    await prisma.integrationInstall.deleteMany({ where: { tenantId, key: 'sentry' } });
    await app.close();
    await new Promise((resolve) => sentry.close(resolve));
  });

  it('testa, liga e dá aos agentes as três ferramentas só de leitura', async () => {
    const wrong = await call('post', '/integrations/sentry/test', { ...config, token: 'sntryu_errado_0123456789abcdef' }).expect(200);
    expect(wrong.body).toMatchObject({ ok: false, message: expect.stringContaining('O Sentry recusou o token (401)') });
    const missing = await call('post', '/integrations/sentry/test', { ...config, projects: 'nao-existe' }).expect(200);
    expect(missing.body).toMatchObject({ ok: false, message: expect.stringContaining('Nenhum dos projetos configurados') });
    const ok = await call('post', '/integrations/sentry/test', config).expect(200);
    expect(ok.body).toEqual({ ok: true, message: 'Conectado à organização arco-vf: 2 projetos (1 ligados a repo)' });

    await call('put', '/integrations/sentry/config', config).expect(200);
    await call('patch', '/integrations/sentry', { enabled: true }).expect(200);
    const entry = (await call('get', '/integrations').expect(200)).body.find((i: { key: string }) => i.key === 'sentry');
    expect(entry.capabilities).toMatchObject({ tasks: false });
    expect(entry.capabilities.tools.map((t: { name: string; requiresApproval: boolean }) => [t.name, t.requiresApproval])).toEqual([
      ['sentry_summary', false],
      ['sentry_list_issues', false],
      ['sentry_get_issue', false],
    ]);
    expect(JSON.stringify(entry)).not.toContain(TOKEN);
  });

  it('resumo, busca e detalhe com a linha que quebrou', async () => {
    const box = await app.get(AgentToolsService).toolbox(tenantId, ['sentry']);
    const run = (name: string, args: object) => box.tools.get(name)!.tool.run(box.tools.get(name)!.config, args as Record<string, unknown>);

    calls.length = 0;
    const summary = (await run('sentry_summary', { project: 'now-front' })) as Record<string, unknown>[];
    expect(summary).toEqual([
      expect.objectContaining({
        project: 'now-front',
        repo: 'relacionamento-cliente.now.front.frontend',
        environments: [expect.objectContaining({ label: 'producao', env: 'production', openErrors: 57, new24h: 1 })],
      }),
    ]);
    // Projeto só com development entra no resumo com esse ambiente (antes sumia).
    const devOnly = (await run('sentry_summary', { project: 'acessible-api' })) as Record<string, unknown>[];
    expect(devOnly).toEqual([
      expect.objectContaining({
        project: 'acessible-api',
        environments: [expect.objectContaining({ label: 'development', env: 'development', openErrors: 57 })],
        note: expect.stringContaining('sem produção nem homologação'),
      }),
    ]);
    calls.length = 0;
    await run('sentry_summary', { project: 'now-front' });
    // Só error/fatal, como o painel da Harness Central.
    expect(calls.filter((c) => c.includes('/issues/?')).every((c) => c.includes('level:[error,fatal]') && c.includes('environment=production'))).toBe(true);

    calls.length = 0;
    const list = (await run('sentry_list_issues', { query: 'TypeError', sort: 'new' })) as { shortId: string; repo: string | null }[];
    expect(list).toEqual([expect.objectContaining({ shortId: 'NOW-FRONT-1A3', repo: 'relacionamento-cliente.now.front.frontend', events: 120, users: 33, countedIn: expect.stringMatching(/^últimos (24h|7d|14d)$/), totalEvents: 900, firstSeen: '2026-10-01T08:00:00Z' })]);
    const listCall = new URL(calls.find((c) => c.includes('/issues/?'))!, 'http://x');
    expect(listCall.searchParams.getAll('project')).toEqual(['11', '12']); // só os configurados
    expect(listCall.searchParams.get('query')).toBe('is:unresolved level:[error,fatal] TypeError');
    expect(listCall.searchParams.get('sort')).toBe('new');

    const detail = (await run('sentry_get_issue', { issue: 'now-front-1a3' })) as Record<string, any>;
    expect(detail).toMatchObject({ shortId: 'NOW-FRONT-1A3', repo: 'relacionamento-cliente.now.front.frontend', where: 'src/agenda/list.tsx em AgendaList' });
    expect(detail.latestEvent).toMatchObject({ release: 'now-front@3.5.2' });
    expect(detail.latestEvent.exceptions[0].frames[0]).toEqual({
      file: 'src/agenda/list.tsx',
      function: 'AgendaList',
      line: 42,
      inApp: true,
      code: '> 42 | return first.id;',
    });
    expect(await run('sentry_get_issue', { issue: 'NOW-FRONT-ZZZ' })).toEqual({ error: 'Issue não encontrada nesta organização' });
    expect(await run('sentry_get_issue', { issue: '990' })).toEqual({ error: 'Issue não encontrada nos projetos configurados' });
    await expect(run('sentry_get_issue', { issue: '../../admin' })).rejects.toThrow('não é um id de issue');
    await expect(run('sentry_summary', { project: 'outro' })).rejects.toThrow('não está entre os configurados');
  });
});
