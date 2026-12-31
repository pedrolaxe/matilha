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
| `pnpm db:backup` | Backup do banco em `P:\Backups\agent-central` (guarda os 30 mais recentes) |
| `pnpm db:restore` | Restaura um backup num banco à parte; com `--aplicar`, ele vira o banco da central |
| `pnpm db:studio` | Prisma Studio |
| `pnpm lint` / `typecheck` / `build` | Em todos os pacotes |

## Backup e restauração

- O backup roda todo dia às 13h pela tarefa "Agent Central - backup do banco" do Agendador do Windows (ou quando o PC ligar, se estava desligado), se o Docker abrir em até 5 minutos. O resultado fica em `backup.log`, na pasta dos backups. `BACKUP_DIR` e `BACKUP_KEEP` mudam a pasta e a quantidade.
- Guarde o `api/.env` em outro lugar seguro: sem a mesma `APP_ENCRYPTION_KEY`, o backup volta, mas as chaves e os tokens das integrações não abrem.
- Para restaurar: `pnpm db:up`, pare o `pnpm dev` e rode `pnpm db:restore --aplicar` (usa o mais recente; ou passe o caminho do `.dump`). O banco de antes é renomeado para `agent_central_antes_<data>`, não apagado. Em uma máquina nova, faça isso no lugar de `db:migrate` e `db:seed`.
- O Redis não entra no backup: guarda só filas, cache e presença. As rotinas voltam ao agendador quando a API sobe.

Testes da API: `pnpm --filter api test` (unitários) e `pnpm --filter api test:e2e` (exige o Postgres e o Redis rodando; usa um banco próprio, `agent_central_e2e`).
