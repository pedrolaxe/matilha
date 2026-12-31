import { execSync } from 'node:child_process';

/** Deixa o banco dos testes pronto: cria se faltar, aplica as migrações e roda o seed (Studio 1001). */
export default function setup() {
  const DATABASE_URL = process.env.E2E_DATABASE_URL;
  if (!DATABASE_URL?.includes('agent_central_e2e')) throw new Error('E2E_DATABASE_URL não aponta para o banco de teste');
  const env = { ...process.env, DATABASE_URL };
  for (const command of ['pnpm exec prisma migrate deploy', 'pnpm exec prisma db seed']) {
    execSync(command, { env, stdio: 'pipe' });
  }
}
