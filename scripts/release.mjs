// Nova versão. Uso: pnpm release 0.3.0
// Põe a versão nos quatro package.json e, no CHANGELOG.md, passa o que está em [Unreleased] para ela.
// Não faz commit nem tag.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const PACKAGES = ['package.json', 'api/package.json', 'web/package.json', 'desktop/package.json'];
const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const numbers = (version) => version.split('.').map(Number);

function isNewer(next, current) {
  const [a, b] = [numbers(next), numbers(current)];
  const i = a.findIndex((n, at) => n !== b[at]);
  return i >= 0 && a[i] > b[i];
}

try {
  const next = process.argv[2] ?? '';
  const current = JSON.parse(read('package.json')).version;
  if (!/^\d+\.\d+\.\d+$/.test(next)) throw new Error(`diga a versão nova, no formato 1.2.3 (a atual é ${current})`);
  if (!isNewer(next, current)) throw new Error(`a versão nova precisa ser maior que a atual (${current})`);

  const changelog = read('CHANGELOG.md');
  const [, notes] = changelog.match(/^## \[Unreleased\][^\n]*\n([\s\S]*?)(?=^## \[|(?![\s\S]))/m) ?? [];
  if (!notes?.trim()) throw new Error('não há nada em [Unreleased] no CHANGELOG.md: escreva o que mudou primeiro');
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

  for (const file of PACKAGES) writeFileSync(join(ROOT, file), read(file).replace(/"version": "[^"]+"/, `"version": "${next}"`));
  writeFileSync(join(ROOT, 'CHANGELOG.md'), changelog.replace(/^## \[Unreleased\][^\n]*\n/m, (title) => `${title}\n## [${next}] - ${today}\n`));
  console.log(`Versão ${current} → ${next}. Confira o CHANGELOG.md antes do commit.`);
} catch (e) {
  console.error(`ERRO ${e.message}`);
  process.exitCode = 1;
}
