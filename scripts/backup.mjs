// Backup do banco para fora do Docker. Uso: pnpm db:backup
// Guarda os BACKUP_KEEP mais recentes em BACKUP_DIR; só apaga antigos depois de um backup novo conferido.
import { appendFileSync, closeSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { BACKUP_DIR, DB, DB_USER, container, inPg, stamp } from './pg.mjs';

const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 30);
const WAIT_MS = 5 * 60 * 1000; // o Docker Desktop demora a abrir depois do login
const NAME = /^agent_central-\d{8}-\d{6}\.dump$/;

function log(line) {
  const text = `${new Date().toLocaleString('pt-BR')} ${line}`;
  console.log(text);
  appendFileSync(join(BACKUP_DIR, 'backup.log'), `${text}\n`);
}

async function main() {
  const until = Date.now() + WAIT_MS;
  let id = container();
  while (!id && Date.now() < until) {
    await sleep(10_000);
    id = container();
  }
  if (!id) throw new Error('o Postgres não está rodando (abra o Docker Desktop e rode pnpm db:up)');

  const file = join(BACKUP_DIR, `${DB}-${stamp()}.dump`);
  const partial = `${file}.partial`;
  try {
    const out = openSync(partial, 'w');
    try {
      inPg(id, ['pg_dump', '-U', DB_USER, '-d', DB, '-Fc'], { stdout: out });
    } finally {
      closeSync(out);
    }
    // Ler o índice do arquivo pega dump cortado no meio.
    const input = openSync(partial, 'r');
    let tables;
    try {
      tables = inPg(id, ['pg_restore', '--list'], { stdin: input }).split('\n').filter((l) => l.includes('TABLE DATA')).length;
    } finally {
      closeSync(input);
    }
    if (!tables) throw new Error('o arquivo gerado não tem dados de tabela');
    renameSync(partial, file);
    log(`ok ${file} (${(statSync(file).size / 1024).toFixed(0)} KB, ${tables} tabelas)`);
  } catch (e) {
    rmSync(partial, { force: true });
    throw e;
  }

  const old = readdirSync(BACKUP_DIR).filter((f) => NAME.test(f)).sort().reverse().slice(KEEP);
  for (const f of old) rmSync(join(BACKUP_DIR, f));
  if (old.length) log(`apagados ${old.length} backups antigos (ficam os ${KEEP} mais recentes)`);
}

mkdirSync(BACKUP_DIR, { recursive: true });
main().catch((e) => {
  log(`ERRO ${e.stderr?.toString().trim() || e.message}`);
  process.exitCode = 1;
});
