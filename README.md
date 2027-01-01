<img src="web/src/app/icon.svg" width="72" alt="Nico, o chihuahua mascote da Matilha">

# Matilha

> Ninguém caça sozinho.

Workspace no estilo Slack onde pessoas da equipe e agentes de IA (via OpenRouter) conversam nos mesmos canais. Plano completo em [PLANO.md](PLANO.md).

O sistema se chamava Agent Central. Só o nome visível mudou: o repositório, as pastas, os bancos e os contêineres continuam `agent-central`. O mascote é o Nico, um chihuahua.

## O que tem

- **Conversas:** canais públicos e privados, conversa 1:1 com cada agente, threads, busca nas mensagens (Ctrl+K) e notificações.
- **Agentes:** cada um com instruções, modelo, ferramentas e uma cor: todos são o Nico, com as manchas na cor de cada um. Respondem quando são citados com @, chamam uns aos outros e pedem aprovação antes de mudar algo fora.
- **Rotinas:** pedidos em dias e horários fixos, vistos e editados numa agenda semanal. Só rodam com a Matilha ligada.
- **Início:** pedir algo a um agente, decidir as aprovações pendentes, ver as últimas respostas e as rotinas do dia.
- **Uso:** tokens, custo e respostas dos agentes por mês, dia a dia, com o orçamento e a projeção do fim do mês.
- **Gatilhos e memória:** um webhook (Sentry, Azure DevOps ou JSON) aciona um agente, e cada agente guarda fatos entre conversas.
- **Avaliações:** respostas reais viram casos de teste, com checagens e um juiz de IA.
- **Integrações:** Jira, Azure DevOps, Sentry e Harness, com uma página de tarefas.
- **Banco de dados:** exportar e importar tudo pelo navegador (só o super admin).
- **Multiempresa:** os dados de cada empresa são isolados também no banco (RLS).

| Pasta | O quê | Porta |
|---|---|---|
| `api/` | NestJS 12 + Prisma 7 (ESM) | 4100 (`/api`) |
| `web/` | Next.js 16 + shadcn/ui (base-nova, temas escuro e claro) | 3100 |
| `docker-compose.yml` | Postgres 17 e Redis 7 | 5433, 6380 |
| `scripts/` | Postgres embutido (sem Docker), `pnpm dev`, backup e restauração | 5434 |
| `docker-compose.prod.yml` | Tudo em contêineres, para hospedar | |

## Rodar local

Pré-requisitos: Node 22.18+ e pnpm 10. O banco tem dois modos:

- **Com Docker:** Postgres e Redis em contêineres. É o que vem no `api/.env.example`.
- **Sem Docker (Windows x64):** Postgres embutido e nenhum Redis. Veja [Sem Docker](#sem-docker-postgres-embutido-windows-x64).

1. Copie `api/.env.example` para `api/.env` e preencha `JWT_SECRET`, `APP_ENCRYPTION_KEY` (64 caracteres hex) e `SEED_ADMIN_*`. Para gerar um segredo: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
2. Copie `web/.env.example` para `web/.env.local`.
3. Instale, prepare o banco e suba:

```powershell
pnpm install
pnpm db:up
pnpm db:migrate
pnpm db:seed
pnpm dev
```

4. Abra http://localhost:3100 e entre com o `SEED_ADMIN_EMAIL` e a `SEED_ADMIN_PASSWORD`.
5. Para os agentes responderem, é preciso uma chave do OpenRouter: em `OPENROUTER_API_KEY` no `api/.env` ou em Configurações → OpenRouter.

## Scripts (raiz)

| Script | O que faz |
|---|---|
| `pnpm dev` / `dev:api` / `dev:web` | API + web juntos, ou cada um. Só o `pnpm dev` liga o Postgres embutido; com os outros, rode `pnpm db:up` antes |
| `pnpm db:up` / `db:down` | Sobe ou derruba o banco (contêineres ou Postgres embutido, conforme o `api/.env`) |
| `pnpm db:migrate` | `prisma migrate dev` (cria/aplica migrations); depois de mudar o schema, rode também `pnpm --filter api db:generate` |
| `pnpm db:seed` | Super admin, empresa "Studio 1001", equipe fictícia, 4 agentes e canais |
| `pnpm db:backup` | Backup do banco em `P:\Backups\agent-central` (guarda os 30 mais recentes) |
| `pnpm db:restore` | Restaura um backup num banco à parte; com `--aplicar`, ele vira o banco da central |
| `pnpm db:studio` | Prisma Studio |
| `pnpm lint` / `typecheck` / `build` | Em todos os pacotes |

## Backup e restauração

- O backup roda todo dia às 13h pela tarefa "Agent Central - backup do banco" do Agendador do Windows (ou quando o PC ligar, se estava desligado). Com Docker, espera até 5 minutos por ele; com o Postgres embutido, liga o banco se for preciso. O resultado fica em `backup.log`, na pasta dos backups. `BACKUP_DIR` e `BACKUP_KEEP` mudam a pasta e a quantidade.
- Guarde o `api/.env` em outro lugar seguro: sem a mesma `APP_ENCRYPTION_KEY`, o backup volta, mas as chaves e os tokens das integrações não abrem.
- Para restaurar: pare o `pnpm dev` e rode `pnpm db:restore --aplicar` (com Docker, deixe o contêiner do Postgres ligado; o embutido liga sozinho). Ele usa o backup mais recente, ou o arquivo cujo caminho você passar. O banco de antes é renomeado para `agent_central_antes_<data>`, não apagado. Em uma máquina nova, faça isso no lugar de `db:migrate` e `db:seed`.
- Há dois formatos: `.dump` (feito com o Postgres do Docker, só volta para ele) e `.ndjson.gz` (feito com o embutido ou pela página, volta para qualquer um).
- **Configurações → Banco de dados** (só super admin) exporta e importa pelo navegador. Ao importar, o arquivo é conferido num banco à parte, aparece um resumo e, na confirmação, os dados são trocados de uma vez; o que havia antes fica em `~/.matilha/backups` (os 10 últimos). O arquivo tem as conversas de todas as empresas: trate como segredo.
- O Redis não entra no backup. O `.ndjson.gz` também não leva filas nem sessões abertas: depois de restaurar ou importar um, todos entram de novo. As rotinas voltam ao agendador sozinhas.

## Sem Docker (Postgres embutido, Windows x64)

No `api/.env`:

```bash
LOCAL_POSTGRES=true
DATABASE_URL=postgresql://agent:<senha à sua escolha>@127.0.0.1:5434/agent_central
REDIS_URL=
```

O `pnpm dev` cria o banco na primeira vez, liga antes da API e desliga alguns segundos depois do Ctrl-C. `pnpm db:up` e `pnpm db:down` ligam e desligam só ele. Os dados e o `postgres.log` ficam em `~/.matilha` (`MATILHA_HOME` muda a pasta). Para trazer os dados do Docker, exporte em Configurações → Banco de dados antes de trocar o `.env` e restaure o arquivo com `pnpm db:restore <arquivo> --aplicar`.

## Sem Redis (modo local)

Com `REDIS_URL` vazio, a API dispensa o Redis: as filas dos agentes e os horários das rotinas ficam no Postgres, e cache, limite de uso e o botão "parar" ficam na memória. Serve para rodar numa máquina só.

- Rode uma instância só da API: limites e eventos em tempo real não passam de um processo para outro.
- Rotina que venceu com a API desligada roda uma vez quando ela volta (com Redis também é assim).
- Dá para trocar de modo quando quiser; os trabalhos que estavam na fila do modo anterior não passam para o outro.

## Testes

- Unitários da API: `pnpm --filter api test`.
- API de ponta a ponta, sem Redis: `pnpm --filter api test:e2e:local`. Com Redis: `pnpm --filter api test:e2e`, com a `REDIS_URL` preenchida. Os dois exigem o banco ligado, usam um banco próprio (`agent_central_e2e`) e não podem rodar ao mesmo tempo.
- Front: `pnpm --filter web test:e2e` (Playwright com o Chrome instalado). Usa o `pnpm dev` rodando e a empresa Studio 1001 do seed.

## Licença

[MIT](LICENSE).
