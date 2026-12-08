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

  it('aviso na DM: silenciar não notifica; voltar a "todas" notifica', async () => {
    const dm = await as('pedro').post('/dms', { userIds: [ids.bruno] }).expect(200);
    const count = () => prisma.notification.count({ where: { userId: ids.bruno, channelId: dm.body.id } });
    await as('bruno').patch(`/channels/${dm.body.id}/notifications`, { level: 'NONE' }).expect(200);
    expect((await as('bruno').get(`/channels/${dm.body.id}`)).body.notifyLevel).toBe('NONE');
    const before = await count();
    const quiet = await as('pedro').post(`/channels/${dm.body.id}/messages`, { content: 'silenciosa' }).expect(201);
    createdMessages.push(quiet.body.id);
    await new Promise((r) => setTimeout(r, 500));
    expect(await count()).toBe(before);
    await as('bruno').patch(`/channels/${dm.body.id}/notifications`, { level: 'ALL' }).expect(200);
    const loud = await as('pedro').post(`/channels/${dm.body.id}/messages`, { content: 'com aviso' }).expect(201);
    createdMessages.push(loud.body.id);
    // O aviso é criado depois da resposta: espera um pouco.
    for (let i = 0; i < 30 && (await count()) === before; i++) await new Promise((r) => setTimeout(r, 100));
    expect(await count()).toBe(before + 1);
  });

  it('DM é reaproveitada e fica fechada para quem não está nela', async () => {
    // A DM Pedro↔Ana pode já existir no banco de dev: nesse caso não há evento nem limpeza.
    const before = await as('pedro').get('/channels');
    const existed = before.body.dms.some((d: { members: { id: string }[] }) =>
      d.members.length === 1 && d.members[0].id === ids.ana,
    );
    const anaSocket = await connect('ana');
    const changed = existed ? Promise.resolve() : next(anaSocket, 'channel.changed');
    const first = await as('pedro').post('/dms', { userIds: [ids.ana] }).expect(200);
    if (!existed) createdChannels.push(first.body.id);
    await changed;

    const again = await as('ana').post('/dms', { userIds: [ids.pedro] }).expect(200);
    expect(again.body.id).toBe(first.body.id);

    // A Ana já está na sala da DM sem reconectar.
    const live = next<{ content: string }>(anaSocket, 'message.created', (m) => m.content === 'só entre nós');
    const msg = await as('pedro').post(`/channels/${first.body.id}/messages`, { content: 'só entre nós' }).expect(201);
    createdMessages.push(msg.body.id);
    await live;

    await as('bruno').get(`/channels/${first.body.id}/messages`).expect(404);
    await as('bruno').post(`/channels/${first.body.id}/messages`, { content: 'oi' }).expect(404);

    const sidebar = await as('ana').get('/channels');
    expect(sidebar.body.dms.find((d: { id: string }) => d.id === first.body.id).members[0].id).toBe(ids.pedro);
  });

  it('excluir DM tira da minha lista; quem saiu da empresa aparece como excluído', async () => {
    const group = await as('pedro').post('/dms', { userIds: [ids.ana, ids.bruno] }).expect(200);
    const dmId: string = group.body.id;
    const pair = await as('pedro').post('/dms', { userIds: [ids.bruno] }).expect(200);
    const listed = (who: string) =>
      as(who)
        .get('/channels')
        .then((r) => r.body.dms.find((d: { id: string }) => d.id === dmId));

    // Bruno exclui: some só da lista dele; abrir de novo devolve a mesma conversa.
    await as('bruno').del(`/dms/${dmId}`).expect(204);
    expect(await listed('bruno')).toBeUndefined();
    expect(await listed('ana')).toBeDefined();
    await as('pedro').del(`/dms/${ids.general}`).expect(400);
    const reopened = await as('bruno').post('/dms', { userIds: [ids.pedro, ids.ana] }).expect(200);
    expect(reopened.body.id).toBe(dmId);
    expect(await listed('bruno')).toBeDefined();

    // Na DM 1:1, quem ficou continua escrevendo, e a mensagem traz a conversa de volta para quem excluiu.
    const pairListed = () =>
      as('bruno')
        .get('/channels')
        .then((r) => r.body.dms.find((d: { id: string }) => d.id === pair.body.id));
    await as('bruno').del(`/dms/${pair.body.id}`).expect(204);
    expect(await pairListed()).toBeUndefined();
    const back = await as('pedro').post(`/channels/${pair.body.id}/messages`, { content: 'voltei' }).expect(201);
    createdMessages.push(back.body.id);
    expect(await pairListed()).toMatchObject({ unread: 1 });

    // Bruno removido da empresa: marcado como excluído e a DM 1:1 fecha para envio.
    const membership = await prisma.membership.findFirstOrThrow({
      where: { userId: ids.bruno, tenant: { slug: TENANT } },
      select: { id: true },
    });
    await prisma.membership.update({ where: { id: membership.id }, data: { status: 'DISABLED' } });
    try {
      const dm = await listed('pedro');
      expect(dm.members.find((m: { id: string }) => m.id === ids.bruno).removed).toBe(true);
      expect(dm.members.find((m: { id: string }) => m.id === ids.ana).removed).toBe(false);
      const detail = await as('pedro').get(`/channels/${pair.body.id}`).expect(200);
      expect(detail.body.members.find((m: { id: string }) => m.id === ids.bruno).removed).toBe(true);
      await as('pedro').post(`/channels/${pair.body.id}/messages`, { content: 'oi?' }).expect(403);
      // No grupo ainda tem a Ana: dá para escrever.
      const msg = await as('pedro').post(`/channels/${dmId}/messages`, { content: 'seguimos' }).expect(201);
      createdMessages.push(msg.body.id);
    } finally {
      await prisma.membership.update({ where: { id: membership.id }, data: { status: 'ACTIVE' } });
    }
  });

  it('remover da empresa tira a pessoa dos canais: se voltar, não recupera os privados', async () => {
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug: TENANT }, select: { id: true } });
    const user = await prisma.user.create({ data: { name: 'Temporária', email: `e2e-${Date.now()}@agent-central.local`, passwordHash: 'x' } });
    try {
      const member = await prisma.membership.create({ data: { tenantId: tenant.id, userId: user.id } });
      const secret = await as('pedro').post('/channels', { name: `e2e-priv-${Date.now().toString(36)}`, kind: 'PRIVATE', memberIds: [user.id] }).expect(201);
      createdChannels.push(secret.body.id);
      const dm = await as('pedro').post('/dms', { userIds: [user.id] }).expect(200);
      createdChannels.push(dm.body.id);
      await as('pedro').del(`/team/members/${member.id}`).expect(204);
      const former = await as('ana').get('/team/former-members').expect(200);
      expect(former.body).toContainEqual({ id: user.id, name: 'Temporária' });
      const left = await prisma.channelMember.findMany({ where: { userId: user.id }, select: { channelId: true } });
      expect(left.map((m) => m.channelId)).toEqual([dm.body.id]); // só a DM fica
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

  it('status: escolhido pela pessoa, ausente sozinho quando ela fica parada, e "offline" some da lista', async () => {
    type Presence = { userId: string; status: string; online: boolean };
    // Ausente só quando todas as abas estão paradas: fecha os sockets dos testes anteriores.
    for (const s of sockets.splice(0)) s.disconnect();
    await new Promise((r) => setTimeout(r, 200));
    const anaSocket = await connect('ana');
    const pedroSocket = await connect('pedro');
    const pedroIs = (status: string) => next<Presence>(anaSocket, 'presence', (p) => p.userId === ids.pedro && p.status === status);
    const statusSeenByAna = async () => (await as('ana').get('/presence').expect(200)).body.statuses[ids.pedro] as string | undefined;
    try {
      expect(await statusSeenByAna()).toBe('available');

      // Ausente automático: o navegador avisa que parou e que voltou.
      let change = pedroIs('away');
      pedroSocket.emit('idle', { idle: true });
      await change;
      change = pedroIs('available');
      pedroSocket.emit('idle', { idle: false });
      await change;

      // Ocupado escolhido não vira ausente por estar parado.
      change = pedroIs('busy');
      await as('pedro').put('/presence', { status: 'busy' }).expect(200);
      await change;
      expect((await as('pedro').get('/presence').expect(200)).body.mine).toBe('busy');
      pedroSocket.emit('idle', { idle: true });
      await new Promise((r) => setTimeout(r, 200));
      expect(await statusSeenByAna()).toBe('busy');

      // "Aparecer offline": conectado, mas fora da lista dos outros.
      change = pedroIs('offline');
      await as('pedro').put('/presence', { status: 'offline' }).expect(200);
      expect((await change).online).toBe(false);
      expect(await statusSeenByAna()).toBeUndefined();

      await as('pedro').put('/presence', { status: 'sumido' }).expect(400);
    } finally {
      await as('pedro').put('/presence', { status: 'available' }).expect(200);
    }
  });
});
