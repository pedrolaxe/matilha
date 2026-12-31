// Restaura um backup. Uso: pnpm db:restore [arquivo.dump] [--aplicar]
// Sem --aplicar, restaura num banco à parte, para conferir. Com --aplicar, ele vira o banco da central e o
// atual é renomeado, não apagado. Sem arquivo, usa o backup mais recente.
import { closeSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import { BACKUP_DIR, DB, DB_USER, ROOT, container, inPg, sql, stamp } from './pg.mjs';

const args = process.argv.slice(2);
const apply = args.includes('--aplicar');
const unknown = args.find((a) => a.startsWith('-') && a !== '--aplicar');
const given = args.find((a) => !a.startsWith('-'));

function latest() {
  const last = readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.dump')).sort().at(-1);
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

async function main() {
  if (unknown) throw new Error(`opção desconhecida: ${unknown}`);
  const file = given ? resolve(process.env.INIT_CWD || '.', given) : latest();
  const id = container();
  if (!id) throw new Error('o Postgres não está rodando (abra o Docker Desktop e rode pnpm db:up)');
  if (apply && !process.env.PG_CONTAINER && (await apiIsUp())) {
    throw new Error('a central está no ar: pare o pnpm dev e tente de novo (nada foi mudado)');
  }

  const when = stamp().replace('-', '_');
  const target = `${DB}_restaurado_${when}`;
  const input = openSync(file, 'r');
  try {
    // O papel do RLS é do servidor, não do banco: o dump não traz, e as permissões dependem dele.
    sql(id, `do $$ begin if not exists (select 1 from pg_roles where rolname = 'ac_tenant') then create role ac_tenant nologin; end if; end $$`);
    sql(id, `create database ${target}`);
    try {
      inPg(id, ['pg_restore', '-U', DB_USER, '-d', target, '--exit-on-error'], { stdin: input });
    } catch (e) {
      sql(id, `drop database ${target}`);
      throw e;
    }
  } finally {
    closeSync(input);
  }
  const counts = sql(id, `select (select count(*) from "Tenant") || ' empresas, ' || (select count(*) from "Agent") || ' agentes, ' || (select count(*) from "Message") || ' mensagens'`, target);
  console.log(`Restaurado de ${file}\nBanco ${target}: ${counts}`);

  if (!apply) {
    console.log('A central continua no banco atual. Para trocar, pare o pnpm dev e rode de novo com --aplicar.');
    return;
  }
  const exists = sql(id, `select 1 from pg_database where datname = '${DB}'`) === '1';
  const previous = `${DB}_antes_${when}`;
  if (exists) {
    const open = Number(sql(id, `select count(*) from pg_stat_activity where datname = '${DB}'`));
    if (open) throw new Error(`a central ainda usa o banco (${open} conexões): pare o pnpm dev e tente de novo`);
  }
  // Numa transação só: ou troca os dois nomes, ou nenhum.
  const swap = exists ? `alter database ${DB} rename to ${previous}; ` : '';
  sql(id, `begin; ${swap}alter database ${target} rename to ${DB}; commit;`);
  console.log(`Pronto: a central usa o backup.${exists ? ` O banco de antes ficou em ${previous}.` : ''}`);
}

main().catch((e) => {
  console.error(`ERRO ${e.stderr?.toString().trim() || e.message}`);
  process.exitCode = 1;
});
