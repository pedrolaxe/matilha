import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Fila própria: o worker do `pnpm dev` não pega os jobs do teste (nem o contrário).
    env: { REDIS_PREFIX: 'ac-e2e', RATE_LIMIT_PER_MINUTE: '100000', AUTH_RATE_LIMIT_PER_MINUTE: '100000' },
    // Um arquivo por vez: todos usam o mesmo banco de dev e a mesma fila.
    fileParallelism: false,
  },
});
