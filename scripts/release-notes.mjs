// Notas da release, tiradas do CHANGELOG.md. Uso: node scripts/release-notes.mjs v0.3.0
// Recusa tag que não bate com a versão dos pacotes.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const read = (file) => readFileSync(join(ROOT, file), 'utf8').replaceAll('\r\n', '\n');

try {
  const version = (process.argv[2] ?? '').replace(/^v/, '');
  for (const file of ['package.json', 'desktop/package.json']) {
    const current = JSON.parse(read(file)).version;
    if (current !== version) throw new Error(`a tag é da versão "${version}", mas o ${file} está na ${current}`);
  }
  const section = read('CHANGELOG.md').split(/^(?=## \[)/m).find((text) => text.startsWith(`## [${version}]`));
  const notes = section?.replace(/^.*\n/, '').trim();
  if (!notes) throw new Error(`não há notas da ${version} no CHANGELOG.md`);
  console.log(`${notes}\n\n---\n\nPara instalar no Windows, baixe o \`Matilha-Setup-${version}.exe\`. Ele ainda não é assinado, então o Windows pode mostrar um aviso.`);
} catch (e) {
  console.error(`ERRO ${e.message}`);
  process.exitCode = 1;
}
