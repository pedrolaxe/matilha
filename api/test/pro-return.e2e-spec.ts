import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { exportCompany } from './../src/backup/company-dump.js';
import { freeSlug } from './../src/backup/company-import.js';
import { seal, SecretBox } from './../src/common/secret-box.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Trazer uma empresa da nuvem. A nuvem daqui é falsa: entrega uma empresa deste banco com outros e-mails.
const PASSWORD = process.env.SEED_ADMIN_PASSWORD!;
const ADMIN = process.env.SEED_ADMIN_EMAIL!;
const CODE = 'VOLTA-AAAA-BBBB-CCCC-DDDD';
const KEY = 'sk-falsa-do-teste-de-volta';
const SENT_KEY = 'a'.repeat(64);

type Answer = (body: { code: string; key: string }, res: ServerResponse) => unknown;
const json = (res: ServerResponse, status: number, body?: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(body && JSON.stringify(body));

describe('Matilha Pro: trazer uma empresa da nuvem (e2e)', { timeout: 30_000 }, () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let box: SecretBox;
  let cloud: Server;
  let source: string;
  let answers: Record<string, Answer> = {};
  let calls: string[] = [];
  const tag = randomUUID().slice(0, 8);
  const mail = (name: string) => `${name}-${tag}@volta.local`;
  const tokens: Record<string, string> = {};
  const api = () => request(app.getHttpServer());
  const auth = (who = 'pedro') => ({ authorization: `Bearer ${tokens[who]}` });
  const login = (email: string, password: string) => api().post('/api/auth/login').send({ email, password });
  const bring = () => api().post('/api/admin/pro/return').set(auth()).send({ code: CODE });
  const totals = async () => [await prisma.tenant.count(), await prisma.user.count(), await prisma.message.count(), await prisma.cloudLink.count()];

  const deliver: Answer = async ({ key }, res) => {
    const dir = mkdtempSync(join(tmpdir(), 'matilha-e2e-'));
    const file = join(dir, 'e.gz');
    await exportCompany(process.env.DATABASE_URL!, file, {
      tenantId: source,
      ownerId: (await prisma.user.findUniqueOrThrow({ where: { email: ADMIN } })).id,
      reseal: (s) => seal(Buffer.from(key, 'hex'), box.decrypt(s)),
      people: async (people) => people.map((p) => (p.email === ADMIN ? p : { ...p, email: p.email.replace('lá-', '') })),
    });
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-sent-from': createHash('sha256').update(SENT_KEY).digest('hex') }).end(readFileSync(file));
    rmSync(dir, { recursive: true, force: true });
  };

  beforeAll(async () => {
    cloud = createServer((req, res) => {
      let text = '';
      req.on('data', (c: Buffer) => (text += c.toString())).on('end', () => {
        const path = req.url!.replace('/api/cloud/return', '') || '/';
        calls.push(path);
        const answer = answers[path];
        if (answer) void answer(JSON.parse(text) as never, res);
        else json(res, 404, { message: 'nada aqui' });
      });
    });
    await new Promise<void>((done) => cloud.listen(4195, '127.0.0.1', done));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    box = app.get(SecretBox);
    for (const [who, email] of Object.entries({ pedro: ADMIN, ana: 'ana.po@agent-central.local' })) tokens[who] = (await login(email, PASSWORD).expect(200)).body.accessToken;

    const pedro = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN } });
    const person = (name: string) => prisma.user.create({ data: { name, email: `lá-${mail(name)}`, passwordHash: '!' } });
    const [beto, saiu] = [await person('beto'), await person('saiu')];
    const t = await prisma.tenant.create({ data: { name: `Volta ${tag}`, slug: `volta-${tag}` } });
    source = t.id;
    await prisma.membership.createMany({ data: [{ tenantId: t.id, userId: pedro.id, role: 'OWNER' }, { tenantId: t.id, userId: beto.id, role: 'DEV' }] });
    await prisma.llmConfig.create({ data: { tenantId: t.id, openrouterKeyEnc: box.encrypt(KEY) } });
    const channel = await prisma.channel.create({ data: { tenantId: t.id, name: 'geral' } });
    await prisma.channelMember.createMany({ data: [pedro, beto].map((u) => ({ channelId: channel.id, memberType: 'USER' as const, userId: u.id })) });
    const [message, run] = [randomUUID(), randomUUID()];
    await prisma.message.create({ data: { id: message, tenantId: t.id, channelId: channel.id, authorType: 'SYSTEM', content: 'Pedido', createdAt: new Date(0) } });
    await prisma.toolApproval.create({ data: { tenantId: t.id, messageId: message, agentRunId: run, integration: 'jira', tool: 'jira_create_issue', summary: 'Inofensivo', args: { outra: 'coisa' } } });
    for (const [user, content] of [[pedro, `Oi <@user:${beto.id}>`], [beto, 'Feito na nuvem'], [saiu, 'Já saí']] as const) {
      await prisma.message.create({ data: { tenantId: t.id, channelId: channel.id, authorType: 'USER', userId: user.id, content } });
    }
  });
  beforeEach(() => {
    calls = [];
    answers = { '/': deliver, '/done': (_b, res) => json(res, 204), '/cancel': (_b, res) => json(res, 204) };
  });
  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { OR: [{ name: { contains: tag } }] } });
    await prisma.user.deleteMany({ where: { OR: [{ email: { contains: tag } }, { email: { endsWith: '@pessoa.invalid' } }] } });
    await app.close();
    await new Promise((done) => cloud.close(done));
  });

  it('só o super admin confere, traz, conclui e gera senha', async () => {
    for (const path of ['/return/check', '/return', `/${source}/return`, '/password']) {
      await api().post(`/api/admin/pro${path}`).expect(401);
      await api().post(`/api/admin/pro${path}`).set(auth('ana')).send({ code: CODE, email: ADMIN }).expect(403);
    }
    expect(calls).toEqual([]);
  });

  it('confere o código e repassa a recusa da nuvem', async () => {
    const check = () => api().post('/api/admin/pro/return/check').set(auth()).send({ code: CODE });
    const plan = { name: 'X', people: 2, agents: 1, messages: 3 };
    answers['/check'] = (_b, res) => json(res, 200, plan);
    expect((await check().expect(200)).body).toEqual(plan);
    answers['/check'] = (_b, res) => json(res, 404, { message: 'Código vencido' });
    expect((await check().expect(404)).body.message).toBe('Código vencido');
    answers['/'] = (_b, res) => json(res, 409, { message: 'Há um agente trabalhando' });
    const before = await totals();
    expect((await bring().expect(409)).body.message).toBe('Há um agente trabalhando');
    expect(await totals()).toEqual(before);
  });

  it('entrega cortada ou estranha: nada fica aqui, e a nuvem é avisada para religar', async () => {
    const before = await totals();
    const bad: Answer[] = [
      (_b, res) => res.writeHead(200, { 'content-type': 'application/octet-stream' }).end('lixo'),
      (_b, res) => json(res, 200, { ok: true }),
      (_b, res) => res.destroy(),
    ];
    for (const answer of bad) {
      calls = [];
      answers['/'] = answer;
      expect((await bring().expect(409)).body.message).toContain('nada mudou');
      expect(calls).toEqual(['/', '/cancel']);
    }
    expect(await totals()).toEqual(before);
  });

  it('a nuvem religou antes da confirmação: a importação é desfeita', async () => {
    const before = await totals();
    answers['/done'] = (_b, res) => json(res, 410, { message: 'tarde demais' });
    expect((await bring().expect(409)).body.message).toBe('tarde demais');
    expect((await totals()).filter((_, i) => i !== 1)).toEqual(before.filter((_, i) => i !== 1));
    expect(await prisma.user.count({ where: { email: mail('beto') } })).toBe(0);
  });

  it('sem confirmação fica parada; confirmada, volta com o endereço dela, e a cópia antiga fica guardada', async () => {
    const old = await prisma.tenant.create({ data: { name: `Antiga ${tag}`, slug: `antiga-${tag}`, status: 'SUSPENDED', cloudLink: { create: { slug: 'x', transferKeyEnc: box.encrypt(SENT_KEY) } } } });
    answers['/done'] = (_b, res) => res.destroy();
    await bring().expect(502);
    const list = async () => (await api().get('/api/admin/pro').set(auth()).expect(200)).body.companies as { id: string; status: string; cloud: { returning: boolean } | null }[];
    const pending = (await list()).find((c) => c.cloud?.returning)!;
    expect(pending.status).toBe('SUSPENDED');
    expect(JSON.stringify(await list())).not.toContain('transferKey');
    await login(mail('beto'), '!').expect(401);
    // Nenhum atalho liga a empresa antes de a nuvem parar a dela.
    await api().patch(`/api/admin/tenants/${pending.id}`).set(auth()).send({ status: 'ACTIVE' }).expect(409);
    await api().delete(`/api/admin/pro/${pending.id}`).set(auth()).expect(409);
    await api().post(`/api/admin/pro/${pending.id}/links`).set(auth()).expect(409);
    await api().post(`/api/admin/pro/${pending.id}/return`).set(auth()).expect(502);

    answers['/done'] = (_b, res) => json(res, 204);
    const { body } = await api().post(`/api/admin/pro/${pending.id}/return`).set(auth()).expect(200);
    expect(body).toMatchObject({ slug: old.slug, oldCopy: true, hasKey: true, reconfigure: [] });
    expect(body.passwords.map((p: { email: string }) => p.email)).toEqual([mail('beto')]);
    await api().post(`/api/admin/pro/${pending.id}/return`).set(auth()).expect(404);

    const kept = await prisma.tenant.findUniqueOrThrow({ where: { id: old.id }, include: { cloudLink: true } });
    expect(kept).toMatchObject({ status: 'SUSPENDED', cloudLink: null });
    expect(kept.slug).not.toBe(old.slug);

    const pedroId = (await prisma.user.findUniqueOrThrow({ where: { email: ADMIN } })).id;
    const beto = await prisma.user.findUniqueOrThrow({ where: { email: mail('beto') } });
    const messages = await prisma.message.findMany({ where: { tenantId: pending.id }, orderBy: { createdAt: 'asc' }, include: { user: true } });
    expect(messages.shift()!.content).toBe('Pedido');
    // Pedido de aprovação não atravessa: o cartão poderia dizer uma coisa e fazer outra.
    expect(await prisma.toolApproval.findFirst({ where: { tenantId: pending.id } })).toMatchObject({ status: 'FAILED', summary: 'Inofensivo' });
    expect(messages.map((m) => m.content)).toEqual([`Oi <@user:${beto.id}>`, 'Feito na nuvem', 'Já saí']);
    expect(messages.map((m) => m.userId).slice(0, 2)).toEqual([pedroId, beto.id]);
    // Quem não é mais da equipe é só um nome: o e-mail dele continua livre.
    expect(messages[2].user!.email).toMatch(/@pessoa\.invalid$/);
    expect(box.decrypt((await prisma.llmConfig.findUniqueOrThrow({ where: { tenantId: pending.id } })).openrouterKeyEnc!)).toBe(KEY);

    await login(ADMIN, PASSWORD).expect(200);
    const token = (await login(mail('beto'), body.passwords[0].password).expect(200)).body.accessToken;
    expect((await api().get('/api/workspace').set({ authorization: `Bearer ${token}`, 'x-tenant': old.slug }).expect(200)).body.role).toBe('DEV');
  });

  it('empresa de fora não fica com um endereço que libera a pasta de planos', async () => {
    const allowed = process.env.HARNESS_TENANTS!;
    const db = { query: () => Promise.resolve({ rows: [] }) } as never;
    expect(await freeSlug(db, { name: 'X', slug: allowed, tasksSource: null })).toBe(allowed);
    expect(await freeSlug(db, { name: 'X', slug: allowed, tasksSource: null }, [allowed])).toBe(`${allowed}-2`);
  });

  it('senha nova para quem perdeu a dele, menos para o super admin', async () => {
    const reset = (email: string) => api().post('/api/admin/pro/password').set(auth()).send({ email });
    const { body } = await reset(mail('beto').toUpperCase()).expect(200);
    await login(mail('beto'), body.password).expect(200);
    await reset(ADMIN).expect(409);
    await reset('ninguem@volta.local').expect(404);
  });
});
