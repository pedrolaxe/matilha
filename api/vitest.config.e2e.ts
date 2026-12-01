import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Fila própria: o worker do `pnpm dev` não pega os jobs do teste (nem o contrário).
    env: {
      REDIS_PREFIX: 'ac-e2e', RATE_LIMIT_PER_MINUTE: '100000', AUTH_RATE_LIMIT_PER_MINUTE: '100000',
      JIRA_GATEWAY_URL: 'http://127.0.0.1:4198',
      AZURE_DEVOPS_URL: 'http://127.0.0.1:4197',
      SENTRY_URL: 'http://127.0.0.1:4196',
      ROUTINES_SYNC_ON_BOOT: 'false',
      // Nunca a pasta de planos de verdade (o .env de dev aponta para ~/.claude/harness/plans).
      HARNESS_PLANS_DIR: join(tmpdir(), 'ac-e2e-harness-plans'),
      HARNESS_TENANTS: 'studio-1001',
    },
    // Um arquivo por vez: todos usam o mesmo banco de dev e a mesma fila.
    fileParallelism: false,
  },
});
