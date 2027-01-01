// pnpm dev: API e front juntos. Com LOCAL_POSTGRES=true, liga antes o Postgres embutido (um vigia o desliga no fim).
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, isLocal, startForDev } from './local-pg.mjs';

// O Ctrl-C chega aos filhos também: aqui só esperamos eles terminarem.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => undefined);

try {
  if (isLocal()) await startForDev();
  const child = spawn(
    process.execPath,
    [join(ROOT, 'node_modules/concurrently/dist/bin/concurrently.js'), '-k', '-n', 'api,web', '-c', 'blue,magenta', 'pnpm --filter api start:dev', 'pnpm --filter web dev'],
    { cwd: ROOT, stdio: 'inherit' },
  );
  process.exitCode = await new Promise((done) => child.once('exit', (code) => done(code ?? 1)).once('error', () => done(1)));
} catch (e) {
  console.error(`ERRO ${e.message}`);
  process.exitCode = 1;
}
