import 'dotenv/config';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

/** Banco só dos testes, no mesmo servidor: o de dev tem dados reais. O globalSetup cria, migra e semeia. */
const url = new URL(process.env.DATABASE_URL!);
url.pathname = '/agent_central_e2e';
process.env.E2E_DATABASE_URL = url.toString();

/** `test:e2e:local`: os mesmos testes sem Redis (filas no Postgres, cache na memória). */
const semRedis = process.argv.includes('sem-redis');

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: './test/setup-e2e-db.ts',
    // Fila própria: o worker do `pnpm dev` não pega os jobs do teste (nem o contrário).
    env: {
      DATABASE_URL: url.toString(),
      ...(semRedis && { REDIS_URL: '' }),
      REDIS_PREFIX: 'ac-e2e', RATE_LIMIT_PER_MINUTE: '100000', AUTH_RATE_LIMIT_PER_MINUTE: '100000',
      JIRA_GATEWAY_URL: 'http://127.0.0.1:4198',
      AZURE_DEVOPS_URL: 'http://127.0.0.1:4197',
      SENTRY_URL: 'http://127.0.0.1:4196',
      CLOUD_URL: 'http://127.0.0.1:4195',
      ROUTINES_SYNC_ON_BOOT: 'false',
      // Nunca a pasta de planos de verdade (o .env de dev aponta para ~/.claude/harness/plans).
      HARNESS_PLANS_DIR: join(tmpdir(), 'ac-e2e-harness-plans'),
      HARNESS_TENANTS: 'studio-1001',
    },
    // Um arquivo por vez: todos usam o mesmo banco de teste e a mesma fila.
    fileParallelism: false,
  },
});
