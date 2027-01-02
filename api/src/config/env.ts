import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().default(4100),
  // Endereço em que a API escuta. Vazio = todos; o app do Windows usa só 127.0.0.1.
  API_HOST: z.string().optional(),
  WEB_ORIGIN: z.string().url().default('http://localhost:3100'),
  DATABASE_URL: z.string().url(),
  // Vazio = modo local: filas no Postgres, cache e limites na memória, uma instância só da API.
  REDIS_URL: z.preprocess((v) => v || undefined, z.string().url().optional()),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET precisa de pelo menos 32 caracteres'),
  APP_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-f]{64}$/i, 'APP_ENCRYPTION_KEY precisa ser 32 bytes em hex (64 caracteres)'),
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_DEFAULT_MODEL: z.string().optional(),
  // Prefixo das chaves no Redis (fila do BullMQ, cache de modelos); o e2e usa outro para não misturar com o dev.
  REDIS_PREFIX: z.string().default('ac'),
  // Rate limit por minuto: geral (por pessoa logada ou IP) e das rotas de login/refresh/convite (por IP).
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
  // Atrás de proxy/load balancer: valor do "trust proxy" do Express (ex.: 1, loopback). Vazio = não confia.
  TRUST_PROXY: z.string().optional(),
  // Endereço da nuvem do Matilha Pro, para onde Configurações → Pro envia uma empresa.
  CLOUD_URL: z.string().url().default('https://app.matilha.xyz').transform((v) => new URL(v).origin),
  // Gateway da Atlassian para tokens com escopos (o e2e aponta para o Jira falso).
  JIRA_GATEWAY_URL: z.string().url().default('https://api.atlassian.com'),
  // Pasta de planos da Harness Central (ex.: C:/Users/<você>/.claude/harness/plans). Vazio = plugin Harness desligado.
  // Base da API do Azure DevOps (o e2e aponta para um servidor falso).
  AZURE_DEVOPS_URL: z.string().url().default('https://dev.azure.com'),
  // Base fixa da API do Sentry (só o e2e usa, com um Sentry falso). Vazio = sai da região configurada.
  SENTRY_URL: z.string().url().optional(),
  HARNESS_PLANS_DIR: z.string().optional(),
  // Pasta dos backups (a API guarda nela a cópia feita antes de importar). Vazio = %APPDATA%\Matilha\db.
  BACKUP_DIR: z.string().optional(),
  // Ao subir, alinhar o agendador com as rotinas do banco. O e2e desliga: usa o mesmo banco e não pode agendar as rotinas reais.
  ROUTINES_SYNC_ON_BOOT: z.enum(['true', 'false']).default('true'),
  // Empresas (slugs, separados por vírgula) que podem usar essa pasta. Vazio = nenhuma: a pasta é de uma pessoa.
  HARNESS_TENANTS: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Variáveis de ambiente inválidas:\n${issues}`);
  }
  return parsed.data;
}
