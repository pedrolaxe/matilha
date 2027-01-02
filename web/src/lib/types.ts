export type MemberRole = "OWNER" | "ADMIN" | "TECH_LEAD" | "PO" | "DEV" | "QA" | "MEMBER";

export const ROLE_LABEL: Record<MemberRole, string> = {
  OWNER: "Dono",
  ADMIN: "Admin",
  TECH_LEAD: "Tech Lead",
  PO: "PO",
  DEV: "Dev",
  QA: "QA",
  MEMBER: "Membro",
};

export const ROLES = Object.keys(ROLE_LABEL) as MemberRole[];
export const ADMIN_ROLES: MemberRole[] = ["OWNER", "ADMIN"];

export interface User {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  isSuperAdmin: boolean;
}

export interface TenantRef {
  id: string;
  name: string;
  slug: string;
}

export interface Membership {
  role: MemberRole;
  title: string | null;
  tenant: TenantRef;
}

export interface Me {
  user: User;
  memberships: Membership[];
}

export interface Workspace {
  tenant: TenantRef;
  role: MemberRole;
  title: string | null;
}

export interface TeamMember {
  id: string;
  role: MemberRole;
  title: string | null;
  createdAt: string;
  user: Pick<User, "id" | "name" | "email" | "avatarUrl">;
}

export interface Invite {
  id: string;
  email: string;
  role: MemberRole;
  expiresAt: string;
  createdAt: string;
  link?: string;
  /** Só na nuvem: o convite também foi por e-mail. */
  emailed?: boolean;
}

export interface Channel {
  id: string;
  name: string;
  topic: string | null;
  kind: "PUBLIC" | "PRIVATE";
  sectionId: string | null;
  lastMessageAt: string | null;
  unread: number;
  mentions: number;
}

export interface UserBrief {
  id: string;
  name: string;
  avatarUrl: string | null;
  /** Saiu da empresa (só vem na lista de membros do canal). */
  removed?: boolean;
}

export interface AgentDirectMessage {
  id: string;
  agentId: string;
  lastMessageAt: string | null;
  unread: number;
  mentions: number;
}

export interface Sidebar {
  sections: ChannelSection[];
  channels: Channel[];
  agentDms: AgentDirectMessage[];
}

export interface ChannelDetail {
  id: string;
  name: string | null;
  topic: string | null;
  kind: "PUBLIC" | "PRIVATE" | "AGENT_DM";
  sectionId: string | null;
  createdById: string | null;
  isMember: boolean;
  /** Preferência de aviso da pessoa no canal; null quando não é membro. */
  notifyLevel: NotifyLevel | null;
  members: UserBrief[];
}

export interface BrowseChannel {
  id: string;
  name: string;
  topic: string | null;
  memberCount: number;
  joined: boolean;
}

export interface Mention {
  type: "user" | "agent";
  id: string;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  parentId: string | null;
  authorType: "USER" | "AGENT" | "SYSTEM";
  user: UserBrief | null;
  agent: { id: string; name: string; slug: string; color: string; avatarUrl: string | null } | null;
  content: string;
  mentions: Mention[];
  status: "DONE" | "STREAMING" | "ERROR";
  replyCount: number;
  lastReplyAt: string | null;
  editedAt: string | null;
  deleted: boolean;
  createdAt: string;
  reactions: { emoji: string; userIds: string[] }[];
  approvals: ToolApproval[];
  /** Só no cliente: o que o agente está fazendo agora ("Procurando no Jira…"). */
  activity?: string | null;
}

export interface ToolApproval {
  id: string;
  integration: string;
  tool: string;
  summary: string;
  /** Conteúdo completo para conferir antes de aprovar (ex.: o arquivo do plano). */
  preview: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED" | "FAILED";
  result: { key?: string; url?: string } | null;
  error: string | null;
  requestedForId: string | null;
  decidedById: string | null;
  decidedAt: string | null;
}

export interface MessagePage {
  messages: ChatMessage[];
  hasMore: boolean;
  /** Só no `?around=`: a mensagem pedida está na página. */
  found?: boolean;
}

export interface ThreadData {
  parent: ChatMessage;
  replies: ChatMessage[];
}

export type MessageWithChannel = ChatMessage & { channel: { id: string; name: string | null; kind: ChannelDetail["kind"] } };

export interface ChannelSection {
  id: string;
  name: string;
  order: number;
}

export interface Agent {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  color: string;
  avatarUrl: string | null;
  model: string;
  isActive: boolean;
  canMentionAgents: boolean;
  tools: string[];
}

export interface AgentDetail extends Agent {
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  createdAt: string;
  usage: { runs: number; promptTokens: number; completionTokens: number; cachedTokens: number; costUsd: number; errors: number };
}

export interface AgentUsage {
  agentId: string;
  runs: number;
  tokens: number;
  promptTokens: number;
  /** Parte da entrada que veio do cache do provedor (sai mais barata). */
  cachedTokens: number;
  costUsd: number;
}

/** O que a página Uso mede. */
export type UsageMetric = "tokens" | "cost";

export interface AgentMonthUsage extends Pick<Agent, "id" | "name" | "slug" | "color" | "model" | "isActive"> {
  /** Respostas concluídas. */
  runs: number;
  failed: number;
  cancelled: number;
  tokens: number;
  promptTokens: number;
  cachedTokens: number;
  /** Respostas + avaliações, como no orçamento. */
  costUsd: number;
  evalCostUsd: number;
  avgSeconds: number | null;
  /** Só os dias com algum registro. */
  days: { day: string; runs: number; tokens: number; costUsd: number }[];
}

export interface MonthUsage {
  month: string;
  isCurrent: boolean;
  firstMonth: string;
  /** Quanto do mês já passou (0 a 1). */
  elapsed: number;
  /** Só no mês atual; null = sem limite. */
  budgetUsd: number | null;
  previous: { tokens: number; costUsd: number };
  agents: AgentMonthUsage[];
}

/** "42%" da entrada que veio do cache, ou "—" sem uso. */
export function cacheShare(u: { promptTokens: number; cachedTokens: number } | undefined) {
  if (!u?.promptTokens) return "—";
  return `${Math.round((u.cachedTokens / u.promptTokens) * 100)}%`;
}

export interface ModelInfo {
  id: string;
  name: string;
  contextLength: number | null;
  /** USD por milhão de tokens. */
  promptPrice: number | null;
  completionPrice: number | null;
}

export interface LlmSettings {
  hasOwnKey: boolean;
  keySource: "tenant" | "platform" | "env" | null;
  defaultModel: string | null;
  monthlyBudgetUsd: number | null;
  effectiveModel: string;
  effectiveBudgetUsd: number | null;
  spentThisMonthUsd: number;
  /** Contexto da empresa que entra no prompt de todos os agentes. */
  agentContext: string | null;
  /** Modelo do juiz das avaliações (null = sem juiz). */
  judgeModel: string | null;
}

export interface PlatformLlmSettings {
  hasKey: boolean;
  envKey: boolean;
  defaultModel: string | null;
  monthlyBudgetUsd: number | null;
}

export interface TenantUsage {
  tenantId: string;
  runs: number;
  costUsd: number;
  tokens: number;
}

export interface AdminTenant {
  id: string;
  name: string;
  slug: string;
  status: "ACTIVE" | "SUSPENDED";
  createdAt: string;
  /** Foi para a nuvem (Matilha Pro): aqui fica parada. */
  cloudLink?: { slug: string | null } | null;
  _count: { memberships: number; agents: number };
}

export interface CreatedTenant {
  tenant: AdminTenant;
  owner: { email: string; status: "added" | "invited"; link?: string; emailed?: boolean };
}

export interface JsonSchemaField {
  type?: string;
  title?: string;
  description?: string;
  placeholder?: string;
  format?: string;
  secret?: boolean;
  widget?: "textarea" | "switch";
  default?: unknown;
}

/** De onde vêm as tarefas quando há mais de uma integração de tarefas ligada. */
export interface TasksSourceInfo {
  /** "auto", "native" ou a chave da integração. */
  source: string;
  effective: { key: string; name: string };
  options: { key: string; name: string }[];
}

export interface Integration {
  key: string;
  name: string;
  description: string;
  icon: string;
  schema: { properties?: Record<string, JsonSchemaField>; required?: string[] };
  capabilities: { tasks: boolean; tools: { name: string; description: string; requiresApproval: boolean }[] };
  enabled: boolean;
  configured: boolean;
  values: Record<string, unknown>;
  secretsSet: string[];
  updatedAt: string | null;
}

export type TaskFilter = "mine" | "mine-sprint" | "sprint" | "all";

export interface Task {
  id: string;
  key: string | null;
  title: string;
  description?: string | null;
  status: string;
  statusCategory: "todo" | "doing" | "done";
  type?: string | null;
  priority?: string | null;
  assignee: { id?: string; name: string; avatarUrl?: string | null } | null;
  url: string | null;
  dueAt?: string | null;
  updatedAt: string;
}

export interface Sprint {
  name: string;
  startDate: string | null;
  endDate: string | null;
}

export interface TasksResult {
  provider: { key: string; name: string; filters: TaskFilter[]; editable: boolean };
  tasks: Task[];
  /** Só nos filtros de sprint: as sprints abertas, com o período. */
  sprints?: Sprint[];
}

export interface SearchMessageHit {
  id: string;
  channelId: string;
  parentId: string | null;
  authorType: "USER" | "AGENT" | "SYSTEM";
  userId: string | null;
  agentId: string | null;
  createdAt: string;
  /** Trecho com os termos encontrados entre os caracteres de controle 0x02 e 0x03. */
  snippet: string;
  channel: { name: string | null; kind: ChannelDetail["kind"]; agentId: string | null };
}

export interface SearchResults {
  messages: SearchMessageHit[];
}

/** Onde está uma resposta de agente (GET /home). */
export interface HomeMessage {
  messageId: string;
  channelId: string;
  parentId: string | null;
  createdAt: string;
  agent: ChatMessage["agent"];
  channel: { name: string | null; kind: ChannelDetail["kind"]; agentId: string | null };
}

export type HomeReply = HomeMessage & { excerpt: string };

export interface HomeSummary {
  /** Todas as pendentes; a lista traz só as mais novas. */
  approvalCount: number;
  approvals: { approval: ToolApproval; message: HomeMessage }[];
  replies: HomeReply[];
}

export type NotifyLevel = "ALL" | "MENTIONS" | "NONE";

export interface AppNotification {
  id: string;
  type: "MENTION" | "DIRECT" | "THREAD_REPLY" | "CHANNEL_MESSAGE" | "APPROVAL";
  channelId: string;
  readAt: string | null;
  createdAt: string;
  channel: { kind: ChannelDetail["kind"]; name: string | null; agentId: string | null };
  message: {
    id: string;
    parentId: string | null;
    authorType: "USER" | "AGENT" | "SYSTEM";
    userId: string | null;
    agentId: string | null;
    preview: string;
  };
}

export interface NotificationList {
  unread: number;
  items: AppNotification[];
}

/** Rotina agendada de um agente. */
export interface AgentRoutine {
  id: string;
  agentId: string;
  channelId: string;
  name: string;
  prompt: string;
  days: number[];
  time: string;
  timezone: string;
  enabled: boolean;
  lastRunAt: string | null;
  lastError: string | null;
  /** "seg a sex às 09:00". */
  schedule: string;
  channel: { name: string | null; kind: string };
}

/** Rotina na agenda da empresa (GET /routines), com o agente dela. */
export interface CalendarRoutine extends AgentRoutine {
  createdAt: string;
  agent: Pick<Agent, "id" | "name" | "slug" | "color" | "isActive">;
}

/** O que já rodou (GET /routines/runs). */
export interface RoutineRun {
  id: string;
  routineId: string;
  /** Onde rodou: pode não ser mais o canal da rotina. */
  channelId: string;
  /** Resposta do agente. */
  messageId: string | null;
  status: "QUEUED" | "RUNNING" | "DONE" | "ERROR" | "CANCELLED";
  error: string | null;
  createdAt: string;
}

/** Gatilho por webhook de um agente (só admins veem: tem a URL secreta). */
export interface AgentTrigger {
  id: string;
  agentId: string;
  channelId: string;
  name: string;
  source: "sentry" | "azure-devops" | "generic";
  token: string;
  prompt: string;
  filter: string | null;
  enabled: boolean;
  lastFiredAt: string | null;
  fireCount: number;
  channel: { name: string | null; kind: string };
}

export interface AgentMemory {
  id: string;
  content: string;
  messageId: string | null;
  createdAt: string;
  /** Onde foi guardada; vazio = adicionada na tela. Memória de canal privado só aparece para quem está nele. */
  channel: { name: string | null; kind: string } | null;
  /** FACT vale sempre; EVENT é o que aconteceu e vence em `expiresAt` (30 dias). */
  kind: "FACT" | "EVENT";
  expiresAt: string | null;
  /** Vai ao prompt na conversa 1:1 da pessoa com o agente? E, se não vai, por quê. */
  context: "SENT" | "OTHER_CHANNEL" | "OVER_LIMIT" | "EXPIRED";
  /** Tarefas citadas e o status de quando foi guardada. */
  refs: { key: string; status: string }[] | null;
}

/** Caso de avaliação: uma resposta real do agente congelada (com o que as ferramentas devolveram). */
export interface EvalCase {
  id: string;
  name: string;
  sourceRunId: string | null;
  reference: string;
  mustInclude: string[];
  mustNotInclude: string[];
  /** Critérios do juiz, um por linha. */
  rubric: string | null;
  /** Consultas gravadas no caso (nomes das ferramentas). */
  tools: string[];
  createdAt: string;
}

export interface EvalCheck {
  id: string;
  label: string;
  ok: boolean;
  /** "warn" só avisa; não derruba o caso. */
  severity: "fail" | "warn";
  detail?: string;
}

export interface EvalCaseResult {
  caseId: string;
  name: string;
  passed: boolean;
  answer: string;
  calls: { name: string; arguments: string; match: "exact" | "name" | "simulated" | "none" }[];
  checks: EvalCheck[];
  costUsd: number;
  judge?: JudgeVerdict;
  /** Se um admin concorda com o juiz neste caso. */
  human?: "agree" | "disagree";
}

export interface JudgeVerdict {
  model: string;
  comparison: "melhor" | "igual" | "pior";
  score: number;
  criteria: { criterion: string; ok: boolean; reason: string }[];
  reason: string;
}

export interface EvalRunList {
  runs: EvalRun[];
  /** Marcações dos admins sobre o juiz, em todas as rodadas listadas. */
  judgeAgreement: { agree: number; disagree: number };
}

export interface EvalRun {
  id: string;
  status: "QUEUED" | "RUNNING" | "DONE" | "ERROR";
  /** Hash curto da configuração avaliada (modelo, instruções, ferramentas…). */
  version: string;
  config: { model: string; temperature: number; maxTokens: number; tools: string[]; systemPrompt: string; judgeModel?: string | null };
  total: number;
  done: number;
  passed: number;
  costUsd: string | number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface EvalRunDetail extends EvalRun {
  results: EvalCaseResult[];
  /** Rodada terminada anterior, para marcar o que piorou. */
  previous: { id: string; version: string; passed: Record<string, boolean> } | null;
}
