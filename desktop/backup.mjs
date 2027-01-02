// Backup diário do app: um arquivo por dia, no mesmo formato de Configurações → Banco de dados.
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const NAME = /^matilha-(\d{8})-\d{6}\.ndjson\.gz$/;
const PARTIAL = /^matilha-\d{8}-\d{6}\.ndjson\.gz\.partial$/;
export const KEEP = 30;

const pad = (n) => String(n).padStart(2, '0');
const dayOf = (date) => `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
const timeOf = (date) => [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join('');

/**
 * Faz o backup de hoje, se ainda não houver, e devolve o arquivo (ou nada). `write` grava e confere o arquivo.
 * Os antigos só saem depois de um novo dar certo, e só os deste app: a pasta é a mesma do `pnpm db:backup`.
 */
export async function backupToday({ dir, write, now = new Date(), keep = KEEP }) {
  mkdirSync(dir, { recursive: true });
  const files = readdirSync(dir);
  if (files.some((file) => NAME.exec(file)?.[1] === dayOf(now))) return undefined;
  for (const file of files) if (PARTIAL.test(file)) rmSync(join(dir, file), { force: true }); // o app fechou no meio
  const file = join(dir, `matilha-${dayOf(now)}-${timeOf(now)}.ndjson.gz`);
  const partial = `${file}.partial`;
  try {
    await write(partial);
    renameSync(partial, file);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
  const old = readdirSync(dir).filter((name) => NAME.test(name)).sort().reverse().slice(keep);
  for (const name of old) rmSync(join(dir, name), { force: true });
  return file;
}
