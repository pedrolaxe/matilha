import 'dotenv/config';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { appliedMigrations, createFromFile, dropDatabase, LIMITS, withClient, withDatabase, type DumpHeader } from './../src/backup/database-dump.js';
import { Prisma } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Exportar e importar o banco inteiro: troca os dados do banco de teste e confere que voltam iguais.
const PASSWORD = process.env.SEED_ADMIN_PASSWORD!;
const TENANT = 'studio-1001';
const home = mkdtempSync(join(tmpdir(), 'matilha-e2e-'));

// Cada importação cria e migra um banco à parte: alguns testes fazem isso várias vezes.
describe('Banco de dados: exportar e importar (e2e)', { timeout: 30_000 }, () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tokens: Record<string, string> = {};
  const url = process.env.DATABASE_URL!;
  const api = () => request(app.getHttpServer());
  const auth = (who: string) => ({ authorization: `Bearer ${tokens[who]}` });
  const send = (body: Buffer, who = 'pedro') =>
    api().post('/api/admin/database/import').set(auth(who)).set('content-type', 'application/octet-stream').send(body);
  const download = async () => {
    const res = await api().get('/api/admin/database/export').set(auth('pedro')).buffer(true).parse((r, done) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c)).on('end', () => done(null, Buffer.concat(chunks)));
    }).expect(200);
    return res.body as Buffer;
  };
  const edit = (file: Buffer, change: (lines: string[]) => string[]) => gzipSync(change(gunzipSync(file).toString().split('\n')).join('\n'));
  const sideDatabases = async () =>
    (await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from pg_database where datname like '%_importar_%'`)[0].n;
  /** Tudo o que há nas tabelas, para comparar antes e depois. */
  const snapshot = () =>
    withClient(url, async (db) => {
      const { rows } = await db.query<{ t: string }>(`select relname as t from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname not in ('RefreshToken', 'Job', 'JobSchedule') order by 1`);
      const out: Record<string, string> = {};
      for (const { t } of rows) out[t] = (await db.query<{ h: string }>(`select count(*) || ':' || coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as h from "${t}" x`)).rows[0].h;
      return out;
    });

  beforeAll(async () => {
    process.env.BACKUP_DIR = join(home, 'backups');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    for (const [who, email] of Object.entries({ pedro: process.env.SEED_ADMIN_EMAIL!, ana: 'ana.po@agent-central.local' })) {
      tokens[who] = (await api().post('/api/auth/login').send({ email, password: PASSWORD }).expect(200)).body.accessToken;
    }
  });
  afterAll(async () => {
    await app.close();
    delete process.env.BACKUP_DIR;
    rmSync(home, { recursive: true, force: true });
  });

  it('a busca ignora maiúscula também nas letras acentuadas (depende da localidade do Postgres)', async () => {
    const [row] = await prisma.$queryRaw<{ ok: boolean }[]>`select to_tsvector('portuguese', 'ÉPICO') @@ websearch_to_tsquery('portuguese', 'épico') as ok`;
    expect(row.ok).toBe(true);
  });

  it('só o super admin exporta e importa', async () => {
    await api().get('/api/admin/database/export').expect(401);
    await api().get('/api/admin/database/export').set(auth('ana')).expect(403);
    await send(Buffer.from('x'), 'ana').expect(403);
    await api().post('/api/admin/database/import/00000000-0000-4000-8000-000000000000').set(auth('ana')).expect(403);
  });

  it('exporta, confere sem mudar nada, importa e tudo volta igual (com cópia do que havia)', async () => {
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug: TENANT } });
    const user = await prisma.user.findFirstOrThrow();
    // Casos que costumam se perder no caminho: aspas, tab, quebra de linha, emoji, JSON null, listas e decimais.
    const text = 'É "difícil"\t\\n de\nverdade 🐺 \\ {a,b} #fim';
    const channel = await prisma.channel.create({ data: { tenantId: tenant.id, name: `e2e-banco-${Date.now().toString(36)}`, kind: 'PRIVATE', createdById: user.id } });
    const message = await prisma.message.create({ data: { tenantId: tenant.id, channelId: channel.id, authorType: 'USER', userId: user.id, content: text } });
    const agent = await prisma.agent.findFirstOrThrow({ where: { tenantId: tenant.id } });
    const run = (trace?: typeof Prisma.JsonNull) =>
      prisma.agentRun.create({
        data: { tenantId: tenant.id, agentId: agent.id, channelId: channel.id, triggerMessageId: message.id, chainId: message.id, model: 'x', status: 'DONE', costUsd: '0.123457', trace },
      });
    await run(Prisma.JsonNull);
    await run();
    try {
      const before = await snapshot();
      const file = await download();
      const plain = gunzipSync(file).toString();
      const header = JSON.parse(plain.slice(0, plain.indexOf('\n'))) as DumpHeader;
      expect(Object.keys(header.tables)).not.toEqual(expect.arrayContaining(['RefreshToken']));
      expect(plain).not.toContain(process.env.APP_ENCRYPTION_KEY!);

      // Depois do arquivo, o banco muda.
      await prisma.message.update({ where: { id: message.id }, data: { content: 'mudou' } });
      await prisma.channel.create({ data: { tenantId: tenant.id, name: 'e2e-depois', kind: 'PRIVATE', createdById: user.id } });
      const changed = await snapshot();

      const preview = (await send(file).expect(201)).body;
      expect(preview).toMatchObject({ sameKey: true, includesYou: true, people: await prisma.user.count(), companies: expect.arrayContaining([tenant.name]) });
      expect(await snapshot()).toEqual(changed);
      expect(await sideDatabases()).toBe(1);

      const applied = (await api().post(`/api/admin/database/import/${preview.id}`).set(auth('pedro')).expect(200)).body;
      expect(await snapshot()).toEqual(before);
      expect(await sideDatabases()).toBe(0);
      // A busca é coluna gerada: refeita na importação.
      const hit = await prisma.$queryRaw<{ id: string }[]>`select id from "Message" where search @@ to_tsquery('portuguese', 'verdade') and "channelId" = ${channel.id}::uuid`;
      expect(hit).toHaveLength(1);

      // A cópia de segurança tem o que havia logo antes.
      expect(readdirSync(join(home, 'backups'))).toHaveLength(1);
      const side = `${new URL(url).pathname.slice(1)}_copia`;
      await dropDatabase(url, side);
      await createFromFile(url, side, applied.safetyCopy as string);
      const old = await withClient(withDatabase(url, side), (db) => db.query(`select content from "Message" where id = $1`, [message.id]));
      expect(old.rows).toEqual([{ content: 'mudou' }]);
      await dropDatabase(url, side);

      // Usado uma vez, o arquivo conferido não vale mais.
      await api().post(`/api/admin/database/import/${preview.id}`).set(auth('pedro')).expect(404);
    } finally {
      await prisma.channel.deleteMany({ where: { OR: [{ id: channel.id }, { name: 'e2e-depois' }] } });
    }
  });

  it('arquivo errado é recusado com explicação, sem mudar o banco nem deixar sobras', async () => {
    const before = await snapshot();
    const file = await download();
    const refused = async (body: Buffer, message: RegExp) => expect((await send(body).expect(400)).body.message).toMatch(message);
    await refused(Buffer.from('não é gzip'), /não é um backup/);
    await refused(gzipSync('{"a":1}\n'), /não é um backup/);
    await refused(file.subarray(0, file.length / 2), /corrompido|incompleto/);
    await refused(edit(file, (l) => l.slice(0, -5)), /incompleto|não conferem/);
    await refused(edit(file, ([head, ...l]) => [head.replace('"migrations":[', '"migrations":["29990101000000_futura",'), ...l]), /versão mais nova/);
    await refused(edit(file, ([head, ...l]) => [head.replace('"migrations":[', '"migrations":["../../../etc",'), ...l]), /versão mais nova/);
    await refused(edit(file, ([head, ...l]) => [head, ...l.map((x) => (x.startsWith('User\t') ? x.replace('false', 'true') : x))]), /não conferem/);
    await api().post('/api/admin/database/import').set(auth('pedro')).send({ a: 1 }).expect(415);
    expect(await snapshot()).toEqual(before);
    expect(await sideDatabases()).toBe(0);
  });

  it('sessão dentro do arquivo não entra, e conteúdo grande demais é recusado', async () => {
    await api().post('/api/auth/login').send({ email: process.env.SEED_ADMIN_EMAIL!, password: PASSWORD }).expect(200);
    const [session] = await withClient(url, async (db) =>
      (await db.query<{ cols: string[]; row: string; hash: string }>(`
        select array(select attname::text from pg_attribute where attrelid = '"RefreshToken"'::regclass and attnum > 0 and not attisdropped order by attnum) as cols,
               (select json_agg(v.value order by v.ordinality)::text from json_each_text(row_to_json(t)) with ordinality v) as row,
               md5(md5(t::text)) as hash
        from "RefreshToken" t limit 1`)).rows);
    expect(session).toBeDefined();
    const file = await download();
    const withSession = edit(file, ([head, ...l]) => {
      const header = JSON.parse(head) as DumpHeader;
      header.tables.RefreshToken = { columns: session.cols, rows: 1, hash: session.hash };
      return [JSON.stringify(header), `RefreshToken\t${session.row}`, ...l];
    });
    const path = join(home, 'sessao.ndjson.gz');
    writeFileSync(path, withSession);
    const side = `${new URL(url).pathname.slice(1)}_sessao`;
    await dropDatabase(url, side);
    await createFromFile(url, side, path);
    const { rows } = await withClient(withDatabase(url, side), (db) => db.query('select count(*)::int as n from "RefreshToken"'));
    await dropDatabase(url, side);
    expect(rows).toEqual([{ n: 0 }]);

    const { lineChars, totalChars } = LIMITS;
    try {
      LIMITS.lineChars = 1000;
      expect((await send(gzipSync('a'.repeat(5000))).expect(400)).body.message).toMatch(/grande demais/);
      LIMITS.lineChars = lineChars;
      LIMITS.totalChars = 1000;
      expect((await send(gzipSync('a\n'.repeat(5000))).expect(400)).body.message).toMatch(/grande demais|não é um backup/);
      expect((await send(file).expect(400)).body.message).toMatch(/grande demais/);
    } finally {
      Object.assign(LIMITS, { lineChars, totalChars });
    }
    expect(await sideDatabases()).toBe(0);
  });

  it('outra chave de criptografia é avisada; cancelar apaga o banco à parte', async () => {
    const other = edit(await download(), ([head, ...l]) => [head.replace(/"keyId":"[0-9a-f]+"/, '"keyId":"0000000000000000"'), ...l]);
    const preview = (await send(other).expect(201)).body;
    expect(preview.sameKey).toBe(false);
    expect(await sideDatabases()).toBe(1);
    await api().delete(`/api/admin/database/import/${preview.id}`).set(auth('pedro')).expect(204);
    expect(await sideDatabases()).toBe(0);
  });

  it('backup de uma versão anterior é atualizado ao entrar', async () => {
    const file = join(home, 'antigo.ndjson.gz');
    // A última migração só cria as filas, que não vão no arquivo: sem ela, este é um backup da versão anterior.
    writeFileSync(file, edit(await download(), ([head, ...l]) => {
      const header = JSON.parse(head) as DumpHeader;
      header.migrations = header.migrations.filter((m) => !m.endsWith('_local_jobs'));
      return [JSON.stringify(header), ...l];
    }));
    const side = `${new URL(url).pathname.slice(1)}_antigo`;
    await dropDatabase(url, side);
    await createFromFile(url, side, file);
    try {
      const [now, upgraded] = await Promise.all([url, withDatabase(url, side)].map((u) => withClient(u, appliedMigrations)));
      expect(upgraded).toEqual(now);
      await withClient(withDatabase(url, side), (db) => db.query('select count(*) from "Job"'));
    } finally {
      await dropDatabase(url, side);
    }
  });
});
