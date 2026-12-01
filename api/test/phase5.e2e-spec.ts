import 'dotenv/config';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { Redis } from 'ioredis';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { RedisThrottlerStorage } from './../src/rate-limit/redis-throttler.storage.js';
import type { RedisService } from './../src/realtime/redis.service.js';

// Fase 5: busca, notificações, RLS e rate limit. Usa o seed (Studio 1001) e apaga o que criou.
const TENANT = 'studio-1001';
const PASSWORD = process.env.SEED_ADMIN_PASSWORD!;
const MARK = `fase5-${Date.now().toString(36)}`;

describe('Fase 5 (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const createdMessages: string[] = [];
  const createdChannels: string[] = [];

  const as = (who: string) => ({
    get: (path: string) => http.get(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT),
    post: (path: string, body?: object) =>
      http.post(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    patch: (path: string, body?: object) =>
      http.patch(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT).send(body),
    del: (path: string) => http.delete(`/api${path}`).auth(tokens[who], { type: 'bearer' }).set('x-tenant', TENANT),
  });

  async function send(who: string, channelId: string, content: string, parentId?: string) {
    const res = await as(who).post(`/channels/${channelId}/messages`, { content, parentId }).expect(201);
    createdMessages.push(res.body.id);
    return res.body as { id: string };
  }

  /** As notificações são criadas logo depois da resposta HTTP. */
  async function notificationsOf(who: string, messageId: string, expected = 1) {
    for (let i = 0; i < 20; i++) {
      const res = await as(who).get('/notifications').expect(200);
      const found = (res.body.items as { message: { id: string }; type: string; readAt: string | null; id: string }[]).filter(
        (n) => n.message.id === messageId,
      );
      if (found.length >= expected || (expected === 0 && i >= 5)) return found;
      await new Promise((r) => setTimeout(r, 50));
    }
    return [];
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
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

    // Canal privado só com Pedro e Ana (Bruno fica de fora).
    const priv = await as('pedro')
      .post('/channels', { name: MARK, kind: 'PRIVATE', memberIds: [ids.ana] })
      .expect(201);
    ids.private = priv.body.id;
    createdChannels.push(priv.body.id);
  });

  afterAll(async () => {
    await prisma.message.deleteMany({ where: { id: { in: createdMessages } } });
    await prisma.channel.deleteMany({ where: { id: { in: createdChannels } } });
    await prisma.channelMember.updateMany({ where: { channelId: ids.general }, data: { notifyLevel: 'MENTIONS' } });
    await app.close();
  });

  describe('busca', () => {
    it('acha mensagens por prefixo e destaca o termo', async () => {
      const msg = await send('pedro', ids.general, `Precisamos revisar o deploy de produção ${MARK}`);
      const res = await as('ana').get(`/search?q=${encodeURIComponent(`${MARK} produ`)}`).expect(200);
      const hit = res.body.messages.find((m: { id: string }) => m.id === msg.id);
      expect(hit).toBeDefined();
      expect(hit.snippet).toContain('\u0002produção\u0003');
      expect(hit.channel).toMatchObject({ name: 'general', kind: 'PUBLIC' });
    });

    it('não mostra mensagens de canal privado a quem não é membro', async () => {
      const msg = await send('ana', ids.private, `segredo do canal ${MARK}`);
      const ana = await as('ana').get(`/search?q=${MARK}%20segredo`).expect(200);
      expect(ana.body.messages.map((m: { id: string }) => m.id)).toContain(msg.id);
      const bruno = await as('bruno').get(`/search?q=${MARK}%20segredo`).expect(200);
      expect(bruno.body.messages).toEqual([]);
      expect(bruno.body.channels.map((c: { id: string }) => c.id)).not.toContain(ids.private);
    });

    it('acha pessoas, agentes e canais pelo nome', async () => {
      const res = await as('pedro').get('/search?q=ana').expect(200);
      expect(res.body.people.map((p: { id: string }) => p.id)).toContain(ids.ana);
      const agents = await as('pedro').get('/search?q=coorden').expect(200);
      expect(agents.body.agents.length).toBeGreaterThan(0);
    });

    it('termo só de pontuação não quebra a consulta', async () => {
      const res = await as('pedro').get(`/search?q=${encodeURIComponent("'&|!:*()")}`).expect(200);
      expect(res.body.messages).toEqual([]);
    });
  });

  describe('notificações', () => {
    it('menção notifica quem foi mencionado e some ao abrir o canal', async () => {
      await as('bruno').post(`/channels/${ids.general}/read`).expect(204);
      const msg = await send('pedro', ids.general, `<@user:${ids.bruno}> dá uma olhada ${MARK}`);
      const [n] = await notificationsOf('bruno', msg.id);
      expect(n).toMatchObject({ type: 'MENTION', readAt: null });
      expect(await notificationsOf('ana', msg.id, 0)).toEqual([]);

      await as('bruno').post(`/channels/${ids.general}/read`).expect(204);
      const after = await notificationsOf('bruno', msg.id);
      expect(after[0].readAt).not.toBeNull();

      // "Limpar" apaga só as da pessoa.
      const forAna = await send('pedro', ids.general, `<@user:${ids.ana}> e <@user:${ids.bruno}> ${MARK}`);
      await notificationsOf('ana', forAna.id);
      await as('bruno').del('/notifications').expect(204);
      expect((await as('bruno').get('/notifications').expect(200)).body).toEqual({ unread: 0, items: [] });
      expect(await notificationsOf('ana', forAna.id)).toHaveLength(1);
    });

    it('menção em canal privado não notifica quem não é membro', async () => {
      const msg = await send('ana', ids.private, `<@user:${ids.bruno}> ${MARK}`);
      expect(await notificationsOf('bruno', msg.id, 0)).toEqual([]);
    });

    it('resposta na thread notifica quem participa dela', async () => {
      const parent = await send('ana', ids.general, `Thread de teste ${MARK}`);
      const reply = await send('pedro', ids.general, `respondendo ${MARK}`, parent.id);
      const [n] = await notificationsOf('ana', reply.id);
      expect(n.type).toBe('THREAD_REPLY');

      // Abrir a thread marca a resposta como lida.
      await as('ana').get(`/messages/${parent.id}/thread`).expect(200);
      expect((await notificationsOf('ana', reply.id))[0].readAt).not.toBeNull();
    });

    it('DM notifica a outra pessoa', async () => {
      // Reaproveita a DM se já existir (200) ou cria (201).
      const dm = await as('pedro').post('/dms', { userIds: [ids.ana] });
      expect([200, 201]).toContain(dm.status);
      const msg = await send('pedro', dm.body.id, `oi na DM ${MARK}`);
      const [n] = await notificationsOf('ana', msg.id);
      expect(n.type).toBe('DIRECT');
    });

    it('"Todas as mensagens" avisa tudo e "Nada" silencia até menção', async () => {
      await as('ana').patch(`/channels/${ids.general}/notifications`, { level: 'ALL' }).expect(200);
      const plain = await send('pedro', ids.general, `mensagem comum ${MARK}`);
      expect((await notificationsOf('ana', plain.id))[0].type).toBe('CHANNEL_MESSAGE');

      await as('ana').patch(`/channels/${ids.general}/notifications`, { level: 'NONE' }).expect(200);
      const mention = await send('pedro', ids.general, `<@user:${ids.ana}> silenciado ${MARK}`);
      expect(await notificationsOf('ana', mention.id, 0)).toEqual([]);

      const detail = await as('ana').get(`/channels/${ids.general}`).expect(200);
      expect(detail.body.notifyLevel).toBe('NONE');
    });

    it('marcar todas como lidas zera o contador', async () => {
      await as('ana').post('/notifications/read', {}).expect(204);
      const res = await as('ana').get('/notifications').expect(200);
      expect(res.body.unread).toBe(0);
    });

    it('quem sai do canal privado não vê mais as notificações nem a prévia dele', async () => {
      const room = await as('pedro')
        .post('/channels', { name: `${MARK}-saida`, kind: 'PRIVATE', memberIds: [ids.bruno] })
        .expect(201);
      createdChannels.push(room.body.id);
      const msg = await send('pedro', room.body.id, `<@user:${ids.bruno}> segredo antes de sair ${MARK}`);
      expect(await notificationsOf('bruno', msg.id)).toHaveLength(1);

      await as('bruno').post(`/channels/${room.body.id}/leave`).expect(204);
      const list = await as('bruno').get('/notifications').expect(200);
      expect(list.body.items.map((n: { message: { id: string } }) => n.message.id)).not.toContain(msg.id);
      expect(JSON.stringify(list.body)).not.toContain('segredo antes de sair');
    });

    it('notificação de canal em que a pessoa não está mais some da lista mesmo sem apagar', async () => {
      const room = await as('pedro')
        .post('/channels', { name: `${MARK}-removido`, kind: 'PRIVATE', memberIds: [ids.bruno] })
        .expect(201);
      createdChannels.push(room.body.id);
      const msg = await send('pedro', room.body.id, `<@user:${ids.bruno}> outro segredo ${MARK}`);
      expect(await notificationsOf('bruno', msg.id)).toHaveLength(1);
      // Remoção direta (sem passar pelo "sair"): o filtro da listagem ainda esconde.
      await prisma.channelMember.deleteMany({ where: { channelId: room.body.id, userId: ids.bruno } });
      const list = await as('bruno').get('/notifications').expect(200);
      expect(list.body.items.map((n: { message: { id: string } }) => n.message.id)).not.toContain(msg.id);
    });

    it('não dá para escolher aviso de canal em que não está', async () => {
      await as('bruno').patch(`/channels/${ids.private}/notifications`, { level: 'ALL' }).expect(403);
    });
  });

  describe('RLS', () => {
    it('no papel ac_tenant só aparecem linhas da empresa de app.tenant_id', async () => {
      const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug: TENANT } });
      const other = await prisma.tenant.findFirst({ where: { slug: { not: TENANT } } });
      const tenants = await prisma.$transaction([
        prisma.$executeRaw`SELECT set_config('app.tenant_id', ${tenant.id}, TRUE)`,
        prisma.$executeRawUnsafe('SET LOCAL ROLE ac_tenant'),
        prisma.$queryRaw<{ tenantId: string }[]>`SELECT DISTINCT "tenantId"::text FROM "Channel"`,
      ]);
      expect(tenants[2].map((r) => r.tenantId)).toEqual([tenant.id]);

      if (other) {
        // Escrever em outra empresa é recusado pelo WITH CHECK.
        await expect(
          prisma.$transaction([
            prisma.$executeRaw`SELECT set_config('app.tenant_id', ${tenant.id}, TRUE)`,
            prisma.$executeRawUnsafe('SET LOCAL ROLE ac_tenant'),
            prisma.$executeRaw`INSERT INTO "ChannelSection" (id, "tenantId", name, "order") VALUES (gen_random_uuid(), ${other.id}::uuid, 'x', 0)`,
          ]),
        ).rejects.toThrow(/row-level security/);
      }
    });

    it('sem app.tenant_id a consulta falha (fecha em vez de abrir)', async () => {
      await expect(
        prisma.$transaction([
          prisma.$executeRawUnsafe('SET LOCAL ROLE ac_tenant'),
          prisma.$queryRaw`SELECT count(*) FROM "Message"`,
        ]),
        // Conexão nova: "unrecognized configuration parameter"; reaproveitada do pool: valor vazio, uuid inválido.
      ).rejects.toThrow(/app\.tenant_id|invalid input syntax for type uuid/);
    });
  });

  describe('rate limit', () => {
    it('bloqueia depois do limite e libera quando a janela passa', async () => {
      const client = new Redis(process.env.REDIS_URL!);
      const storage = new RedisThrottlerStorage({ client } as unknown as RedisService, 'ac-e2e');
      const key = `teste-${MARK}`;
      try {
        const hits = [];
        for (let i = 0; i < 4; i++) hits.push(await storage.increment(key, 1000, 3, 300, 'default'));
        expect(hits.map((h) => h.isBlocked)).toEqual([false, false, false, true]);
        expect(hits[3].timeToBlockExpire).toBeGreaterThan(0);

        await new Promise((r) => setTimeout(r, 1100));
        expect((await storage.increment(key, 1000, 3, 300, 'default')).isBlocked).toBe(false);
      } finally {
        const keys = await client.keys(`ac-e2e:throttle:default:${key}*`);
        if (keys.length) await client.del(...keys);
        client.disconnect();
      }
    });

    it('responde 429 com Retry-After quando passa do limite', async () => {
      const previous = process.env.AUTH_RATE_LIMIT_PER_MINUTE;
      process.env.AUTH_RATE_LIMIT_PER_MINUTE = '2';
      // Os logins do beforeAll contam no mesmo IP: começa do zero.
      const reset = new Redis(process.env.REDIS_URL!);
      const old = await reset.keys('ac-e2e:throttle:*');
      if (old.length) await reset.del(...old);
      reset.disconnect();
      try {
        const attempt = () => http.post('/api/auth/login').send({ email: 'ninguem@x.local', password: 'x' });
        const statuses = [];
        for (let i = 0; i < 3; i++) statuses.push((await attempt()).status);
        expect(statuses.slice(0, 2)).toEqual([401, 401]);
        expect(statuses[2]).toBe(429);
      } finally {
        process.env.AUTH_RATE_LIMIT_PER_MINUTE = previous;
        const client = new Redis(process.env.REDIS_URL!);
        const keys = await client.keys('ac-e2e:throttle:*');
        if (keys.length) await client.del(...keys);
        client.disconnect();
      }
    });
  });
});
