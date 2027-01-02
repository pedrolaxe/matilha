import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { backupBeforeUpdate, backupToday } from './backup.mjs';

let dir;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'matilha-backup-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const write = async (file) => writeFileSync(file, 'dados');
const at = (day, hour = 9) => new Date(2027, 0, day, hour);

test('um por dia, e cria a pasta', async () => {
  const sub = join(dir, 'db');
  assert.equal(await backupToday({ dir: sub, write, now: at(1) }), join(sub, 'matilha-20270101-090000.ndjson.gz'));
  assert.equal(await backupToday({ dir: sub, write, now: at(1, 23) }), undefined);
  assert.ok(await backupToday({ dir: sub, write, now: at(2, 0) }));
  assert.equal(readdirSync(sub).length, 2);
});

test('guarda só os mais recentes e não mexe nos arquivos dos outros', async () => {
  const others = ['agent_central-20200101-130000.ndjson.gz', 'antes-de-importar-2020.ndjson.gz', 'matilha-minha-copia.ndjson.gz'];
  for (const name of others) writeFileSync(join(dir, name), '');
  for (let day = 1; day <= 5; day++) await backupToday({ dir, write, now: at(day), keep: 3 });
  const left = readdirSync(dir).filter((name) => !others.includes(name));
  assert.deepEqual(left.sort(), [3, 4, 5].map((day) => `matilha-2027010${day}-090000.ndjson.gz`));
  for (const name of others) assert.ok(existsSync(join(dir, name)), name);
});

test('falhou: não sobra arquivo pela metade, os antigos ficam e tenta de novo no mesmo dia', async () => {
  await backupToday({ dir, write, now: at(1), keep: 1 });
  const broken = async (file) => {
    await write(file);
    throw new Error('disco cheio');
  };
  await assert.rejects(backupToday({ dir, write: broken, now: at(2), keep: 1 }), /disco cheio/);
  assert.deepEqual(readdirSync(dir), ['matilha-20270101-090000.ndjson.gz']);
  writeFileSync(join(dir, 'matilha-20270102-080000.ndjson.gz.partial'), 'metade');
  assert.ok(await backupToday({ dir, write, now: at(2, 10), keep: 1 }));
  assert.deepEqual(readdirSync(dir), ['matilha-20270102-100000.ndjson.gz']);
});

test('antes de atualizar: guarda à parte, sem contar como o do dia', async () => {
  for (let day = 1; day <= 4; day++) await backupBeforeUpdate({ dir, write, now: at(day), keep: 2 });
  assert.ok(await backupToday({ dir, write, now: at(4, 10) }));
  assert.deepEqual(readdirSync(dir).sort(), ['antes-de-atualizar-20270103-090000.ndjson.gz', 'antes-de-atualizar-20270104-090000.ndjson.gz', 'matilha-20270104-100000.ndjson.gz']);
});
