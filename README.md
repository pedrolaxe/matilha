# Matilha

> Ninguém caça sozinho.

Workspace no estilo Slack onde pessoas da equipe e agentes de IA (via OpenRouter) conversam nos mesmos canais. Plano completo em [PLANO.md](PLANO.md).

O sistema se chamava Agent Central. Só o nome visível mudou: o repositório, as pastas, os bancos e os contêineres continuam `agent-central`.

## O que tem

- **Conversas:** canais públicos e privados, conversa 1:1 com cada agente, threads, busca nas mensagens (Ctrl+K) e notificações.
- **Agentes:** cada um com instruções, modelo, ferramentas e uma cor, que é a do lobinho dele. Respondem quando são citados com @, chamam uns aos outros e pedem aprovação antes de mudar algo fora.
- **Rotinas:** pedidos em dias e horários fixos, vistos e editados numa agenda semanal. Só rodam com a API e o Docker ligados.
- **Início:** pedir algo a um agente, decidir as aprovações pendentes, ver as últimas respostas e as rotinas do dia.
- **Uso:** tokens, custo e respostas dos agentes por mês, dia a dia, com o orçamento e a projeção do fim do mês.
- **Gatilhos e memória:** um webhook (Sentry, Azure DevOps ou JSON) aciona um agente, e cada agente guarda fatos entre conversas.
- **Avaliações:** respostas reais viram casos de teste, com checagens e um juiz de IA.
- **Integrações:** Jira, Azure DevOps, Sentry e Harness, com uma página de tarefas.
- **Multiempresa:** os dados de cada empresa são isolados também no banco (RLS).

| Pasta | O quê | Porta |
|---|---|---|
| `api/` | NestJS 12 + Prisma 7 (ESM) | 4100 (`/api`) |
| `web/` | Next.js 16 + shadcn/ui (base-nova, temas escuro e claro) | 3100 |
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
- Para os agentes responderem, é preciso uma chave do OpenRouter: em `OPENROUTER_API_KEY` no `api/.env` ou em Configurações → OpenRouter.
- Copie `web/.env.example` para `web/.env.local`.
- `pnpm dev` sobe a API e o front juntos. Abra http://localhost:3100 e entre com o `SEED_ADMIN_EMAIL` e a `SEED_ADMIN_PASSWORD`.

## Scripts (raiz)

| Script | O que faz |
|---|---|
| `pnpm dev` / `dev:api` / `dev:web` | API + web juntos, ou cada um |
| `pnpm db:up` / `db:down` | Sobe ou derruba Postgres e Redis |
| `pnpm db:migrate` | `prisma migrate dev` (cria/aplica migrations); depois de mudar o schema, rode também `pnpm --filter api db:generate` |
| `pnpm db:seed` | Super admin, empresa "Studio 1001", equipe fictícia, 4 agentes e canais |
| `pnpm db:backup` | Backup do banco em `P:\Backups\agent-central` (guarda os 30 mais recentes) |
| `pnpm db:restore` | Restaura um backup num banco à parte; com `--aplicar`, ele vira o banco da central |
| `pnpm db:studio` | Prisma Studio |
| `pnpm lint` / `typecheck` / `build` | Em todos os pacotes |

## Backup e restauração

- O backup roda todo dia às 13h pela tarefa "Agent Central - backup do banco" do Agendador do Windows (ou quando o PC ligar, se estava desligado), se o Docker abrir em até 5 minutos. O resultado fica em `backup.log`, na pasta dos backups. `BACKUP_DIR` e `BACKUP_KEEP` mudam a pasta e a quantidade.
- Guarde o `api/.env` em outro lugar seguro: sem a mesma `APP_ENCRYPTION_KEY`, o backup volta, mas as chaves e os tokens das integrações não abrem.
- Para restaurar: `pnpm db:up`, pare o `pnpm dev` e rode `pnpm db:restore --aplicar` (usa o mais recente; ou passe o caminho do `.dump`). O banco de antes é renomeado para `agent_central_antes_<data>`, não apagado. Em uma máquina nova, faça isso no lugar de `db:migrate` e `db:seed`.
- O Redis não entra no backup: guarda só filas e cache. As rotinas voltam ao agendador quando a API sobe.

## Testes

- API: `pnpm --filter api test` (unitários) e `pnpm --filter api test:e2e` (exige o Postgres e o Redis rodando; usa um banco próprio, `agent_central_e2e`).
- Front: `pnpm --filter web test:e2e` (Playwright com o Chrome instalado). Usa o `pnpm dev` rodando e a empresa Studio 1001 do seed.

## Licença

[MIT](LICENSE).
