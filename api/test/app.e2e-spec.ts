import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Exige o Postgres do docker-compose (pnpm db:up) e o seed (pnpm db:seed).
// Cria uma empresa e um usuário descartáveis e apaga tudo no fim.
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL!;
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD!;
const run = randomBytes(4).toString('hex');
const tenantSlug = `e2e-${run}`;
const newUserEmail = `e2e-${run}@exemplo.local`;

function refreshCookie(res: request.Response) {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  return raw.find((c) => c.startsWith('ac_refresh='))?.split(';')[0];
}

describe('API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let adminToken: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher())
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    const res = await http.post('/api/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }).expect(200);
    adminToken = res.body.accessToken;
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { slug: tenantSlug } });
    await prisma.user.deleteMany({ where: { email: newUserEmail } });
    await app.close();
  });

  it('GET /api/health responde sem login', async () => {
    const res = await http.get('/api/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok' });
  });

  it('rotas fechadas sem token e login com senha errada', async () => {
    await http.get('/api/auth/me').expect(401);
    await http.post('/api/auth/login').send({ email: ADMIN_EMAIL, password: 'errada-123' }).expect(401);
    await http.post('/api/auth/login').send({ email: 'nao-existe@x.com', password: 'errada-123' }).expect(401);
  });

  it('me, workspace e equipe da empresa do seed', async () => {
    const me = await http.get('/api/auth/me').auth(adminToken, { type: 'bearer' }).expect(200);
    expect(me.body.user).toMatchObject({ email: ADMIN_EMAIL, isSuperAdmin: true });
    expect(me.body.user.passwordHash).toBeUndefined();

    const ws = await http
      .get('/api/workspace')
      .auth(adminToken, { type: 'bearer' })
      .set('x-tenant', 'studio-1001')
      .expect(200);
    expect(ws.body).toMatchObject({ tenant: { slug: 'studio-1001' }, role: 'OWNER' });

    const team = await http
      .get('/api/team/members')
      .auth(adminToken, { type: 'bearer' })
      .set('x-tenant', 'studio-1001')
      .expect(200);
    expect(team.body.length).toBeGreaterThanOrEqual(4);

    await http.get('/api/workspace').auth(adminToken, { type: 'bearer' }).set('x-tenant', 'nao-existe').expect(403);
  });

  it('refresh rotaciona e reuso derruba a sessão', async () => {
    const login = await http.post('/api/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const first = refreshCookie(login)!;
    const refreshed = await http.post('/api/auth/refresh').set('Cookie', first).expect(200);
    const second = refreshCookie(refreshed)!;
    expect(second).not.toEqual(first);

    await http.post('/api/auth/refresh').set('Cookie', first).expect(401); // reuso
    await http.post('/api/auth/refresh').set('Cookie', second).expect(401); // família revogada
  });

  it('super admin cria empresa, convida o dono e o convite vira conta', async () => {
    const created = await http
      .post('/api/admin/tenants')
      .auth(adminToken, { type: 'bearer' })
      .send({ name: 'Empresa E2E', slug: tenantSlug, ownerEmail: newUserEmail })
      .expect(201);
    expect(created.body.owner.status).toBe('invited');
    const token = (created.body.owner.link as string).split('/convite/')[1];

    const preview = await http.get(`/api/auth/invites/${token}`).expect(200);
    expect(preview.body).toMatchObject({ email: newUserEmail, role: 'OWNER', hasAccount: false });

    const accepted = await http
      .post(`/api/auth/invites/${token}/accept`)
      .send({ name: 'Pessoa E2E', password: 'senha-segura-123' })
      .expect(200);
    expect(accepted.body.tenantSlug).toBe(tenantSlug);
    const ownerToken = accepted.body.accessToken as string;

    await http.get(`/api/auth/invites/${token}`).expect(410); // já usado

    const ws = await http.get('/api/workspace').auth(ownerToken, { type: 'bearer' }).set('x-tenant', tenantSlug).expect(200);
    expect(ws.body.role).toBe('OWNER');

    // Não é super admin nem membro do Studio 1001.
    await http.get('/api/admin/tenants').auth(ownerToken, { type: 'bearer' }).expect(403);
    await http.get('/api/workspace').auth(ownerToken, { type: 'bearer' }).set('x-tenant', 'studio-1001').expect(403);

    // Dono convida um DEV; não pode se rebaixar sendo o único dono.
    const invite = await http
      .post('/api/team/invites')
      .auth(ownerToken, { type: 'bearer' })
      .set('x-tenant', tenantSlug)
      .send({ email: `dev-${run}@exemplo.local`, role: 'DEV' })
      .expect(201);
    expect(invite.body.link).toContain('/convite/');

    const members = await http.get('/api/team/members').auth(ownerToken, { type: 'bearer' }).set('x-tenant', tenantSlug);
    await http
      .patch(`/api/team/members/${members.body[0].id}`)
      .auth(ownerToken, { type: 'bearer' })
      .set('x-tenant', tenantSlug)
      .send({ role: 'DEV' })
      .expect(400);

    // A empresa suspensa sai do ar para os membros.
    await http
      .patch(`/api/admin/tenants/${created.body.tenant.id}`)
      .auth(adminToken, { type: 'bearer' })
      .send({ status: 'SUSPENDED' })
      .expect(200);
    await http.get('/api/workspace').auth(ownerToken, { type: 'bearer' }).set('x-tenant', tenantSlug).expect(403);
  });
  it('perfil: muda o nome e troca a senha (logado e pela tela de login)', async () => {
    // Usa a conta criada pelo convite do teste anterior.
    const login = await http.post('/api/auth/login').send({ email: newUserEmail, password: 'senha-segura-123' }).expect(200);
    const token = login.body.accessToken as string;
    const oldCookie = refreshCookie(login)!;
    const as = (req: request.Test) => req.auth(token, { type: 'bearer' });

    await as(http.patch('/api/auth/me')).send({ name: 'x' }).expect(400);
    const renamed = await as(http.patch('/api/auth/me')).send({ name: '  Pessoa Renomeada  ' }).expect(200);
    expect(renamed.body).toMatchObject({ name: 'Pessoa Renomeada', email: newUserEmail });
    expect(renamed.body.passwordHash).toBeUndefined();

    await as(http.post('/api/auth/password')).send({ currentPassword: 'errada-123', newPassword: 'outra-senha-456' }).expect(400);
    await as(http.post('/api/auth/password')).send({ currentPassword: 'senha-segura-123', newPassword: 'curta' }).expect(400);
    await as(http.post('/api/auth/password'))
      .send({ currentPassword: 'senha-segura-123', newPassword: 'senha-segura-123' })
      .expect(400);
    const changed = await as(http.post('/api/auth/password'))
      .send({ currentPassword: 'senha-segura-123', newPassword: 'outra-senha-456' })
      .expect(200);
    expect(changed.body.accessToken).toEqual(expect.any(String));
    expect(refreshCookie(changed)).toBeDefined();
    // As sessões antigas caem; a senha antiga não entra mais.
    await http.post('/api/auth/refresh').set('Cookie', oldCookie).expect(401);
    await http.post('/api/auth/login').send({ email: newUserEmail, password: 'senha-segura-123' }).expect(401);

    // Pela tela de login, sem sessão.
    await http
      .post('/api/auth/password/change')
      .send({ email: newUserEmail, currentPassword: 'senha-segura-123', newPassword: 'terceira-senha-789' })
      .expect(401);
    const viaLogin = await http
      .post('/api/auth/password/change')
      .send({ email: newUserEmail, currentPassword: 'outra-senha-456', newPassword: 'terceira-senha-789' })
      .expect(200);
    const me = await http.get('/api/auth/me').auth(viaLogin.body.accessToken, { type: 'bearer' }).expect(200);
    expect(me.body.user.name).toBe('Pessoa Renomeada');
    await http.post('/api/auth/login').send({ email: newUserEmail, password: 'terceira-senha-789' }).expect(200);
  }, 20_000); // várias trocas de senha: cada hash scrypt leva ~0,3 s

});
