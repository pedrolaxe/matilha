// Liga ou desliga o Postgres embutido. Uso: pnpm db:up | pnpm db:down
import { follow, isLocal, start, stop } from './local-pg.mjs';

const action = process.argv[2];
try {
  if (action === 'follow') await follow(Number(process.argv[3])); // uso interno do pnpm dev
  else if (!['up', 'down'].includes(action)) throw new Error('use up ou down');
  else if (!isLocal()) console.log('LOCAL_POSTGRES=false: o Postgres da DATABASE_URL é seu, e quem liga e desliga é você.');
  else if (action === 'up') console.log((await start()) ? 'Postgres no ar.' : 'O Postgres já estava no ar.');
  else {
    await stop();
    console.log('Postgres desligado.');
  }
} catch (e) {
  console.error(`ERRO ${e.message}`);
  process.exitCode = 1;
}
