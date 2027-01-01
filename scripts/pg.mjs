// Peças comuns do backup e da restauração. Os .dump (pg_dump) rodam dentro do contêiner do docker-compose;
// os .ndjson.gz (Postgres local e página Banco de dados) são do database-dump.ts da API.
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DB = 'agent_central';
export const BACKUP_NAME = /^agent_central-\d{8}-\d{6}\.(dump|ndjson\.gz)$/;
export const DB_USER = 'agent';
export const BACKUP_DIR = process.env.BACKUP_DIR || 'P:/Backups/agent-central';

/** Id do contêiner do Postgres, ou null se ele (ou o Docker) não estiver de pé. */
export function container() {
  if (process.env.PG_CONTAINER) return process.env.PG_CONTAINER;
  try {
    const id = execFileSync('docker', ['compose', 'ps', '-q', '--status', 'running', 'postgres'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    return id.trim() || null;
  } catch {
    return null;
  }
}

/** Roda um programa no contêiner. `stdin` e `stdout` aceitam descritores de arquivo. */
export function inPg(id, args, { stdin = 'ignore', stdout = 'pipe' } = {}) {
  const out = execFileSync('docker', ['exec', ...(stdin === 'ignore' ? [] : ['-i']), id, ...args], {
    stdio: [stdin, stdout, 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return out ? out.toString('utf8').trim() : '';
}

export function sql(id, query, db = 'postgres') {
  return inPg(id, ['psql', '-U', DB_USER, '-d', db, '-v', 'ON_ERROR_STOP=1', '-Atc', query]);
}

export function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}
