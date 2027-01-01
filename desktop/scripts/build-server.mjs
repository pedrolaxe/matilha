// Monta em build/server o que o app roda: API, front e Postgres embutido, só com o necessário.
// Lista fechada de pastas: nenhum .env pode ir para dentro do instalador (a última etapa confere).
// --sem-build reaproveita o api/dist e o web/.next da última vez.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { API_URL } from '../ports.mjs';

const DESKTOP = resolve(import.meta.dirname, '..');
const ROOT = resolve(DESKTOP, '..');
const OUT = join(DESKTOP, 'build/server');
/** Tipos, mapas e textos dos pacotes: milhares de arquivos que só deixam a instalação lenta. */
const DEV_ONLY = /\.(map|md|[cm]?ts)$/;
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const copy = (from, to) => cpSync(from, to, { recursive: true, dereference: true });

function run(command, env = {}) {
  console.log(`> ${command}`);
  const { status } = spawnSync(command, { cwd: ROOT, stdio: 'inherit', shell: true, env: { ...process.env, ...env } });
  if (status) throw new Error(`falhou: ${command}`);
}

/** Pasta real de uma dependência, procurada como o Node procura (a partir de quem a pede), sem sair de `limit`. */
function locate(name, from, limit) {
  for (let dir = from; dir.length >= limit.length; dir = dirname(dir)) {
    const found = join(dir, 'node_modules', name);
    if (existsSync(join(found, 'package.json'))) return realpathSync(found);
  }
}

/**
 * Copia as dependências de produção de `source` para `target/node_modules`, sem os links do pnpm.
 * Na API, peers ficam de fora: os que ela usa ela mesma declara (os outros são o CLI do Prisma e o TypeScript).
 * No front (`traced`), o Next já separou o que usa: entra o que estiver lá, peers também.
 */
function installProduction(source, target, { limit, traced = false }) {
  const placed = new Map(); // pasta de destino -> versão
  const lookup = (name, at) => {
    for (let dir = at; dir.length >= target.length; dir = dirname(dir)) {
      const key = join(dir, 'node_modules', name);
      if (placed.has(key)) return placed.get(key);
    }
  };
  const queue = [[source, target]];
  while (queue.length) {
    const [from, to] = queue.shift();
    const pkg = json(join(from, 'package.json'));
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies, ...(traced && pkg.peerDependencies) })) {
      const real = locate(name, from, limit);
      if (!real) {
        if (traced || pkg.optionalDependencies?.[name]) continue; // opcional: de outro sistema operacional
        throw new Error(`não achei ${name}, pedido por ${pkg.name}`);
      }
      const { version } = json(join(real, 'package.json'));
      const there = lookup(name, to);
      if (there === version) continue;
      const dest = join(there ? to : target, 'node_modules', name);
      cpSync(real, dest, { recursive: true, dereference: true, filter: (p) => !p.slice(real.length).includes('node_modules') && !DEV_ONLY.test(p) });
      placed.set(dest, version);
      queue.push([real, dest]);
    }
  }
  return placed.size;
}

/** O servidor enxuto do Next vem com a árvore de links do pnpm; aqui vira uma node_modules comum. */
function copyWeb() {
  const standalone = join(ROOT, 'web/.next/standalone');
  const web = join(OUT, 'web');
  cpSync(join(standalone, 'web'), web, { recursive: true, dereference: true, filter: (p) => p !== join(standalone, 'web', 'node_modules') && !/[\\/]\.env[^\\/]*$/.test(p) });
  copy(join(ROOT, 'web/.next/static'), join(web, '.next/static'));
  if (existsSync(join(ROOT, 'web/public'))) copy(join(ROOT, 'web/public'), join(web, 'public'));
  return installProduction(join(standalone, 'web'), web, { limit: standalone, traced: true });
}

function assertNoSecrets() {
  for (const entry of readdirSync(OUT, { recursive: true })) {
    if (/(^|[\\/])\.env/.test(entry)) throw new Error(`arquivo de ambiente no pacote: ${entry}`);
  }
}

if (json(join(ROOT, 'package.json')).version !== json(join(DESKTOP, 'package.json')).version) throw new Error('as versões dos pacotes não batem: use pnpm release <versão> na raiz');

rmSync(join(DESKTOP, 'build'), { recursive: true, force: true });
if (!process.argv.includes('--sem-build')) {
  run('pnpm --filter api build');
  run('pnpm --filter web build', { MATILHA_DESKTOP: '1', NEXT_PUBLIC_API_URL: API_URL });
}

mkdirSync(join(OUT, 'scripts'), { recursive: true });
cpSync(join(ROOT, 'api/dist'), join(OUT, 'api/dist'), { recursive: true, filter: (p) => !DEV_ONLY.test(p) });
copy(join(ROOT, 'api/prisma/migrations'), join(OUT, 'api/prisma/migrations'));
copy(join(ROOT, 'api/package.json'), join(OUT, 'api/package.json'));
copy(join(DESKTOP, 'server'), join(OUT, 'api/desktop'));
console.log(`API: ${installProduction(join(ROOT, 'api'), join(OUT, 'api'), { limit: ROOT })} pacotes`);
console.log(`Front: ${copyWeb()} pacotes`);

copy(join(ROOT, 'scripts/local-pg.mjs'), join(OUT, 'scripts/local-pg.mjs'));
const postgres = '@embedded-postgres/windows-x64';
copy(realpathSync(join(ROOT, 'node_modules', postgres)), join(OUT, 'node_modules', postgres));

// Ícone do app: o mesmo desenho do front.
const requireNext = createRequire(realpathSync(join(ROOT, 'web/node_modules/next/package.json')));
const sharp = requireNext('sharp');
writeFileSync(join(DESKTOP, 'assets/icon.png'), await sharp(join(ROOT, 'web/src/app/icon.svg'), { density: 1200 }).resize(512, 512).png().toBuffer());

assertNoSecrets();
console.log(`Pronto: ${OUT}`);
