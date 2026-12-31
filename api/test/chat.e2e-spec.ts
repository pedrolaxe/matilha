import 'dotenv/config';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { io, type Socket } from 'socket.io-client';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Fase 2: canais, mensagens, threads, reações, DMs e tempo real.
// Usa o seed (Pedro, Ana e Bruno no Studio 1001) e apaga o que criou.
const TENANT = 'studio-1001';
const PASSWORD = process.env.SEED_ADMIN_PASSWORD!;

describe('Chat (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let baseUrl: string;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const createdChannels: string[] = [];
  const createdMessages: string[] = [];
  const sockets: Socket[] = [];

  const as = (who: string) => ({
    get: (path: string) => http.get(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT),
    post: (path: string, body?: object) =>
      http.post(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    patch: (path: string, body?: object) =>
      http.patch(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    put: (path: string, body?: object) =>
      http.put(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    del: (path: string) => http.delete(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT),
  });

  function connect(who: string) {
    const socket = io(baseUrl, { auth: { token: tokens[who], tenant: TENANT }, transports: ['websocket'] });
    sockets.push(socket);
    return new Promise<Socket>((resolve, reject) => {
      socket.once('connect', () => setTimeout(() => resolve(socket), 150)); // dá tempo de entrar nas salas
      socket.once('connect_error', reject);
    });
  }

  function next<T>(socket: Socket, event: string, match: (payload: T) => boolean = () => true) {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout esperando ${event}`)), 3000);
      const handler = (payload: T) => {
        if (!match(payload)) return;
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      };
      socket.on(event, handler);
    });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    baseUrl = `http://127.0.0.1:${((app.getHttpServer() as unknown as import('node:net').Server).address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    const emails = {
      pedro: process.env.SEED_ADMIN_EMAIL!,
      ana: 'ana.po@agent-central.local',
      bruno: 'bruno.dev@agent-central.local',
    };
    for (const [who, email] of Object.entries(emails)) {
      const res = await http.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
      tokens[who] = res.body.accessToken;
      const me = await http.get('/api/auth/me').auth(tokens[who], { type: 'bearer' });
      ids[who] = me.body.user.id;
    }
    const sidebar = await as('pedro').get('/channels').expect(200);
    ids.general = sidebar.body.channels.find((c: { name: string }) => c.name === 'general').id;
  });

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    await prisma.message.deleteMany({ where: { id: { in: createdMessages } } });
    await prisma.channel.deleteMany({ where: { id: { in: createdChannels } } });
    await app.close();
  });

  it('mensagem com menção chega pelo socket e conta como não lida', async () => {
    const anaSocket = await connect('ana');
    await as('ana').post(`/channels/${ids.general}/read`).expect(204);

    const received = next<{ id: string; content: string }>(anaSocket, 'message.created');
    const mention = next<{ messageId: string }>(anaSocket, 'mention');
    const res = await as('pedro')
      .post(`/channels/${ids.general}/messages`, { content: `Oi <@user:${ids.ana}>, olha o **plano**` })
      .expect(201);
    createdMessages.push(res.body.id);
    expect(res.body.mentions).toEqual([{ type: 'user', id: ids.ana }]);

    expect((await received).id).toBe(res.body.id);
    expect((await mention).messageId).toBe(res.body.id);

    const sidebar = await as('ana').get('/channels').expect(200);
    const general = sidebar.body.channels.find((c: { id: string }) => c.id === ids.general);
    expect(general).toMatchObject({ unread: 1, mentions: 1 });

    await as('ana').post(`/channels/${ids.general}/read`).expect(204);
    const after = await as('ana').get('/channels');
    expect(after.body.channels.find((c: { id: string }) => c.id === ids.general)).toMatchObject({ unread: 0 });

    const activity = await as('ana').get('/activity/mentions').expect(200);
    expect(activity.body[0].id).toBe(res.body.id);
    ids.root = res.body.id;
  });

  it('thread, reação, edição e exclusão', async () => {
    const reply = await as('ana')
      .post(`/channels/${ids.general}/messages`, { content: 'Respondendo na thread', parentId: ids.root })
      .expect(201);
    createdMessages.push(reply.body.id);

    const thread = await as('pedro').get(`/messages/${ids.root}/thread`).expect(200);
    expect(thread.body.parent.replyCount).toBe(1);
    expect(thread.body.replies.map((r: { id: string }) => r.id)).toEqual([reply.body.id]);

    const page = await as('pedro').get(`/channels/${ids.general}/messages`).expect(200);
    expect(page.body.messages.some((m: { id: string }) => m.id === reply.body.id)).toBe(false); // respostas ficam na thread

    const threads = await as('ana').get('/threads').expect(200);
    expect(threads.body.some((t: { id: string }) => t.id === ids.root)).toBe(true);

    const on = await as('bruno').post(`/messages/${ids.root}/reactions`, { emoji: '👍' }).expect(200);
    expect(on.body.reactions).toEqual([{ emoji: '👍', userIds: [ids.bruno] }]);
    const off = await as('bruno').post(`/messages/${ids.root}/reactions`, { emoji: '👍' }).expect(200);
    expect(off.body.reactions).toEqual([]);

    await as('ana').patch(`/messages/${ids.root}`, { content: 'hackeado' }).expect(403);
    const edited = await as('pedro').patch(`/messages/${ids.root}`, { content: 'Editada' }).expect(200);
    expect(edited.body).toMatchObject({ content: 'Editada', mentions: [] });
    expect(edited.body.editedAt).toBeTruthy();

    await as('pedro').del(`/messages/${reply.body.id}`).expect(204); // admin apaga a de outra pessoa
    const afterDelete = await as('pedro').get(`/messages/${ids.root}/thread`);
    expect(afterDelete.body.parent.replyCount).toBe(0);
    expect(afterDelete.body.replies[0]).toMatchObject({ deleted: true, content: '' });
  });

  it('ir até uma mensagem antiga: página de um pouco antes dela até a mais nova', async () => {
    const channel = await as('pedro').post('/channels', { name: `e2e-around-${Date.now().toString(36)}`, kind: 'PRIVATE', memberIds: [ids.ana] }).expect(201);
    createdChannels.push(channel.body.id);
    const sent: string[] = [];
    for (let i = 0; i < 15; i++) {
      const m = await as('pedro').post(`/channels/${channel.body.id}/messages`, { content: `msg ${i}` }).expect(201);
      sent.push(m.body.id);
    }
    const reply = await as('ana').post(`/channels/${channel.body.id}/messages`, { content: 'na thread', parentId: sent[12] }).expect(201);

    const page = await as('ana').get(`/channels/${channel.body.id}/messages?around=${sent[12]}`).expect(200);
    // 10 antes dela, ela e as 2 mais novas; ainda há mais antigas para carregar rolando.
    expect(page.body).toMatchObject({ found: true, hasMore: true });
    expect(page.body.messages.map((m: { id: string }) => m.id)).toEqual(sent.slice(2));

    // Resposta de thread abre na mensagem-pai.
    const viaReply = await as('ana').get(`/channels/${channel.body.id}/messages?around=${reply.body.id}`).expect(200);
    expect(viaReply.body.messages[10].id).toBe(sent[12]);

    // Mensagem de outro canal não vaza: abre nas mais novas.
    const other = await as('ana').get(`/channels/${channel.body.id}/messages?around=${ids.root}`).expect(200);
    expect(other.body.found).toBe(false);
    await as('bruno').get(`/channels/${channel.body.id}/messages?around=${sent[12]}`).expect(404);
  });

  it('seções: só admin cria, renomeia, ordena e exclui; canal volta para Canais', async () => {
    await as('ana').post('/channel-sections', { name: 'Não pode' }).expect(403);
    const a = await as('pedro').post('/channel-sections', { name: 'E2E A' }).expect(201);
    const b = await as('pedro').post('/channel-sections', { name: 'E2E B' }).expect(201);
    try {
      await as('ana').patch(`/channel-sections/${a.body.id}`, { name: 'x' }).expect(403);
      expect((await as('pedro').patch(`/channel-sections/${a.body.id}`, { name: 'E2E Projetos' }).expect(200)).body.name).toBe('E2E Projetos');

      const before = (await as('pedro').get('/channels')).body.sections.map((s: { id: string }) => s.id);
      await as('pedro').post('/channel-sections/order', { ids: [b.body.id] }).expect(400); // faltam seções
      const order = [b.body.id, ...before.filter((id: string) => id !== b.body.id)];
      await as('pedro').post('/channel-sections/order', { ids: order }).expect(204);
      expect((await as('ana').get('/channels')).body.sections.map((s: { id: string }) => s.id)).toEqual(order);

      const channel = await as('ana').post('/channels', { name: `e2e-sec-${Date.now().toString(36)}` }).expect(201);
      createdChannels.push(channel.body.id);
      await as('ana').patch(`/channels/${channel.body.id}`, { sectionId: a.body.id }).expect(200);
      await as('pedro').del(`/channel-sections/${a.body.id}`).expect(204);
      expect((await as('ana').get(`/channels/${channel.body.id}`)).body.sectionId).toBeNull();
    } finally {
      await prisma.channelSection.deleteMany({ where: { id: { in: [a.body.id, b.body.id] } } });
    }
  });

  it('conversa direta entre pessoas e status não existem mais', async () => {
    await as('pedro').post('/dms', { userIds: [ids.ana] }).expect(404);
    await as('pedro').get('/presence').expect(404);
    const sidebar = await as('pedro').get('/channels').expect(200);
    expect(sidebar.body).not.toHaveProperty('dms');
    expect(sidebar.body).toHaveProperty('agentDms');
  });

  it('remover da empresa tira a pessoa dos canais: se voltar, não recupera os privados', async () => {
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug: TENANT }, select: { id: true } });
    const user = await prisma.user.create({ data: { name: 'Temporária', email: `e2e-${Date.now()}@agent-central.local`, passwordHash: 'x' } });
    try {
      const member = await prisma.membership.create({ data: { tenantId: tenant.id, userId: user.id } });
      const secret = await as('pedro').post('/channels', { name: `e2e-priv-${Date.now().toString(36)}`, kind: 'PRIVATE', memberIds: [user.id] }).expect(201);
      createdChannels.push(secret.body.id);
      await as('pedro').del(`/team/members/${member.id}`).expect(204);
      const former = await as('ana').get('/team/former-members').expect(200);
      expect(former.body).toContainEqual({ id: user.id, name: 'Temporária' });
      const left = await prisma.channelMember.findMany({ where: { userId: user.id }, select: { channelId: true } });
      expect(left).toEqual([]);
    } finally {
      await prisma.user.delete({ where: { id: user.id } });
    }
  });

  it('canal privado, procurar canais e digitando', async () => {
    const name = `e2e-${Date.now().toString(36)}`;
    const created = await as('pedro')
      .post('/channels', { name, kind: 'PRIVATE', memberIds: [ids.ana] })
      .expect(201);
    createdChannels.push(created.body.id);
    expect(created.body.members.map((m: { id: string }) => m.id).sort()).toEqual([ids.pedro, ids.ana].sort());

    await as('bruno').get(`/channels/${created.body.id}`).expect(404);
    await as('bruno').post(`/channels/${created.body.id}/join`).expect(403);
    const browse = await as('bruno').get('/channels/browse').expect(200);
    expect(browse.body.some((c: { id: string }) => c.id === created.body.id)).toBe(false);
    await as('pedro').post('/channels', { name, kind: 'PUBLIC' }).expect(409);

    const pedroSocket = await connect('pedro');
    const anaSocket = await connect('ana');
    const typing = next<{ userId: string }>(anaSocket, 'typing');
    pedroSocket.emit('typing', { channelId: created.body.id });
    expect((await typing).userId).toBe(ids.pedro);
  });

  it('socket sem token ou de outra empresa é recusado', async () => {
    const socket = io(baseUrl, { auth: { token: 'x', tenant: TENANT }, transports: ['websocket'] });
    sockets.push(socket);
    const error = await next<{ message: string }>(socket, 'auth_error');
    expect(error.message).toMatch(/Token/);
  });
});
