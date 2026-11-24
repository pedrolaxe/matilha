# Agent Central

Monorepo pnpm: `api/` (NestJS 12 ESM + Prisma 7) e `web/` (Next.js 16 + shadcn base-nova). Plano e fases em `PLANO.md`: marque `- [x]` ao concluir itens.

- Portas: web 3100, api 4100 (prefixo `/api`), Postgres 5433, Redis 6380. A API usa `API_PORT`, não `PORT` (o preview do Next injeta `PORT`).
- Banco: mudou `api/prisma/schema.prisma` → `pnpm db:migrate` e depois `pnpm --filter api db:generate` (o Prisma 7 não gera sozinho). O cliente fica em `api/src/generated/prisma` (fora do git). Se o `migrate dev` recusar por não ser interativo (avisos de perda de dados), gere com `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script -o prisma/migrations/<timestamp>_<nome>/migration.sql` e aplique com `prisma migrate deploy`. Se o `nest --watch` não pegar o cliente novo, reinicie o `pnpm dev`.
- Multi-tenant: rota de empresa leva `@TenantScoped()` (lê o header `x-tenant` = slug) e consulta por `TenantPrisma.client`, que injeta `tenantId`. `PrismaService` puro só para dados da plataforma (usuários, empresas, super admin).
- Auth: `@nestjs/authentication` com guard global (`@Public()` para abrir rota). Dentro de guards o usuário está em `request.user` (`requestUser()`); o `AuthenticationContext` só funciona a partir do handler.
- Validação: Zod com `@Body({ schema })` (pipe global `StandardSchemaValidationPipe`).
- Chats só texto na primeira versão: nada de upload, S3/R2 ou MinIO.
- Antes de dar uma fase por pronta: `pnpm lint`, `pnpm typecheck`, `pnpm --filter api test:e2e` (usa o banco de dev e o seed; cria e apaga uma empresa descartável).
- Front: regras da skill shadcn (base-ui: `render` em vez de `asChild`; `nativeButton={false}` num `Button` que renderiza `Link`). Com `cacheComponents`, componente que usa `useParams()` fica dentro de `<Suspense>`, e as páginas de `[tenant]` exportam `instant = false` (renderizam só no cliente, depois do login).
- Access token só em memória (`web/src/lib/api.ts`); refresh em cookie httpOnly `ac_refresh` (path `/api/auth`).
- Agentes: o worker do BullMQ roda dentro da API (`AgentRunnerProcessor`) e escreve com o `PrismaService` puro e `tenantId` explícito (não há request). O OpenRouter fica atrás de `LlmClient`; nos testes, `overrideProvider(LlmClient)`. `REDIS_PREFIX` separa fila e cache do e2e (`ac-e2e`) dos do dev (`ac`), e o e2e roda um arquivo por vez (`fileParallelism: false`), senão o worker de um arquivo pega os jobs do outro.
- Integrações: plugin novo = classe que implementa `IntegrationPlugin` + entrada na lista do `IntegrationsModule`. O `IntegrationsService` recebe `tenantId` explícito (o worker dos agentes usa). Os testes falam com um Jira falso (servidor HTTP no próprio e2e); nunca com um Jira real.
- Tempo real: escrita sempre pela API REST; o service emite pelo `RealtimeGateway` (salas `channel:<id>`, `user:<tenant>:<user>`, `tenant:<id>`). No front, `RealtimeProvider` aplica os eventos no cache do React Query (`web/src/lib/chat-cache.ts`).
- RLS: o `TenantPrisma` roda cada consulta com `SET LOCAL ROLE ac_tenant` + `app.tenant_id` (migração `tenant_rls`). Tabela nova com `tenantId` precisa entrar no `TENANT_MODELS` e ganhar a política numa migração; SQL cru de rota de empresa vai por `db.raw(Prisma.sql...)`.
- Busca: `Message.search` é coluna gerada (no schema como `Unsupported("tsvector")` com `dbgenerated`); não escreva nela.
- Notificações: `NotificationsService` (global) cria a partir do `MessageHooks` e do `AgentMessagesService.finish`; abrir canal/thread marca como lidas.
- Rate limit: `RateLimitModule` vem depois do `AuthenticationModule` (precisa de `request.user`); o e2e sobe os limites pelo `vitest.config.e2e.ts`.
- Não rode `pnpm add` com o `pnpm dev` ligado: o Turbopack fica recarregando a página em loop; reinicie o dev depois.
- Smoke do front: `pnpm --filter web test:e2e` (Playwright com o Chrome instalado, usa o dev rodando e o seed).
