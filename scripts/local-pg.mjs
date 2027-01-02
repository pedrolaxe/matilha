// Postgres embutido: vem com o pnpm install e roda na máquina. Com LOCAL_POSTGRES=false no api/.env, os
// scripts usam o Postgres que estiver na DATABASE_URL, sem ligar nada. Usuário, senha, porta e banco saem da DATABASE_URL. Dados em ~/.matilha/postgres.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'api/package.json'));
const pg = require('pg');
const START_MS = 60_000;

/** api/.env, com as variáveis do ambiente na frente. */
export function env(name) {
  if (process.env[name] !== undefined) return process.env[name];
  const file = join(ROOT, 'api/.env');
  return existsSync(file) ? require('dotenv').parse(readFileSync(file))[name] : undefined;
}

export const isLocal = () => env('LOCAL_POSTGRES') !== 'false';
export const home = () => env('MATILHA_HOME') || join(homedir(), '.matilha');
const dataDir = () => join(home(), 'postgres');

function target() {
  const url = new URL(env('DATABASE_URL') ?? '');
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('a DATABASE_URL precisa apontar para 127.0.0.1 (ou use LOCAL_POSTGRES=false, se o Postgres for outro)');
  return { url, port: url.port || '5432', user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: url.pathname.slice(1) };
}

async function binaries() {
  if (process.platform === 'win32' && process.arch === 'x64') {
    const { initdb, pg_ctl } = await import('@embedded-postgres/windows-x64');
    // No app instalado, os programas ficam ao lado do server.asar: o Windows não executa nada de dentro dele.
    const outside = (path) => path.replace(/\.asar(?=[\\/])/, '.asar.unpacked');
    return { initdb: outside(initdb), pg_ctl: outside(pg_ctl) };
  }
  throw new Error('o Postgres embutido ainda só existe para Windows x64 (Mac e Linux: em breve); por enquanto, use um Postgres seu: LOCAL_POSTGRES=false e a DATABASE_URL dele no api/.env');
}

async function connect(database) {
  const { url } = target();
  const u = new URL(url);
  u.pathname = `/${database}`;
  const db = new pg.Client({ connectionString: u.toString(), connectionTimeoutMillis: 3000 });
  db.on('error', () => undefined);
  await db.connect();
  return db;
}

/** true = no ar e é o nosso; false = nada na porta. Outro Postgres na porta é erro. */
async function isUp() {
  let db;
  try {
    db = await connect('postgres');
  } catch (e) {
    if (['ECONNREFUSED', '57P03'].includes(e.code) || /timeout/i.test(e.message)) return false;
    throw new Error(`há outro Postgres na porta ${target().port}: ${e.message}`, { cause: e });
  }
  try {
    const dir = (await db.query('show data_directory')).rows[0].data_directory;
    if (resolve(dir).toLowerCase() !== resolve(dataDir()).toLowerCase()) throw new Error(`a porta ${target().port} é de outro Postgres (${dir})`);
    return true;
  } finally {
    await db.end();
  }
}

/** Cria os dados na primeira vez. Num nome provisório, para uma queda no meio não deixar a pasta pela metade. */
function init(bin) {
  const { user, password } = target();
  if (!user || !password) throw new Error('a DATABASE_URL precisa ter usuário e senha');
  const fresh = `${dataDir()}.novo`;
  const secret = join(home(), 'senha.tmp');
  mkdirSync(home(), { recursive: true });
  rmSync(fresh, { recursive: true, force: true });
  writeFileSync(secret, password, { mode: 0o600 });
  try {
    // UTF-8 nas letras acentuadas: sem o lc-ctype, a busca não acha "ÉPICO" procurando "épico".
    execFileSync(
      bin.initdb,
      ['-D', fresh, '-U', user, `--pwfile=${secret}`, '-A', 'scram-sha-256', '-E', 'UTF8', '--locale-provider=builtin', '--builtin-locale=C.UTF-8', '--lc-collate=C', '--lc-ctype=en-US'],
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
    );
  } finally {
    rmSync(secret, { force: true });
  }
  renameSync(fresh, dataDir());
}

/** Deixa o Postgres no ar e o banco criado. Diz se foi esta chamada que ligou. */
export async function start() {
  const { port, database } = target();
  const started = !(await isUp());
  if (started) {
    const bin = await binaries();
    if (!existsSync(join(dataDir(), 'PG_VERSION'))) {
      console.log('Preparando o Postgres local pela primeira vez…');
      init(bin);
    }
    // Mensagens em inglês (os testes conferem) e UTC. Nada de detached: sem console, o pg_ctl faz o Windows abrir
    // uma janela para o Postgres. Com windowsHide, o console é só dele, escondido, e o Ctrl-C do terminal não chega lá.
    const options = `-p ${port} -h 127.0.0.1 -c lc_messages=C -c timezone=UTC -c log_timezone=UTC`;
    spawnSync(bin.pg_ctl, ['-D', dataDir(), '-l', join(home(), 'postgres.log'), '-o', options, '-W', 'start'], { stdio: 'ignore', windowsHide: true });
    const until = Date.now() + START_MS;
    while (!(await isUp())) {
      if (Date.now() > until) throw new Error(`o Postgres local não abriu; veja ${join(home(), 'postgres.log')}`);
      await sleep(200);
    }
  }
  const db = await connect('postgres');
  try {
    const { rowCount } = await db.query('select 1 from pg_database where datname = $1', [database]);
    if (!rowCount) await db.query(`create database "${database.replaceAll('"', '""')}"`);
  } finally {
    await db.end();
  }
  return started;
}

/** Diz se o banco desligou direito. */
export async function stop() {
  const bin = await binaries();
  const { status } = spawnSync(bin.pg_ctl, ['-D', dataDir(), '-m', 'fast', '-w', '-t', '30', 'stop'], { stdio: 'ignore', windowsHide: true });
  return status === 0;
}

const devFile = () => join(home(), 'dev.pid');

/** Processo do pnpm dev que está usando o banco, se houver. */
function devPid() {
  try {
    const pid = Number(readFileSync(devFile(), 'utf8'));
    process.kill(pid, 0); // só pergunta se existe
    return pid;
  } catch {
    return undefined;
  }
}

/**
 * O pnpm dev liga o banco e deixa um vigia solto para desligar: no Windows, o Ctrl-C
 * encerra o próprio dev.mjs antes que ele possa fazer isso.
 */
export async function startForDev() {
  mkdirSync(home(), { recursive: true });
  writeFileSync(devFile(), String(process.pid)); // antes de ligar: o vigia de um dev anterior desiste
  await start();
  spawn(process.execPath, [join(ROOT, 'scripts/db.mjs'), 'follow', String(process.pid)], { cwd: ROOT, stdio: 'ignore', detached: true, windowsHide: true }).unref();
}

/** O vigia: espera o dev acabar e a API soltar as conexões, e desliga, se ninguém subiu outro dev. */
export async function follow(pid) {
  const mine = () => readFileSync(devFile(), 'utf8') === String(pid);
  while (devPid() === pid) await sleep(1000);
  for (const until = Date.now() + 20_000; Date.now() < until; await sleep(500)) {
    if (!mine() || !(await isUp())) return;
    const db = await connect('postgres');
    try {
      const { rows } = await db.query(`select count(*)::int as n from pg_stat_activity where backend_type = 'client backend' and pid <> pg_backend_pid()`);
      if (!rows[0].n) break;
    } finally {
      await db.end();
    }
  }
  if (mine()) await stop();
}

/** Roda com o Postgres no ar; se foi preciso ligar o embutido, desliga no fim (a não ser que o pnpm dev tenha subido nesse meio-tempo). */
export async function withServer(run) {
  const started = isLocal() && (await start());
  try {
    return await run();
  } finally {
    if (started && !devPid()) await stop();
  }
}
