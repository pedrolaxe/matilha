// Exporta e importa o banco inteiro num arquivo só, sem pg_dump (o Postgres embutido não traz).
// Usado pela API e pelos scripts da raiz, que rodam este .ts direto no Node: só sintaxe que o
// Node apaga (sem enum, decorator ou parâmetro-propriedade) e nenhum import local.
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream, existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import pg from 'pg';

const FORMAT = 1;
const END = '#fim';
const BATCH_ROWS = 200;
const BATCH_CHARS = 4 * 1024 * 1024;
const MIGRATIONS_TABLE = '_prisma_migrations';
/** Sessões abertas não saem nem entram: um backup não pode reviver uma sessão já encerrada. */
const SESSIONS = 'RefreshToken';
/** As filas são estado, não dado: as rotinas voltam ao agendador sozinhas. */
const NEVER = [MIGRATIONS_TABLE, 'Job', 'JobSchedule', SESSIONS];
/** Tetos do conteúdo descompactado: um arquivo pequeno pode virar um enorme. */
export const LIMITS = { totalChars: 8 * 1024 ** 3, lineChars: 64 * 1024 ** 2 };
/** Vale de src/ e de dist/. */
export const MIGRATIONS_DIR = join(import.meta.dirname, '../../prisma/migrations');

/** Onde ficam os backups quando BACKUP_DIR não diz outra pasta: %APPDATA%\Matilha\db. */
export const defaultBackupDir = () => (process.env.APPDATA ? join(process.env.APPDATA, 'Matilha', 'db') : join(homedir(), '.matilha', 'db'));

export interface TableInfo {
  columns: string[];
  rows: number;
  /** Soma do conteúdo: confere que o que entrou é o que saiu. */
  hash: string;
}

export interface DumpHeader {
  app: 'matilha';
  format: number;
  createdAt: string;
  /** Identifica a APP_ENCRYPTION_KEY sem revelar: com outra, chaves e tokens guardados não abrem. */
  keyId: string | null;
  migrations: string[];
  tables: Record<string, TableInfo>;
}

/** Arquivo que não serve ou estado que impede: a mensagem é para a pessoa. */
export class DumpError extends Error {}

export const keyIdOf = (encryptionKey: string) => createHmac('sha256', encryptionKey).update('matilha-backup').digest('hex').slice(0, 16);

export function withDatabase(url: string, database: string) {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

export const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

export async function withClient<T>(url: string, run: (db: pg.Client) => Promise<T>): Promise<T> {
  const db = new pg.Client({ connectionString: url });
  // Conexão derrubada no meio: a consulta em curso já rejeita; sem isto, derrubaria o processo.
  db.on('error', () => undefined);
  await db.connect();
  try {
    // O texto dos valores (e a soma) não pode depender da configuração do servidor.
    await db.query(`set timezone = 'UTC'; set datestyle = 'ISO, MDY'; set intervalstyle = 'postgres'; set bytea_output = 'hex'; set extra_float_digits = 1`);
    return await run(db);
  } finally {
    await db.end().catch(() => undefined);
  }
}

/** Tabelas do app com as colunas que se gravam (sem as geradas) e o tipo de cada uma. */
export async function schemaOf(db: pg.Client) {
  const { rows } = await db.query<{ table: string; column: string; type: string }>(`
    select c.relname as "table", a.attname as "column", format_type(a.atttypid, a.atttypmod) as "type"
    from pg_class c join pg_attribute a on a.attrelid = c.oid
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
    order by c.relname, a.attnum`);
  const tables = new Map<string, Map<string, string>>();
  for (const r of rows) {
    if (r.table === MIGRATIONS_TABLE) continue;
    if (!tables.has(r.table)) tables.set(r.table, new Map());
    tables.get(r.table)!.set(r.column, r.type);
  }
  return tables;
}

async function summarize(db: pg.Client, table: string, columns: string[]) {
  const { rows } = await db.query<{ rows: number; hash: string }>(`
    select count(*)::int as "rows", coalesce(md5(string_agg(h, '' order by h collate "C")), '') as "hash"
    from (select md5(row(${columns.map(quote).join(', ')})::text) as h from ${quote(table)}) t`);
  return rows[0];
}

/** Migrações já aplicadas num banco, na ordem. */
export async function appliedMigrations(db: pg.Client) {
  const { rows } = await db.query<{ name: string }>(
    `select migration_name as "name" from ${MIGRATIONS_TABLE} where finished_at is not null and rolled_back_at is null order by migration_name`,
  );
  return rows.map((r) => r.name);
}

function knownMigrations(dir: string) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'migration.sql')))
    .map((d) => d.name)
    .sort();
}

/** Grava o banco num arquivo. Tudo sai da mesma fotografia, mesmo com o sistema em uso. */
export async function exportDatabase(url: string, file: string, options: { keyId?: string | null } = {}): Promise<DumpHeader> {
  return withClient(url, async (db) => {
    await db.query('begin isolation level repeatable read read only');
    const header: DumpHeader = {
      app: 'matilha',
      format: FORMAT,
      createdAt: new Date().toISOString(),
      keyId: options.keyId ?? null,
      migrations: await appliedMigrations(db),
      tables: {},
    };
    for (const [table, columns] of await schemaOf(db)) {
      if (NEVER.includes(table)) continue;
      const names = [...columns.keys()];
      header.tables[table] = { columns: names, ...(await summarize(db, table, names)) };
    }

    const gzip = createGzip();
    const out = gzip.pipe(createWriteStream(file, { mode: 0o600 }));
    const written = finished(out);
    written.catch(() => undefined); // tratado no await do fim
    const write = async (line: string) => {
      if (out.errored) throw out.errored;
      if (!gzip.write(`${line}\n`)) await Promise.race([once(gzip, 'drain'), written]);
    };
    await write(JSON.stringify(header));
    for (const [table, { columns }] of Object.entries(header.tables)) {
      // Valores como texto: nada passa pelos números do JavaScript nem perde a diferença entre null e JSON null.
      await db.query(`declare linhas cursor for select json_build_array(${columns.map((c) => `${quote(c)}::text`).join(', ')})::text as "row" from ${quote(table)}`);
      for (;;) {
        const { rows } = await db.query<{ row: string }>('fetch 500 from linhas');
        if (!rows.length) break;
        for (const { row } of rows) await write(`${table}\t${row}`);
      }
      await db.query('close linhas');
    }
    await write(END);
    gzip.end();
    await written;
    return header;
  });
}

export async function* linesOf(file: string, limits = LIMITS) {
  const source = createReadStream(file);
  const gunzip = createGunzip();
  source.on('error', (e) => gunzip.destroy(e));
  source.pipe(gunzip).setEncoding('utf8');
  let rest = '';
  let total = 0;
  try {
    for await (const chunk of gunzip as AsyncIterable<string>) {
      total += chunk.length;
      if (total > limits.totalChars || rest.length + chunk.length > limits.lineChars) throw new DumpError('O conteúdo do arquivo é grande demais.');
      const parts = (rest + chunk).split('\n');
      rest = parts.pop()!;
      yield* parts;
    }
  } catch (e) {
    if (e instanceof DumpError) throw e;
    throw new DumpError('O arquivo está corrompido ou não é um backup da Matilha.');
  } finally {
    source.destroy();
  }
  if (rest) yield rest;
}

function parseHeader(line: string | undefined): DumpHeader {
  let header: DumpHeader | undefined;
  try {
    header = JSON.parse(line ?? '') as DumpHeader;
  } catch {
    // cai no erro abaixo
  }
  if (header?.app !== 'matilha' || !Array.isArray(header.migrations) || !header.tables) throw new DumpError('Este arquivo não é um backup da Matilha.');
  if (header.format !== FORMAT) throw new DumpError('Este backup é de uma versão mais nova da Matilha. Atualize o sistema e tente de novo.');
  return header;
}

export async function readHeader(file: string) {
  for await (const line of linesOf(file)) return parseHeader(line);
  return parseHeader(undefined);
}

/** Lê o arquivo inteiro e confere se está completo (sem tocar em banco nenhum). */
export async function checkFile(file: string) {
  const counts: Record<string, number> = {};
  let header: DumpHeader | undefined;
  let last = '';
  for await (const line of linesOf(file)) {
    if (!header) header = parseHeader(line);
    else if (line !== END) {
      const table = line.slice(0, line.indexOf('\t'));
      counts[table] = (counts[table] ?? 0) + 1;
    }
    last = line;
  }
  const ok = header && last === END && Object.entries(header.tables).every(([t, info]) => (counts[t] ?? 0) === info.rows);
  if (!header || !ok) throw new DumpError('O arquivo está incompleto.');
  return header;
}

/**
 * Troca todos os dados do banco pelos do arquivo, numa transação: ou entra tudo e confere
 * com as somas, ou nada muda. O banco precisa estar na mesma versão (migrações) do arquivo.
 */
export async function replaceData(url: string, file: string) {
  return withClient(url, async (db) => {
    await db.query('begin');
    await db.query(`set local lock_timeout = '15s'`);
    // Sem checar chave estrangeira linha a linha: a ordem das tabelas não importa (e a soma confere tudo no fim).
    await db.query('set local session_replication_role = replica');
    const schema = await schemaOf(db);
    await db.query(`truncate ${[...schema.keys()].map(quote).join(', ')}`);

    let header: DumpHeader | undefined;
    let ended = false;
    let table = '';
    let batch: string[] = [];
    let chars = 0;
    const flush = async () => {
      if (!batch.length) return;
      const types = schema.get(table)!;
      const { columns } = header!.tables[table];
      await db.query(
        `insert into ${quote(table)} (${columns.map(quote).join(', ')}) select ${columns.map((c, i) => `(r->>${i})::${types.get(c)}`).join(', ')} from json_array_elements($1::json) r`,
        [`[${batch.join(',')}]`],
      );
      batch = [];
      chars = 0;
    };
    for await (const line of linesOf(file)) {
      if (!header) {
        header = parseHeader(line);
        for (const [name, { columns }] of Object.entries(header.tables)) {
          const types = schema.get(name);
          if (!types || !columns.every((c) => types.has(c))) throw new DumpError(`O backup tem dados que este banco não conhece (${name}).`);
        }
        continue;
      }
      if (line === END) {
        ended = true;
        break;
      }
      const tab = line.indexOf('\t');
      const next = line.slice(0, tab);
      if (!Object.hasOwn(header.tables, next)) throw new DumpError('O arquivo está corrompido.');
      if (next !== table || batch.length >= BATCH_ROWS || chars >= BATCH_CHARS) {
        await flush();
        table = next;
      }
      batch.push(line.slice(tab + 1));
      chars += line.length;
    }
    await flush();
    if (!header || !ended) throw new DumpError('O arquivo está incompleto.');

    for (const [name, info] of Object.entries(header.tables)) {
      const got = await summarize(db, name, info.columns);
      if (got.rows !== info.rows || got.hash !== info.hash) throw new DumpError(`Os dados de ${name} não conferem com o arquivo.`);
    }
    await db.query('commit');
    return header;
  });
}

/** Cria um banco novo com o conteúdo do arquivo, já na versão atual. Se algo falhar, o banco não fica. */
export async function createFromFile(serverUrl: string, database: string, file: string, migrationsDir = MIGRATIONS_DIR) {
  const header = await readHeader(file);
  const known = knownMigrations(migrationsDir);
  const inFile = new Set(header.migrations);
  if (header.migrations.some((m) => !known.includes(m))) {
    throw new DumpError('Este backup é de uma versão mais nova da Matilha. Atualize o sistema e tente de novo.');
  }
  await withClient(withDatabase(serverUrl, 'postgres'), (db) => db.query(`create database ${quote(database)}`));
  const url = withDatabase(serverUrl, database);
  try {
    // Primeiro a versão do arquivo, depois os dados, depois o que veio de lá para cá.
    await migrate(url, known.filter((m) => inFile.has(m)), migrationsDir);
    await replaceData(url, file);
    // Arquivo de antes desta regra, ou montado à mão, pode trazer sessões.
    await withClient(url, (db) => db.query(`truncate ${quote(SESSIONS)}`));
    await migrate(url, known.filter((m) => !inFile.has(m)), migrationsDir);
    return header;
  } catch (e) {
    await dropDatabase(serverUrl, database);
    throw e;
  }
}

export async function dropDatabase(serverUrl: string, database: string) {
  await withClient(withDatabase(serverUrl, 'postgres'), (db) => db.query(`drop database if exists ${quote(database)} with (force)`));
}

/** Aplica migrações e anota na tabela do Prisma, para o `migrate deploy` seguir dali. */
async function migrate(url: string, names: string[], dir: string) {
  if (!names.length) return;
  await withClient(url, async (db) => {
    await db.query(`create table if not exists ${MIGRATIONS_TABLE} (
      id varchar(36) primary key not null, checksum varchar(64) not null, finished_at timestamptz, migration_name varchar(255) not null,
      logs text, rolled_back_at timestamptz, started_at timestamptz not null default now(), applied_steps_count integer not null default 0)`);
    for (const name of names) {
      const sql = readFileSync(join(dir, name, 'migration.sql'));
      await db.query('begin'); // a mudança e o registro dela entram juntos
      await db.query(sql.toString('utf8'));
      await db.query(`insert into ${MIGRATIONS_TABLE} (id, checksum, migration_name, finished_at, applied_steps_count) values ($1, $2, $3, now(), 1)`, [
        randomUUID(),
        createHash('sha256').update(sql).digest('hex'),
        name,
      ]);
      await db.query('commit');
    }
  });
}

/** Aplica o que falta, sem o CLI do Prisma (o app do Windows usa ao abrir). */
export async function migrateToLatest(url: string, dir = MIGRATIONS_DIR) {
  const done = await withClient<string[]>(url, async (db) => {
    const { rows } = await db.query<{ found: boolean }>(`select to_regclass('public.${MIGRATIONS_TABLE}') is not null as found`);
    return rows[0].found ? appliedMigrations(db) : [];
  });
  const known = knownMigrations(dir);
  if (done.some((name) => !known.includes(name))) throw new DumpError('Este banco é de uma versão mais nova da Matilha. Atualize o aplicativo.');
  await migrate(url, known.filter((name) => !done.includes(name)), dir);
}
