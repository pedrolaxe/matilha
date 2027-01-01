---
title: Matilha (antes, Agent Central) — "Slack" de pessoas e agentes de IA
created: 2026-11-23
status: ativo
---

# Matilha — plano

Um workspace no estilo Slack em que **pessoas da equipe (PO, devs, QA, tech lead) e agentes de IA** conversam nos mesmos canais. Cada agente tem uma cor própria, que o identifica nas conversas. Há canais, threads, mensagens diretas entre pessoas, um canal privado com cada agente, uma página de tarefas (que passa a ser o Jira quando a integração está ligada) e uma página de integrações com plugins que podem ser ligados e desligados. O backend é multi-tenant: o super admin cria empresas.

Fica de fora: **Drive**.

---

## 1. Stack e estrutura

```
agent-central/
├── scripts/               # Postgres embutido, backup
├── package.json           # workspace pnpm (scripts dev/build/lint na raiz)
├── pnpm-workspace.yaml
├── .env.example
├── api/                   # NestJS
│   ├── prisma/schema.prisma
│   └── src/
│       ├── auth/  tenants/  users/  channels/  messages/
│       ├── realtime/      # gateway Socket.IO
│       ├── agents/        # runner, OpenRouter, fila
│       ├── integrations/  # registro de plugins + jira/
│       └── tasks/         # provider de tarefas (nativo | jira)
└── web/                   # Next.js (App Router) + shadcn + Tailwind
    └── src/app/
        ├── (auth)/login
        ├── (app)/[tenant]/…   # início, threads, tarefas, equipe, c/[canal], agentes/[id], integracoes
        └── admin/             # super admin: empresas, armazenamento, OpenRouter
```

| Camada | Escolha | Por quê |
|---|---|---|
| Front | Next.js 16 + shadcn/ui + Tailwind, tema escuro como o da imagem | Pedido; mesmo padrão da Central STV |
| Back | NestJS 11 + Prisma | Módulos claros; Prisma dá migrations e tipos |
| Banco | Postgres 17 embutido (porta **5434**, para não brigar com outros Postgres locais) | Pedido |
| Tempo real | Socket.IO (`@nestjs/websockets`), salas por canal | Mensagens, digitando, presença, streaming dos agentes |
| Fila | Redis + BullMQ, ou Postgres no modo local (sem `REDIS_URL`) | As respostas dos agentes rodam fora do request, com retry e limite de concorrência |
| LLM | OpenRouter (API compatível com OpenAI, SDK `openai` com `baseURL`) | Pedido: mais barato que Claude direto; o modelo é escolhido por agente |
| Auth | JWT de acesso (15 min) + refresh token em cookie httpOnly, senha com argon2 | Simples e sem dependência externa |

Portas sugeridas: web **3100**, api **4100**, postgres **5434**. Ficam fora da 3333/3335 da Harness Central e das portas da Central STV.

---

## 2. Multi-tenant

- **Banco compartilhado e `tenantId` em toda tabela de negócio.** Uma extensão do Prisma injeta `where: { tenantId }` a partir do contexto do request (AsyncLocalStorage), então nenhum service precisa lembrar de filtrar. Na Fase 5 entra também RLS no Postgres como segunda barreira.
- O tenant vem do JWT (`tid`). Um usuário pode pertencer a várias empresas (`Membership`); o seletor do topo da sidebar ("Studio 1001 ▾" na imagem) troca de empresa e emite um token novo.
- **Super admin** (`User.isSuperAdmin`) é da plataforma, não de uma empresa. Ele acessa `/admin`, onde:
  - cria, suspende e edita empresas e convida o primeiro admin de cada uma;
  - configura a chave padrão do OpenRouter;
  - vê o consumo de tokens por empresa.
- Papéis dentro da empresa: `OWNER`, `ADMIN`, `TECH_LEAD`, `PO`, `DEV`, `QA`, `MEMBER`. Por enquanto as permissões são simples (admin gerencia integrações, agentes e membros; o resto usa), e o papel aparece como etiqueta no perfil e em **Equipe**.

---

## 3. Modelo de dados (Prisma, resumido)

```
Tenant(id, name, slug, status, createdAt)
User(id, name, email, passwordHash, avatarUrl, isSuperAdmin)
Membership(tenantId, userId, role, title, status)            # convite → ativo
Invite(tenantId, email, role, token, expiresAt)

Agent(tenantId, name, slug, description, color, avatarUrl,
      systemPrompt, model, temperature, maxTokens,
      tools Json, canMentionAgents bool, isActive, createdById)

Channel(tenantId, name, topic, kind: PUBLIC|PRIVATE|DM|AGENT_DM,
        sectionId?, createdById, archivedAt)
ChannelSection(tenantId, name, order)                         # "Canais", "Conteúdo"…
ChannelMember(channelId, memberType: USER|AGENT, userId?, agentId?,
              lastReadMessageId, notify)

Message(tenantId, channelId, authorType: USER|AGENT|SYSTEM,
        userId?, agentId?, parentId?,                          # parentId = thread
        content, mentions Json, status: DONE|STREAMING|ERROR,
        editedAt, deletedAt, createdAt)
Reaction(messageId, userId, emoji)

AgentRun(tenantId, agentId, messageId, triggerMessageId, depth,
         model, promptTokens, completionTokens, costUsd, status, error)

LlmConfig(tenantId?, openrouterKeyEnc, defaultModel, monthlyBudgetUsd)   # tenantId null = padrão da plataforma

IntegrationInstall(tenantId, key: 'jira'|..., enabled, configEnc Json,
                   installedById, updatedAt)
Task(tenantId, title, description, status, assigneeId, dueAt)         # tarefas nativas
```

Segredos (chave do OpenRouter, token do Jira) ficam cifrados com AES-256-GCM usando `APP_ENCRYPTION_KEY` do `.env`. A API nunca devolve o valor, só "configurado ✓".

---

## 4. Conversas (o lado "Slack")

- **Canais** públicos e privados, organizados em seções na sidebar. Canal `#general` criado com a empresa.
- ~~**Mensagens diretas** entre usuários~~: feitas na Fase 2 e retiradas em 2026-12-31, com o status de presença, para focar nos agentes.
- **Canal do agente**: cada agente tem um canal `AGENT_DM` por usuário, aberto ao clicar no agente na sidebar. É uma conversa 1:1, em que o agente responde a toda mensagem sem precisar de @.
- **Threads**: resposta com `parentId`; a página **Threads** lista as threads em que o usuário participa.
- **Tempo real**: o socket entra na sala `tenant:{id}` (presença) e em `channel:{id}`. Eventos: `message.created/updated/deleted`, `message.delta` (streaming do agente), `typing`, `presence`, `reaction`, `unread`.
- Markdown nas mensagens (blocos de código com highlight), menções `@pessoa` e `@agente` com autocomplete (o "use @ para chamar um agente" do composer) e emoji. **Só texto**: sem anexos nesta primeira versão.
- Não lidas por canal (`lastReadMessageId`) e badge de notificação no rodapé do usuário.
- **Início**: menções recentes, threads com resposta nova e atividade dos agentes.
- **Equipe**: membros com papel; os admins convidam e editam papéis aqui.

### Cores dos agentes
- `Agent.color` é um hex escolhido de uma paleta de 12 cores, validada para contraste nos temas claro e escuro, ou livre.
- Nas conversas a cor aparece no avatar, no nome do autor, numa borda de 3px à esquerda da mensagem e num fundo bem leve (cor com ~6% de opacidade). Também aparece no chip de @menção e no indicador "Revisor está escrevendo…".
- Pessoas ficam com avatar e nome neutros, então quem é agente se reconhece de longe.

---

## 5. Agentes + OpenRouter

**Quando o agente responde**
1. Em canal ou thread: quando é **@mencionado**.
2. No canal do agente: a toda mensagem.
3. **Agente → agente**: se a resposta de um agente menciona `@OutroAgente` e o agente tem `canMentionAgents`, o outro é acionado (é isso que permite o "Coordenador" chamar o "Pesquisador", depois o "Criador" e o "Revisor").

**Proteção contra loop**: cada `AgentRun` carrega `depth`. O limite é 5 saltos por cadeia e no máximo 20 execuções por canal a cada 10 min. Um agente não aciona a si mesmo, e o botão "parar" na mensagem cancela a cadeia.

**Fluxo de execução**
```
mensagem salva → detector de gatilho → job BullMQ (agent-run)
  → monta contexto: system prompt do agente + perfil da empresa + últimas N mensagens
    do canal/thread (com nomes e papéis)
  → OpenRouter chat.completions (stream: true)
  → cria Message(status=STREAMING) e emite message.delta pelo socket
  → ao terminar: status=DONE, grava tokens/custo em AgentRun, detecta @menções a agentes
```

- **Modelo por agente** (ex.: um modelo barato para o Revisor e outro mais forte para o Coordenador). A lista de modelos vem de `GET https://openrouter.ai/api/v1/models` com cache, e o seletor mostra o preço por milhão de tokens.
- **Chave do OpenRouter**: a da plataforma por padrão, que a empresa pode trocar pela própria. Há um orçamento mensal por empresa: ao estourar, o agente responde com um aviso em vez de chamar o modelo.
- **Ferramentas (tool calling)**: os agentes recebem as ferramentas das integrações ligadas, por exemplo `jira_search`, `jira_get_issue` e `jira_create_issue` com o Jira ativo. Isso entra na Fase 4, e criar ou alterar algo exige confirmação de uma pessoa no chat (botão "Aprovar" na mensagem).
- **Página do agente** (CRUD, só admin): nome, descrição, cor, avatar, prompt, modelo, temperatura, ferramentas e se pode chamar outros agentes, além do histórico de uso e custo. "Novo agente" na sidebar abre esse formulário.
- Seed com 4 agentes de exemplo para um time de produto: **Tech Lead IA** (revisão de arquitetura), **QA IA** (casos de teste a partir de uma história), **PO IA** (refina histórias e critérios de aceite) e **Coordenador** (distribui entre os outros).

---

## 6. Arquivos — fora da primeira versão

Nesta versão os chats são **só texto**: não há upload, S3, R2 nem MinIO. Avatares de pessoas e agentes usam iniciais com a cor de cada um.

Quando os anexos entrarem, a ideia é: upload direto do navegador para R2 ou S3 por URL pré-assinada (`@aws-sdk/client-s3`), MinIO para desenvolvimento, configuração por plataforma e por empresa com "testar conexão", e agentes lendo os anexos como contexto. Isso só acrescenta uma tabela `Attachment`, então nada no modelo atual precisa mudar por causa disso.

---

## 7. Integrações (plugins) e Tarefas

**Registro de plugins** no backend: cada integração implementa uma interface e se registra no `IntegrationsModule`.

```ts
interface IntegrationPlugin {
  key: 'jira' | 'github' | 'azure-devops' | 'linear' | ...;
  name: string; description: string; icon: string;
  configSchema: ZodSchema;              // gera o formulário no front
  testConnection(cfg): Promise<Result>;
  tasksProvider?: TasksProvider;        // se fornece a página Tarefas
  agentTools?: AgentTool[];             // ferramentas para os agentes
  onEnable?/onDisable?
}
```

**Página Integrações** (`/[tenant]/integracoes`, só admin): grade de cards com ícone, descrição, status e um **switch liga/desliga**. "Configurar" abre um formulário gerado pelo `configSchema`, com "Testar conexão". Desligar mantém a configuração salva, então religar não pede tudo de novo.

**Jira (primeiro plugin)**
- Configuração: URL do site (`https://<x>.atlassian.net`), e-mail e API token (Jira Cloud REST v3, Basic auth), além de projeto(s) padrão e um JQL base opcional. OAuth 2.0 (3LO) fica como evolução.
- **Tarefas com o Jira ligado**: a página lista as issues do JQL (filtros "minhas", "do sprint", por status), em lista ou quadro por status, com detalhe ao clicar e link para abrir no Jira. Transições e comentários entram depois, quando você pedir, para começar só leitura.
- **Tarefas com o Jira desligado**: volta às tarefas nativas (`Task`, CRUD simples). O `TasksService` escolhe o provider pela integração ativa, então o front consome o mesmo `GET /tasks` nos dois casos.
- Cache de 60 s por consulta e respeito ao rate limit (429 com `Retry-After`).
- Prévia de link: colar `PROJ-123` ou a URL de uma issue no chat mostra um card com título, status e responsável.

Próximos plugins candidatos, sem esforço agora além da interface: GitHub, Azure DevOps (seu dia a dia), Linear, webhook de saída genérico.

---

## 8. Interface (shadcn), seguindo a imagem

- **Sidebar** (shadcn `Sidebar`): seletor de empresa no topo; navegação **Início · Threads · Tarefas · Equipe · Mais** (sem Drive); seções recolhíveis **Canais** e as seções customizadas (ex.: "Conteúdo"); **Agentes** com avatar colorido, ponto de status, descrição curta e ação de fixar; **+ Novo agente**; **Mensagens diretas** com "Nova mensagem"; no rodapé **Pedro Laxe · Online**, com sino de notificações e menu (perfil, status, tema, sair).
- **Área do canal**: cabeçalho `# general` com tópico e membros; lista de mensagens virtualizada (rolagem infinita para cima); estado vazio com a ilustração e "Diga oi em #general / Mencione um agente com @ e ele entra na conversa."; composer de texto com emoji, `@` com autocomplete de pessoas e agentes, e Enter para enviar.
- Painel lateral para threads e para o perfil do agente.
- Componentes shadcn previstos: `sidebar, command` (busca ⌘K e autocomplete), `dialog, sheet, dropdown-menu, avatar, badge, switch, form, input, textarea, tooltip, scroll-area, tabs, sonner, skeleton, popover, select`.
- Estado no front: TanStack Query para dados REST + cliente Socket.IO que aplica os eventos no cache.

---

## 9. Seed de desenvolvimento

- Super admin: **Pedro Laxe** (e-mail e senha só no `.env` local / seed, fora do repositório).
- Empresa de exemplo com `#general`, `#produto` e `#qa`, a seção "Conteúdo" e os 4 agentes de exemplo.
- 3 usuários fictícios (PO, Dev, QA) para testar as conversas em equipe.
- OpenRouter lido de `OPENROUTER_API_KEY` no `.env`, se existir.

---

## 10. Fases e checklist

### Fase 0 — Fundação
- [x] Workspace pnpm com `api/` (Nest) e `web/` (Next + shadcn init, tema escuro)
- [x] `docker-compose.yml`: postgres 17 e redis 7 (removido em 2027-01-01: o Postgres é embutido)
- [x] Prisma configurado, primeira migration, `.env.example`, scripts `pnpm dev` (sobe api + web), `db:migrate` e `db:seed`
- [x] ESLint/Prettier, `tsc --noEmit` e `git init` com `.gitignore`

### Fase 1 — Auth e multi-tenant
- [x] Cadastro por convite, login, refresh e logout; guard JWT; contexto de tenant (AsyncLocalStorage + extensão Prisma)
- [x] Super admin: `/admin` (criar e suspender, convidar dono)
- [x] Seletor de empresa e papéis por membership; página **Equipe** com convites

> Como ficou: `@nestjs/authentication` (JWT 15 min + refresh rotativo em cookie httpOnly, guardado no Postgres). A empresa vai no header `x-tenant` (slug) e o papel é lido do banco a cada request (`TenantGuard`). Convites são links (sem e-mail ainda). Shell do front com sidebar no estilo do print; canais e agentes já aparecem (só leitura).

### Fase 2 — Mensagens em tempo real
- [x] Canais (CRUD, seções, membros), mensagens diretas, mensagens com markdown, edição e exclusão, reações
- [x] Gateway Socket.IO: salas, presença, digitando, não lidas
- [x] Threads, página Threads, página Início (menções e atividade)
- [x] Layout da sidebar e do canal como na imagem; composer com autocomplete de @

> Como ficou: mensagens vão pela API REST e o socket (Socket.IO + adapter Redis) só entrega eventos (`message.created/updated/deleted`, `channel.changed`, `mention`, `typing`, `presence`). Menções ficam no texto como `<@user:id>`/`<@agent:id>`; o composer mostra `@Nome`. Já prontos para a Fase 3: o `MessageItem` desenha mensagens de agente com a cor dele e o gatilho por @agente só precisa ouvir `mentions`. Tela de seções (admins: criar, renomear, ordenar, excluir; membros movem o canal pelo menu dele) e "Adicionar pessoas" no popover de membros feitas em 2026-12-07.

### Fase 3 — Agentes
- [x] CRUD de agentes com cor, prompt e modelo (lista do OpenRouter); paleta de cores aplicada nas mensagens
- [x] Runner BullMQ + OpenRouter com streaming pelo socket
- [x] Gatilhos: @menção, canal do agente, agente → agente com limite de profundidade e taxa; botão parar
- [x] Registro de uso e custo (`AgentRun`), orçamento por empresa e configuração da chave

> Como ficou: `MessagesService` avisa o `MessageHooks` a cada mensagem de pessoa; o `AgentTriggersService` decide quem responde (@menção, canal 1:1 `AGENT_DM` com `dmKey = agent:<agente>:<pessoa>`, agente → agente) e enfileira um `AgentRun` no BullMQ. O `AgentRunnerProcessor` monta o prompt (`agent-context.ts`: equipe, onde é a conversa, agentes que pode chamar, últimas 20 mensagens até 24 mil caracteres), chama o OpenRouter por `fetch` + SSE (`LlmClient`, trocado por um falso nos testes) e emite `message.delta` com o texto inteiro a cada 100 ms. No fim, `@slug` e `@Nome Completo` da resposta viram menções de verdade e acionam o próximo agente. Limites: profundidade 5, 20 execuções por canal a cada 10 min (avisa uma vez), orçamento mensal (avisa em vez de chamar) e "Parar", que cancela a cadeia inteira por uma chave no Redis. Chave do OpenRouter cifrada (AES-256-GCM): empresa → plataforma (/admin) → `.env`. Telas: `/[tenant]/agentes` (lista, uso do mês, OpenRouter), `/agentes/novo`, `/agentes/<slug>/editar` e a conversa em `/agentes/<slug>`. Ainda faltam: avatar por upload (fica para quando houver arquivos) e um teste real contra o OpenRouter (sem chave no `.env` de dev; o caminho foi coberto pelo e2e com LLM falso).

### Fase 4 — Integrações e Jira
- [x] Registro de plugins, página Integrações (cards + switch + formulário pelo schema)
- [x] Plugin Jira: configuração, teste de conexão, `TasksProvider` (lista e quadro), prévia de issue no chat
- [x] Tarefas nativas como fallback quando nenhum provider está ativo
- [x] Ferramentas do Jira para os agentes (leitura; escrita com aprovação humana)

> Como ficou: cada plugin implementa `IntegrationPlugin` (`api/src/integrations/integration-plugin.ts`) e entra na lista do `IntegrationsModule`. O formulário do front sai de `z.toJSONSchema(configSchema)`, e campos com `.meta({ secret: true })` são cifrados e nunca voltam (em branco = mantém). Jira: REST v3 com e-mail + API token, `search/jql`, cache de 60 s no Redis, "minhas" acha a conta do Jira pelo e-mail da pessoa, e em produção só aceita `*.atlassian.net`/`*.jira.com`. `GET /tasks` usa o provider ligado ou as tarefas nativas, no mesmo formato. Ferramentas: `Agent.tools` lista as integrações (ex.: `["jira"]`). O runner faz até 4 rodadas de tool calling; leitura roda na hora, e criar issue ou comentar vira um `ToolApproval` pendente, que só executa quando quem chamou o agente ou um admin aprova no chat. Se o modelo não aceitar ferramentas, ele responde sem elas. Modelo padrão: `deepseek/deepseek-v4.1-flash`. Ainda faltam: testar contra um Jira de verdade (só testado com um Jira falso local). (O agente continuar a conversa depois da aprovação foi feito em 2026-12-07.)

### Fase 5 — Acabamento
- [x] Busca ⌘K (mensagens, canais, pessoas, agentes) com `tsvector` no Postgres
- [x] Notificações (sino + notificação do navegador), preferências por canal
- [x] RLS no Postgres como segunda barreira do multi-tenant; rate limit na API
- [x] Testes: unitários do runner e da proteção contra loop, e2e da API (Vitest + Supertest), smoke do front (Playwright)
- [x] Dockerfiles de api e web para deploy (removidos em 2027-01-01)

> Como ficou: **busca** em `GET /search?q=`: `Message.search` é uma coluna gerada (`to_tsvector('portuguese', …)`, sem os tokens de menção) com índice GIN; cada palavra vira prefixo (`deploy:* & prod:*`) e o trecho volta com os termos marcados. Só entram canais públicos e os que a pessoa é membro. No front, Ctrl+K / ⌘K abre a paleta, e abrir uma mensagem leva ao canal com `?m=<id>` (rola e destaca) ou à thread. **Notificações**: tabela `Notification` (menção, DM/1:1 com agente, resposta em thread em que a pessoa participa, "todas as mensagens" do canal, aprovação pendente), criadas pelo `NotificationsService` a partir do `MessageHooks` (pessoas) e do `AgentMessagesService.finish` (agentes); evento `notification.created` no socket. Sino no rodapé da sidebar, notificação do sistema quando a aba está em segundo plano (com permissão) e, no menu do canal, "Todas / Só menções e threads / Nada" (`ChannelMember.notifyLevel`). Abrir o canal ou a thread marca como lidas. **RLS**: papel `ac_tenant` com política `tenantId = current_setting('app.tenant_id')` em toda tabela de empresa; o `TenantPrisma` roda cada consulta numa transação com `SET LOCAL ROLE ac_tenant` (e `db.raw()` para SQL cru). Sem `app.tenant_id` a consulta falha. Workers e dados da plataforma continuam no `PrismaService` puro. **Rate limit**: `@nestjs/throttler` com contadores no Redis, 300/min por pessoa (ou IP), 20/min por IP em login e aceite de convite; `TRUST_PROXY` atrás de proxy. O socket também cai quando a pessoa é removida, a empresa é suspensa ou o token vence. **Docker**: `api/Dockerfile` (alvos `runtime` e `migrate`), `web/Dockerfile` (Next standalone, `NEXT_PUBLIC_API_URL` no build) e `docker-compose.prod.yml` com Postgres, Redis, migração, API e web. Em 2026-12-07: o `?m=` carrega mensagens antigas (`GET /channels/:id/messages?around=<id>`: 10 antes dela até a mais nova, até 1000) e as DMs ganharam o aviso "Todas / Nada".

### App para Windows (em teste, 2027-01-01)

- [x] Electron em `desktop/`: liga banco, API e front, janela e bandeja
- [x] Assistente da primeira abertura: conta de super admin e empresa
- [x] Configurações → Aplicativo: "Iniciar com o Windows"
- [x] Instalador por usuário, em `%LOCALAPPDATA%\Programs\matilha`
- [ ] Backup automático dos dados do app
- [ ] Assinatura do instalador e atualização automática
- [ ] Mac

---

## 11. Riscos e decisões em aberto

- **Custo e loop de agentes**: os limites de profundidade, de taxa e de orçamento mensal são obrigatórios desde a Fase 3, não opcionais.
- **Contexto longo**: canais grandes estouram a janela do modelo. Começar com as últimas N mensagens (com teto de tokens) e, mais tarde, um resumo incremental por canal.
- **Escala do socket**: com mais de uma instância da API é preciso o adapter Redis do Socket.IO (já temos Redis, então é configuração).
- **Jira OAuth vs API token**: o token por empresa resolve rápido, mas fica atrelado à pessoa que o criou. Para uso por várias empresas, OAuth 3LO é o caminho.
- **Anexos**: ficaram para depois (seção 6). Até lá, quem precisar mandar um arquivo cola um link externo.
- **Identidade do super admin**: hoje é uma flag no usuário. Se outras pessoas forem administrar a plataforma, vale uma tela para promover ou remover super admins.
