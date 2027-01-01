// Liga ou desliga o banco. Uso: pnpm db:up | pnpm db:down
// Com LOCAL_POSTGRES=true no api/.env, o Postgres embutido; senão, os contêineres do docker-compose.
import { spawnSync } from 'node:child_process';
import { ROOT, follow, isLocal, start, stop } from './local-pg.mjs';

const action = process.argv[2];
try {
  if (action === 'follow') await follow(Number(process.argv[3])); // uso interno do pnpm dev
  else if (!['up', 'down'].includes(action)) throw new Error('use up ou down');
  else if (isLocal()) {
    if (action === 'up') console.log((await start()) ? 'Postgres local no ar.' : 'O Postgres local já estava no ar.');
    else {
      await stop();
      console.log('Postgres local desligado.');
    }
  } else {
    const args = action === 'up' ? ['compose', 'up', '-d'] : ['compose', 'down'];
    process.exitCode = spawnSync('docker', args, { cwd: ROOT, stdio: 'inherit' }).status ?? 1;
  }
} catch (e) {
  console.error(`ERRO ${e.message}`);
  process.exitCode = 1;
}
