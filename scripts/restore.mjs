// Restaura um backup. Uso: pnpm db:restore [arquivo] [--aplicar]
// Sem --aplicar, restaura num banco à parte, para conferir. Com --aplicar, ele vira o banco da central e o
// atual é renomeado, não apagado. Sem arquivo, usa o backup mais recente.
import { readdirSync } from 'node:fs';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import { createFromFile, keyIdOf, withClient, withDatabase } from '../api/src/backup/database-dump.ts';
import { BACKUP_DIR, BACKUP_NAME, DB, stamp } from './backup-files.mjs';
import { env, withServer } from './local-pg.mjs';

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
  return new Promise((done) => {
    const socket = connect({ port: Number(env('API_PORT')) || 4100, host: '127.0.0.1', timeout: 2000 });
    const end = (up) => {
      socket.destroy();
      done(up);
    };
    socket.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false));
  });
}

async function restore(file) {
  const url = env('DATABASE_URL');
  /** Roda numa conexão só e devolve a primeira coluna da primeira linha, como texto. */
  const query = (sql, db = 'postgres') =>
    withClient(withDatabase(url, db), async (c) => {
      const result = await c.query({ text: sql, rowMode: 'array' });
      return String((Array.isArray(result) ? result.at(-1) : result).rows[0]?.[0] ?? '');
    });

  const when = stamp().replace('-', '_');
  const target = `${DB}_restaurado_${when}`;
  const header = await createFromFile(url, target, file);
  if (header.keyId && header.keyId !== keyIdOf(env('APP_ENCRYPTION_KEY') ?? '')) {
    console.warn('Atenção: este backup é de outra APP_ENCRYPTION_KEY. As chaves do OpenRouter e das integrações não vão abrir.');
  }
  const counts = await query(`select (select count(*) from "Tenant") || ' empresas, ' || (select count(*) from "Agent") || ' agentes, ' || (select count(*) from "Message") || ' mensagens'`, target);
  console.log(`Restaurado de ${file}\nBanco ${target}: ${counts}`);

  if (!apply) {
    console.log('A central continua no banco atual. Para trocar, pare o pnpm dev e rode de novo com --aplicar.');
    return;
  }
  const exists = (await query(`select 1 from pg_database where datname = '${DB}'`)) === '1';
  const previous = `${DB}_antes_${when}`;
  if (exists) {
    const open = Number(await query(`select count(*) from pg_stat_activity where datname = '${DB}'`));
    if (open) throw new Error(`a central ainda usa o banco (${open} conexões): pare o pnpm dev e tente de novo`);
  }
  // Numa transação só: ou troca os dois nomes, ou nenhum.
  const swap = exists ? `alter database ${DB} rename to ${previous}; ` : '';
  await query(`begin; ${swap}alter database ${target} rename to ${DB}; commit;`);
  console.log(`Pronto: a central usa o backup.${exists ? ` O banco de antes ficou em ${previous}.` : ''}`);
}

async function main() {
  if (unknown) throw new Error(`opção desconhecida: ${unknown}`);
  const file = given ? resolve(process.env.INIT_CWD || '.', given) : latest();
  if (file.endsWith('.dump')) throw new Error('os backups .dump eram do tempo do Docker e não abrem mais aqui; use um .ndjson.gz');
  if (apply && (await apiIsUp())) throw new Error('a central está no ar: pare o pnpm dev e tente de novo (nada foi mudado)');
  await withServer(() => restore(file));
}

main().catch((e) => {
  console.error(`ERRO ${e.message}`);
  process.exitCode = 1;
});
