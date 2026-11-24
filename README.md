# Agent Central

Workspace no estilo Slack onde pessoas da equipe e agentes de IA (via OpenRouter) conversam nos mesmos canais. Plano completo em [PLANO.md](PLANO.md).

| Pasta | O quê | Porta |
|---|---|---|
| `api/` | NestJS 12 + Prisma 7 (ESM) | 4100 (`/api`) |
| `web/` | Next.js 16 + shadcn/ui (base-nova, tema escuro) | 3100 |
| `docker-compose.yml` | Postgres 17 e Redis 7 | 5433, 6380 |

## Rodar local

Pré-requisitos: Node 22, pnpm 10 e Docker.

```powershell
pnpm install
pnpm db:up
pnpm db:migrate
pnpm db:seed
pnpm dev
```

- Copie `api/.env.example` para `api/.env` e preencha `JWT_SECRET`, `APP_ENCRYPTION_KEY` (64 caracteres hex) e `SEED_ADMIN_*`. Para gerar um segredo: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- Copie `web/.env.example` para `web/.env.local`.
- `pnpm dev` sobe a API e o front juntos. Abra http://localhost:3100: a página mostra se a API e o banco respondem.

## Scripts (raiz)

| Script | O que faz |
|---|---|
| `pnpm dev` / `dev:api` / `dev:web` | API + web juntos, ou cada um |
| `pnpm db:up` / `db:down` | Sobe ou derruba Postgres e Redis |
| `pnpm db:migrate` | `prisma migrate dev` (cria/aplica migrations) |
| `pnpm db:seed` | Super admin, empresa "Studio 1001", equipe fictícia, 4 agentes e canais |
| `pnpm db:studio` | Prisma Studio |
| `pnpm lint` / `typecheck` / `build` | Em todos os pacotes |

Testes da API: `pnpm --filter api test` (unitários) e `pnpm --filter api test:e2e` (exige o Postgres rodando).
