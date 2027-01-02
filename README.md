<img src="web/src/app/icon.svg" width="72" alt="Nico, o chihuahua mascote da Matilha">

# Matilha

> Ninguém caça sozinho.

Workspace no estilo Slack onde pessoas da equipe e agentes de IA (via OpenRouter) conversam nos mesmos canais. Plano completo em [PLANO.md](PLANO.md).

Quem comanda a matilha é o Nico, o chihuahua mascote do projeto: pequeno no tamanho, mas é ele que corre na frente.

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
| `scripts/` | Postgres embutido, `pnpm dev`, backup e restauração | 5434 |
| `desktop/` | App para Windows (Electron), em teste | 3110, 4110, 5435 |

## Rodar local

| Sistema | Situação |
|---|---|
| Windows x64 | Pronto |
| Mac e Linux | Em breve: falta o Postgres embutido deles |

Pré-requisitos: Node 22.18+ e pnpm 10. O Postgres vem junto no `pnpm install`, e não é preciso Redis.

1. Copie `api/.env.example` para `api/.env`, troque a senha na `DATABASE_URL` e preencha `JWT_SECRET`, `APP_ENCRYPTION_KEY` (64 caracteres hex) e `SEED_ADMIN_*`. Para gerar um segredo: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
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
| `pnpm db:up` / `db:down` | Liga ou desliga o Postgres embutido |
| `pnpm db:migrate` | `prisma migrate dev` (cria/aplica migrations); depois de mudar o schema, rode também `pnpm --filter api db:generate` |
| `pnpm db:seed` | Super admin, empresa "Studio 1001", equipe fictícia, 4 agentes e canais |
| `pnpm db:backup` | Backup do banco em `%APPDATA%\Matilha\db` (guarda os 30 mais recentes) |
| `pnpm db:restore` | Restaura um backup num banco à parte; com `--aplicar`, ele vira o banco da central |
| `pnpm db:studio` | Prisma Studio |
| `pnpm lint` / `typecheck` / `build` | Em todos os pacotes |
| `pnpm release 0.3.0` | Põe a versão nova nos quatro `package.json` e no [CHANGELOG.md](CHANGELOG.md), sem commit nem tag |

## Backup e restauração

- O backup roda todo dia às 13h pela tarefa "Agent Central - backup do banco" do Agendador do Windows (ou quando o PC ligar, se estava desligado). Liga o banco se for preciso. O resultado fica em `backup.log`, na pasta dos backups. `BACKUP_DIR` (no `api/.env`) muda a pasta, e a variável de ambiente `BACKUP_KEEP`, a quantidade.
- A pasta padrão fica no mesmo disco do banco: copie os arquivos para outro disco ou para a nuvem de vez em quando, senão uma formatação leva os dois.
- Guarde o `api/.env` em outro lugar seguro: sem a mesma `APP_ENCRYPTION_KEY`, o backup volta, mas as chaves e os tokens das integrações não abrem.
- Para restaurar: pare o `pnpm dev` e rode `pnpm db:restore --aplicar`. Ele usa o backup mais recente, ou o arquivo cujo caminho você passar. O banco de antes é renomeado para `agent_central_antes_<data>`, não apagado. Em uma máquina nova, faça isso no lugar de `db:migrate` e `db:seed`.
- **Configurações → Banco de dados** (só super admin) exporta e importa pelo navegador. Ao importar, o arquivo é conferido num banco à parte, aparece um resumo e, na confirmação, os dados são trocados de uma vez; o que havia antes fica na pasta dos backups, como `antes-de-importar-<data>` (os 10 últimos). O arquivo tem as conversas de todas as empresas: trate como segredo.
- Filas e sessões abertas não entram no backup: depois de restaurar ou importar, todos entram de novo. As rotinas voltam ao agendador sozinhas.

## Postgres embutido

O `pnpm dev` cria o banco na primeira vez, liga antes da API e desliga alguns segundos depois do Ctrl-C. `pnpm db:up` e `pnpm db:down` ligam e desligam só ele. Usuário, senha, porta e nome do banco saem da `DATABASE_URL`; a senha vale a partir da criação, então escolha antes do primeiro uso. Os dados e o `postgres.log` ficam em `~/.matilha` (`MATILHA_HOME` muda a pasta).

### Outro Postgres

Para hospedar, ou se preferir o seu, use um Postgres 17 próprio: no `api/.env`, `LOCAL_POSTGRES=false` e a `DATABASE_URL` dele. O usuário precisa criar papéis (as migrações criam o `ac_tenant`) e, para importar um backup, ser superusuário.

## Filas e Redis (opcional)

As filas dos agentes e os horários das rotinas ficam no Postgres, e cache, limite de uso e o botão "parar" ficam na memória. Assim, rode uma instância só da API. Para rodar mais de uma, preencha a `REDIS_URL` com um Redis seu.

- Rotina que venceu com a API desligada roda uma vez quando ela volta.
- Ao trocar de modo, os trabalhos que estavam na fila não passam para o outro.

## App para Windows (em teste)

Baixe o `Matilha-Setup-<versão>.exe` da [última release](https://github.com/pedrolaxe/matilha/releases/latest). Para gerar o instalador na sua máquina, com as dependências da raiz já instaladas:

```powershell
pnpm --dir desktop install
pnpm --dir desktop dist
```

Ele sai em `desktop/dist`. Cada tag `v*` enviada ao GitHub monta o instalador e o publica na release dela (`.github/workflows/release.yml`), com as notas do CHANGELOG.

O instalador vale só para o seu usuário, em `%LOCALAPPDATA%\Programs\matilha`, sem pedir administrador. Ele ainda não é assinado, então o Windows pode mostrar o aviso do SmartScreen.

- Na primeira vez, um assistente cria a conta de super admin e a empresa, e já entra. Não há como recuperar essa senha: guarde-a.
- Fechar a janela deixa a Matilha ligada no ícone perto do relógio, para as rotinas continuarem. Para desligar, clique nele com o botão direito → Sair.
- **Configurações → Aplicativo** tem a opção "Iniciar com o Windows" e a versão instalada (a aba só aparece dentro do app).
- Os dados ficam em `~/.matilha/app`, separados do `pnpm dev`, e continuam lá se você desinstalar. O `config.json` dessa pasta tem as chaves: sem ele, o banco não abre.
- Com o app ligado, ele faz um backup por dia em `%APPDATA%\Matilha\db` (`matilha-<data>.ndjson.gz`, os 30 mais recentes). Para restaurar, use Configurações → Banco de dados → Importar. Guarde também o `config.json`: sem a chave dele, os tokens das integrações não abrem em outra instalação.
- Para o plugin do Harness, acrescente ao `config.json`, com o app fechado: `"harness": { "plansDir": "C:/caminho/dos/planos", "tenants": "slug-da-empresa" }`.

## Testes

- Unitários da API: `pnpm --filter api test`.
- API de ponta a ponta: `pnpm --filter api test:e2e:local`. Com um Redis na `REDIS_URL`: `pnpm --filter api test:e2e`. Os dois exigem o banco ligado, usam um banco próprio (`agent_central_e2e`) e não podem rodar ao mesmo tempo.
- Front: `pnpm --filter web test:e2e` (Playwright com o Chrome instalado). Usa o `pnpm dev` rodando e a empresa Studio 1001 do seed.

## Licença

[MIT](LICENSE).
