// Versões novas do app: procura na release do GitHub, baixa o instalador e confere o arquivo.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const GITHUB = { api: 'https://api.github.com/repos/pedrolaxe/matilha', site: 'https://github.com/pedrolaxe/matilha' };
const VERSION = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/;
const MAX_BYTES = 1024 ** 3;
const CALL_MS = 20_000;
const DOWNLOAD_MS = 60 * 60_000;

export function isNewer(version, current) {
  const [a, b] = [version, current].map((v) => VERSION.exec(v)?.slice(1).map(Number));
  if (!a || !b) return false;
  const i = a.findIndex((n, at) => n !== b[at]);
  return i >= 0 && a[i] > b[i];
}

const fileOf = (version) => `Matilha-Setup-${version}.exe`;
/** Montado aqui, e não lido da resposta: só baixa do nosso repositório. */
export const installerUrl = (version, { site } = GITHUB) => `${site}/releases/download/v${version}/${fileOf(version)}`;

async function get(fetch, url, ms) {
  const response = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!response.ok) throw new Error(`resposta ${response.status}`);
  return response;
}

/** A versão mais nova que a atual, já com o instalador publicado, ou nada. */
export async function findUpdate(current, { fetch, github = GITHUB }) {
  const release = await (await get(fetch, `${github.api}/releases/latest`, CALL_MS)).json();
  const version = String(release?.tag_name ?? '').replace(/^v/, '');
  if (!isNewer(version, current)) return undefined;
  const assets = new Set(Array.isArray(release.assets) ? release.assets.map((a) => a?.name) : []);
  return assets.has(fileOf(version)) && assets.has(`${fileOf(version)}.sha256`) ? version : undefined;
}

async function hashOf(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Baixa o instalador (ou reaproveita o já baixado), confere com o .sha256 da release e apaga os outros. */
export async function downloadUpdate(version, { dir, fetch, github = GITHUB, onProgress = () => undefined }) {
  const url = installerUrl(version, github);
  const expected = /^[0-9a-f]{64}\b/i.exec(await (await get(fetch, `${url}.sha256`, CALL_MS)).text())?.[0].toLowerCase();
  if (!expected) throw new Error('a release não tem a conferência do instalador');
  mkdirSync(dir, { recursive: true });
  const name = fileOf(version);
  const file = join(dir, name);
  for (const other of readdirSync(dir)) if (other !== name && /^Matilha-Setup-.*\.exe(\.partial)?$/.test(other)) rmSync(join(dir, other), { force: true });
  if (existsSync(file) && (await hashOf(file)) === expected) return { file, sha256: expected };
  const partial = `${file}.partial`;
  try {
    const response = await get(fetch, url, DOWNLOAD_MS);
    const total = Number(response.headers.get('content-length')) || 0;
    let size = 0;
    const limit = new Transform({
      transform(chunk, _encoding, done) {
        size += chunk.length;
        if (total) onProgress(Math.min(100, Math.floor((size / total) * 100)));
        done(size > MAX_BYTES ? new Error('instalador grande demais') : null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(partial));
    if ((await hashOf(partial)) !== expected) throw new Error('o instalador baixado não confere');
    renameSync(partial, file);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
  return { file, sha256: expected };
}

/** De novo na hora de instalar: o arquivo pode ter ficado dias na pasta. */
export const isIntact = async ({ file, sha256 }) => existsSync(file) && (await hashOf(file)) === sha256;
