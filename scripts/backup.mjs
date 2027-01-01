// Backup do banco. Uso: pnpm db:backup
// Liga o Postgres embutido se for preciso (e desliga no fim).
// Guarda os BACKUP_KEEP mais recentes em BACKUP_DIR; só apaga antigos depois de um backup novo conferido.
import { appendFileSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { checkFile, exportDatabase, keyIdOf } from '../api/src/backup/database-dump.ts';
import { BACKUP_DIR, BACKUP_NAME, DB, stamp } from './backup-files.mjs';
import { env, withServer } from './local-pg.mjs';

const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 30);

function log(line) {
  const text = `${new Date().toLocaleString('pt-BR')} ${line}`;
  console.log(text);
  appendFileSync(join(BACKUP_DIR, 'backup.log'), `${text}\n`);
}

async function main() {
  const file = join(BACKUP_DIR, `${DB}-${stamp()}.ndjson.gz`);
  const partial = `${file}.partial`;
  try {
    await withServer(() => exportDatabase(env('DATABASE_URL'), partial, { keyId: keyIdOf(env('APP_ENCRYPTION_KEY') ?? '') }));
    const tables = Object.keys((await checkFile(partial)).tables).length; // relê tudo: pega arquivo cortado no meio
    if (!tables) throw new Error('o arquivo gerado não tem dados de tabela');
    renameSync(partial, file);
    log(`ok ${file} (${(statSync(file).size / 1024).toFixed(0)} KB, ${tables} tabelas)`);
  } catch (e) {
    rmSync(partial, { force: true });
    throw e;
  }

  const old = readdirSync(BACKUP_DIR).filter((f) => BACKUP_NAME.test(f)).sort().reverse().slice(KEEP);
  for (const f of old) rmSync(join(BACKUP_DIR, f));
  if (old.length) log(`apagados ${old.length} backups antigos (ficam os ${KEEP} mais recentes)`);
}

mkdirSync(BACKUP_DIR, { recursive: true });
main().catch((e) => {
  log(`ERRO ${e.message}`);
  process.exitCode = 1;
});
