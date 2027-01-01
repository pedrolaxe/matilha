// Restaura um backup. Uso: pnpm db:restore [arquivo] [--aplicar]
// Sem --aplicar, restaura num banco à parte, para conferir. Com --aplicar, ele vira o banco da central e o
// atual é renomeado, não apagado. Sem arquivo, usa o backup mais recente.
import { closeSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import { createFromFile, keyIdOf, withClient, withDatabase } from '../api/src/backup/database-dump.ts';
import { env, isLocal, start, stop } from './local-pg.mjs';
import { BACKUP_DIR, BACKUP_NAME, DB, DB_USER, ROOT, container, inPg, sql, stamp } from './pg.mjs';

const args = process.argv.slice(2);
const apply = args.includes('--aplicar');
const unknown = args.find((a) => a.startsWith('-') && a !== '--aplicar');
const given = args.find((a) => !a.startsWith('-'));

function latest() {
  const last = readdirSync(BACKUP_DIR).filter((f) => BACKUP_NAME.test(f)).sort().at(-1);
  if (!last) throw new Error(`nenhum backup em ${BACKUP_DIR}`);
  return join(BACKUP_DIR, last);
}

/** Conexões abertas não bastam para saber se a central está no ar: o pool da API as fecha quando fica parado. */
function apiIsUp() {
  let port = 4100;
  try {
    port = Number(readFileSync(join(ROOT, 'api/.env'), 'utf8').match(/^API_PORT=\D?(\d+)/m)?.[1]) || port;
  } catch {
    // sem api/.env: porta padrão
  }
  return new Promise((done) => {
    const socket = connect({ port, host: '127.0.0.1', timeout: 2000 });
    const end = (up) => {
      socket.destroy();
      done(up);
    };
    socket.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false));
  });
}

/** .dump: pg_restore dentro do contêiner. */
function docker() {
  const id = container();
  if (!id) throw new Error('este backup precisa do Postgres do Docker (abra o Docker Desktop e rode docker compose up -d postgres)');
  return {
    query: (query, db) => sql(id, query, db),
    restore(file, database) {
      const input = openSync(file, 'r');
      try {
        // O papel do RLS é do servidor, não do banco: o dump não traz, e as permissões dependem dele.
        sql(id, `do $$ begin if not exists (select 1 from pg_roles where rolname = 'ac_tenant') then create role ac_tenant nologin; end if; end $$`);
        sql(id, `create database ${database}`);
        try {
          inPg(id, ['pg_restore', '-U', DB_USER, '-d', database, '--exit-on-error'], { stdin: input });
        } catch (e) {
          sql(id, `drop database ${database}`);
          throw e;
        }
      } finally {
        closeSync(input);
      }
    },
  };
}

let startedHere = false;

/** .ndjson.gz: no Postgres da DATABASE_URL, seja o local ou o do Docker. */
async function direct() {
  const url = env('DATABASE_URL');
  if (!url) throw new Error('falta a DATABASE_URL no api/.env');
  startedHere = isLocal() && (await start());
  return {
    query: (query, db = 'postgres') =>
      withClient(withDatabase(url, db), async (c) => {
        const result = await c.query({ text: query, rowMode: 'array' });
        return String((Array.isArray(result) ? result.at(-1) : result).rows[0]?.[0] ?? '');
      }),
    async restore(file, database) {
      const header = await createFromFile(url, database, file);
      if (header.keyId && header.keyId !== keyIdOf(env('APP_ENCRYPTION_KEY') ?? '')) {
        console.warn('Atenção: este backup é de outra APP_ENCRYPTION_KEY. As chaves do OpenRouter e das integrações não vão abrir.');
      }
    },
  };
}

async function main() {
  if (unknown) throw new Error(`opção desconhecida: ${unknown}`);
  const file = given ? resolve(process.env.INIT_CWD || '.', given) : latest();
  const old = file.endsWith('.dump');
  if (old && apply && isLocal()) throw new Error('um .dump só volta para o Postgres do Docker, e a central usa o local (nada foi mudado)');
  if (apply && !process.env.PG_CONTAINER && (await apiIsUp())) {
    throw new Error('a central está no ar: pare o pnpm dev e tente de novo (nada foi mudado)');
  }
  const server = old ? docker() : await direct();

  const when = stamp().replace('-', '_');
  const target = `${DB}_restaurado_${when}`;
  await server.restore(file, target);
  const counts = await server.query(`select (select count(*) from "Tenant") || ' empresas, ' || (select count(*) from "Agent") || ' agentes, ' || (select count(*) from "Message") || ' mensagens'`, target);
  console.log(`Restaurado de ${file}\nBanco ${target}: ${counts}`);

  if (!apply) {
    console.log('A central continua no banco atual. Para trocar, pare o pnpm dev e rode de novo com --aplicar.');
    return;
  }
  const exists = await server.query(`select 1 from pg_database where datname = '${DB}'`) === '1';
  const previous = `${DB}_antes_${when}`;
  if (exists) {
    const open = Number(await server.query(`select count(*) from pg_stat_activity where datname = '${DB}'`));
    if (open) throw new Error(`a central ainda usa o banco (${open} conexões): pare o pnpm dev e tente de novo`);
  }
  // Numa transação só: ou troca os dois nomes, ou nenhum.
  const swap = exists ? `alter database ${DB} rename to ${previous}; ` : '';
  await server.query(`begin; ${swap}alter database ${target} rename to ${DB}; commit;`);
  console.log(`Pronto: a central usa o backup.${exists ? ` O banco de antes ficou em ${previous}.` : ''}`);
}

main()
  .catch((e) => {
    console.error(`ERRO ${e.stderr?.toString().trim() || e.message}`);
    process.exitCode = 1;
  })
  .finally(() => startedHere && stop());
