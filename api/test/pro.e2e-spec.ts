import 'dotenv/config';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { COMPANY_TABLES, type CompanyHeader, type CompanyTable, PERSON_COLUMNS, readCompany } from './../src/backup/company-dump.js';
import { SecretBox, unseal } from './../src/common/secret-box.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Levar uma empresa para a nuvem. A nuvem daqui é falsa: um servidor que guarda o que chegou.
const PASSWORD = process.env.SEED_ADMIN_PASSWORD!;
const TENANT = 'studio-1001';
const CODE = 'MATILHA-AAAA-BBBB-CCCC-DDDD';
const KEY = 'sk-falsa-do-teste-de-nuvem';
const ARRIVAL = { slug: 'studio-1001', links: [{ name: 'Ana', email: 'ana@exemplo.local', role: 'PO', link: 'https://nuvem.local/convite/x' }], reconfigure: [], hasKey: true };

type Answer = (req: IncomingMessage, body: Buffer, res: ServerResponse) => void;
const json = (res: ServerResponse, status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

describe('Matilha Pro: levar uma empresa para a nuvem (e2e)', { timeout: 30_000 }, () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let cloud: Server;
  let tenantId: string;
  let answers: Record<string, Answer> = {};
  let sent: { headers: IncomingMessage['headers']; body: Buffer } | undefined;
  const tokens: Record<string, string> = {};
  const api = () => request(app.getHttpServer());
  const auth = (who = 'pedro') => ({ authorization: `Bearer ${tokens[who]}` });
  const inside = (who = 'pedro') => ({ ...auth(who), 'x-tenant': TENANT });
  const activate = (who = 'pedro') => api().post('/api/admin/pro/activate').set(auth(who)).send({ code: CODE, tenantId });
  const state = async () => {
    const t = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, include: { cloudLink: true } });
    return { status: t.status, link: t.cloudLink };
  };

  beforeAll(async () => {
    cloud = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c)).on('end', () => {
        const path = req.url!.replace('/api/cloud/activation', '') || '/';
        const body = Buffer.concat(chunks);
        if (path === '/') sent = { headers: req.headers, body };
        const answer = answers[path];
        if (answer) answer(req, body, res);
        else json(res, 404, { message: 'nada aqui' });
      });
    });
    await new Promise<void>((done) => cloud.listen(4195, '127.0.0.1', done));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    for (const [who, email] of Object.entries({ pedro: process.env.SEED_ADMIN_EMAIL!, ana: 'ana.po@agent-central.local' })) {
      tokens[who] = (await api().post('/api/auth/login').send({ email, password: PASSWORD }).expect(200)).body.accessToken;
    }
    tenantId = (await prisma.tenant.findUniqueOrThrow({ where: { slug: TENANT } })).id;
    const openrouterKeyEnc = app.get(SecretBox).encrypt(KEY);
    await prisma.llmConfig.upsert({ where: { tenantId }, create: { tenantId, openrouterKeyEnc }, update: { openrouterKeyEnc } });
    // Os outros arquivos podem ter parado no meio de uma execução.
    await prisma.agentRun.updateMany({ where: { tenantId, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'CANCELLED' } });
    await prisma.evalRun.updateMany({ where: { tenantId, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'ERROR' } });
  });
  beforeEach(() => {
    answers = {};
    sent = undefined;
  });
  afterEach(async () => {
    await prisma.cloudLink.deleteMany();
    await prisma.tenant.update({ where: { id: tenantId }, data: { status: 'ACTIVE' } });
  });
  afterAll(async () => {
    await prisma.llmConfig.deleteMany({ where: { tenantId } });
    await app.close();
    await new Promise((done) => cloud.close(done));
  });

  it('toda tabela de empresa e toda coluna de pessoa estão no envio, ou ficam de fora de propósito', async () => {
    const columns = await prisma.$queryRaw<{ t: string; c: string }[]>`select table_name::text t, column_name::text c from information_schema.columns where table_schema = 'public'`;
    const stays = new Set(['Membership', 'Invite', 'Notification', 'CloudLink', 'RefreshToken']);
    const tables = new Set(columns.filter(({ t, c }) => c === 'tenantId' && !stays.has(t)).map(({ t }) => t));
    expect([...tables].filter((t) => !(t in COMPANY_TABLES))).toEqual([]);
    const people = columns.filter(({ t, c }) => !stays.has(t) && /^(userId|assigneeId|requestedForId|\w+ById)$/.test(c)).map(({ t, c }) => `${t}.${c}`);
    expect(people.sort()).toEqual(PERSON_COLUMNS.map(([t, c]) => `${t}.${c}`).sort());
  });

  it('só o super admin vê, confere código, envia, pede links e traz de volta', async () => {
    for (const [method, path] of [['get', ''], ['post', '/check'], ['post', '/activate'], ['post', `/${tenantId}/links`], ['delete', `/${tenantId}`]] as const) {
      await api()[method](`/api/admin/pro${path}`).expect(401);
      await api()[method](`/api/admin/pro${path}`).set(auth('ana')).send({ code: CODE, tenantId }).expect(403);
    }
    expect((await state()).status).toBe('ACTIVE');
  });

  it('confere o código na nuvem e repassa a recusa dela, sem virar sessão vencida daqui', async () => {
    const check = () => api().post('/api/admin/pro/check').set(auth()).send({ code: CODE });
    answers['/check'] = (_req, body, res) => json(res, 200, { customer: 'Cliente', seats: 5, cycle: 'YEARLY', recebido: JSON.parse(body.toString()).code });
    expect((await check().expect(200)).body).toEqual({ customer: 'Cliente', seats: 5, cycle: 'YEARLY' });
    answers['/check'] = (_req, _body, res) => json(res, 404, { message: 'Código inválido' });
    expect((await check().expect(404)).body.message).toBe('Código inválido');
    answers['/check'] = (_req, _body, res) => json(res, 401, { message: 'não' });
    await check().expect(400);
    answers['/check'] = (_req, _body, res) => json(res, 500, { message: 'detalhe interno' });
    expect((await check().expect(502)).body.message).not.toContain('detalhe interno');
    await api().post('/api/admin/pro/check').set(auth()).send({ code: 'com\nquebra: de linha' }).expect(400);
  });

  it('a empresa para aqui, vai inteira, sem senhas, com os segredos na chave do envio', async () => {
    const agent = await prisma.agent.findFirstOrThrow({ where: { tenantId } });
    const channel = await prisma.channel.findFirstOrThrow({ where: { tenantId, kind: 'PUBLIC', archivedAt: null } });
    const trigger = await prisma.agentTrigger.create({ data: { tenantId, agentId: agent.id, channelId: channel.id, name: 'Nuvem', source: 'generic', token: 'token-secreto-do-webhook', prompt: 'veja isto' } });
    const other = await prisma.tenant.create({ data: { name: 'Vizinha', slug: 'vizinha-da-nuvem', channels: { create: { name: 'segredo-da-vizinha' } } } });
    answers['/'] = (_req, _body, res) => json(res, 201, ARRIVAL);
    const { body } = await activate().expect(200);
    expect(body).toEqual({ url: 'http://127.0.0.1:4195/studio-1001', links: ARRIVAL.links, reconfigure: [], hasKey: true });

    expect(sent!.headers['x-activation-code']).toBe(CODE);
    const key = Buffer.from(sent!.headers['x-transfer-key'] as string, 'hex');
    const text = gunzipSync(sent!.body).toString();
    for (const secret of [KEY, 'passwordHash', 'scrypt', 'token-secreto-do-webhook', 'segredo-da-vizinha', process.env.APP_ENCRYPTION_KEY!]) expect(text).not.toContain(secret);

    const dir = mkdtempSync(join(tmpdir(), 'matilha-e2e-'));
    const rows: Partial<Record<CompanyTable, Record<string, string | null>[]>> = {};
    let header!: CompanyHeader;
    writeFileSync(join(dir, 'e.gz'), sent!.body);
    await readCompany(join(dir, 'e.gz'), {
      header: async (h) => void (header = h),
      row: async (table, values) => void (rows[table] ??= []).push(Object.fromEntries(header.tables[table]!.columns.map((c, i) => [c, values[i]]))),
    });
    rmSync(dir, { recursive: true, force: true });
    expect(header.company.slug).toBe(TENANT);
    expect(header.people.find((p) => p.email === process.env.SEED_ADMIN_EMAIL)?.role).toBe('OWNER');
    expect(rows.Message?.length ?? 0).toBe(await prisma.message.count({ where: { tenantId } }));
    expect(unseal(key, rows.LlmConfig![0].openrouterKeyEnc!)).toBe(KEY);
    expect(Object.values(rows).flat().every((r) => !('tenantId' in r) || r.tenantId === tenantId)).toBe(true);

    // Parada aqui: ninguém entra, webhook e rotina não acionam, e não dá para reativar por fora.
    expect(await state()).toMatchObject({ status: 'SUSPENDED', link: { slug: 'studio-1001' } });
    await api().get('/api/workspace').set(inside()).expect(403);
    expect((await api().post('/api/hooks/token-secreto-do-webhook').send({ a: 1 })).body).toMatchObject({ fired: false });
    await api().patch(`/api/admin/tenants/${tenantId}`).set(auth()).send({ status: 'ACTIVE' }).expect(409);
    await activate().expect(409);
    const listed = (await api().get('/api/admin/pro').set(auth()).expect(200)).body.companies.find((c: { id: string }) => c.id === tenantId);
    expect(listed.cloud.url).toBe(body.url);
    expect(JSON.stringify(listed)).not.toContain('transferKey');

    await api().delete(`/api/admin/pro/${tenantId}`).set(auth()).expect(204);
    await api().get('/api/workspace').set(inside()).expect(200);
    await api().delete(`/api/admin/pro/${tenantId}`).set(auth()).expect(404);
    await prisma.agentTrigger.delete({ where: { id: trigger.id } });
    await prisma.tenant.delete({ where: { id: other.id } });
  });

  it('a nuvem recusou: a empresa volta a funcionar aqui', async () => {
    answers['/'] = (_req, _body, res) => json(res, 409, { message: 'O plano permite 2 pessoas' });
    expect((await activate().expect(409)).body.message).toBe('O plano permite 2 pessoas');
    expect(await state()).toEqual({ status: 'ACTIVE', link: null });
  });

  it('com um agente trabalhando, não envia e não para a empresa', async () => {
    const agent = await prisma.agent.findFirstOrThrow({ where: { tenantId } });
    const channel = await prisma.channel.findFirstOrThrow({ where: { tenantId } });
    const run = await prisma.agentRun.create({ data: { tenantId, agentId: agent.id, channelId: channel.id, chainId: agent.id, triggerMessageId: agent.id, model: 'x', status: 'RUNNING' } as never });
    await activate().expect(409);
    expect(sent).toBeUndefined();
    expect(await state()).toEqual({ status: 'ACTIVE', link: null });
    await prisma.agentRun.delete({ where: { id: run.id } });
  });

  it('resposta perdida: pergunta à nuvem se chegou, com a mesma chave', async () => {
    answers['/'] = (req) => req.socket.destroy();
    answers['/links'] = (_req, body, res) => json(res, JSON.parse(body.toString()).transferKey === sent!.headers['x-transfer-key'] ? 200 : 404, ARRIVAL);
    await activate().expect(200);
    expect(await state()).toMatchObject({ status: 'SUSPENDED', link: { slug: 'studio-1001' } });
  });

  it('resposta perdida e não chegou: volta a funcionar aqui', async () => {
    answers['/'] = (req) => req.socket.destroy();
    await activate().expect(409);
    expect(await state()).toEqual({ status: 'ACTIVE', link: null });
  });

  it('resposta perdida e a nuvem recusa dizer se chegou: continua parada', async () => {
    answers['/'] = (req) => req.socket.destroy();
    for (const status of [429, 410, 400]) {
      answers['/links'] = (_req, _body, res) => json(res, status, { message: 'agora não' });
      await activate().expect(502);
      expect(await state()).toMatchObject({ status: 'SUSPENDED', link: { slug: null } });
      await api().delete(`/api/admin/pro/${tenantId}`).set(auth()).expect(204);
    }
  });

  it('sem resposta nenhuma: fica parada até conferir, para não funcionar nos dois lugares', async () => {
    answers['/'] = (req) => req.socket.destroy();
    answers['/links'] = (req) => req.socket.destroy();
    await activate().expect(502);
    expect(await state()).toMatchObject({ status: 'SUSPENDED', link: { slug: null } });
    await api().post(`/api/admin/pro/${tenantId}/links`).set(auth()).expect(502);
    expect((await state()).status).toBe('SUSPENDED');
    answers['/links'] = (_req, _body, res) => json(res, 200, ARRIVAL);
    expect((await api().post(`/api/admin/pro/${tenantId}/links`).set(auth()).expect(200)).body.links).toHaveLength(1);
    expect((await state()).link!.slug).toBe('studio-1001');
    // Confirmada antes: a nuvem dizer que não conhece não faz a cópia antiga voltar sozinha.
    delete answers['/links'];
    await api().post(`/api/admin/pro/${tenantId}/links`).set(auth()).expect(404);
    expect((await state()).status).toBe('SUSPENDED');
  });
});
