import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { downloadUpdate, findUpdate, installerUrl, isIntact, isNewer } from './update.mjs';

const EXE = Buffer.from('instalador de mentira');
const SHA = createHash('sha256').update(EXE).digest('hex');
let server, github, dir, answers, asked;
const release = (version, names = [`Matilha-Setup-${version}.exe`, `Matilha-Setup-${version}.exe.sha256`]) => JSON.stringify({ tag_name: `v${version}`, assets: names.map((name) => ({ name, browser_download_url: 'https://outro.lugar/mal.exe' })) });
const files = (version, sum = SHA, exe = EXE) => {
  answers[`/releases/download/v${version}/Matilha-Setup-${version}.exe`] = exe;
  answers[`/releases/download/v${version}/Matilha-Setup-${version}.exe.sha256`] = `${sum} *Matilha-Setup-${version}.exe\n`;
};

before(async () => {
  server = createServer((req, res) => {
    asked.push(req.url);
    const body = answers[req.url];
    if (body === undefined) res.writeHead(404).end();
    else res.writeHead(200, { 'content-length': Buffer.byteLength(body) }).end(body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  github = { api: base, site: base };
});
after(() => server.close());
beforeEach((t) => {
  [answers, asked] = [{}, []];
  dir = mkdtempSync(join(tmpdir(), 'matilha-update-'));
  t.after?.(() => rmSync(dir, { recursive: true, force: true }));
});

test('compara versões por número, e recusa o que não é versão', () => {
  for (const [a, b] of [['0.10.0', '0.9.9'], ['1.0.0', '0.99.99'], ['0.3.1', '0.3.0']]) {
    assert.equal(isNewer(a, b), true);
    assert.equal(isNewer(b, a), false);
  }
  for (const v of ['0.3.0', 'abc', '', '0.4', '0.4.0-beta', '../0.4.0']) assert.equal(isNewer(v, '0.3.0'), false, v);
});

test('só avisa de versão mais nova com o instalador já publicado', async () => {
  const find = () => findUpdate('0.3.0', { fetch, github });
  await assert.rejects(find(), /404/);
  answers['/releases/latest'] = release('0.3.0');
  assert.equal(await find(), undefined);
  answers['/releases/latest'] = release('0.4.0', ['Matilha-Setup-0.4.0.exe']);
  assert.equal(await find(), undefined);
  answers['/releases/latest'] = release('0.4.0');
  assert.equal(await find(), '0.4.0');
});

test('baixa do nosso repositório, confere, reaproveita e apaga o antigo', async () => {
  assert.equal(installerUrl('0.4.0'), 'https://github.com/pedrolaxe/matilha/releases/download/v0.4.0/Matilha-Setup-0.4.0.exe');
  files('0.4.0');
  writeFileSync(join(dir, 'Matilha-Setup-0.3.9.exe'), 'velho');
  writeFileSync(join(dir, 'outra-coisa.txt'), 'fica');
  const progress = [];
  const get = () => downloadUpdate('0.4.0', { dir, fetch, github, onProgress: (percent) => progress.push(percent) });
  const update = await get();
  assert.equal(progress.at(-1), 100);
  assert.deepEqual(readFileSync(update.file), EXE);
  assert.deepEqual(readdirSync(dir).sort(), ['Matilha-Setup-0.4.0.exe', 'outra-coisa.txt']);
  asked = [];
  await get();
  assert.ok(!asked.some((url) => url.endsWith('.exe')));
  assert.equal(await isIntact(update), true);
  writeFileSync(update.file, 'trocado');
  assert.equal(await isIntact(update), false);
  await get();
  assert.equal(await isIntact(update), true);
});

test('arquivo que não confere não fica na pasta', async () => {
  files('0.4.0', 'a'.repeat(64));
  await assert.rejects(downloadUpdate('0.4.0', { dir, fetch, github }), /não confere/);
  files('0.4.0', 'sem conferência');
  await assert.rejects(downloadUpdate('0.4.0', { dir, fetch, github }), /conferência/);
  assert.deepEqual(readdirSync(dir), []);
});
